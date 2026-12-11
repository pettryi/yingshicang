import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import type { SiteConfig } from './types.js';
import { parseJsonLenient } from './parse.js';
import { isHttpUrl, isPrivateAddress, truncate } from './utils.js';
import { canonicalUrlKey, siteProbeRef } from './urlkey.js';

export type LivenessState = 'alive' | 'dead' | 'uncertain';
export type ProbeKind = 'json' | 'xml' | 'spider' | 'external' | 'unknown';

export interface TlsAuditEntry {
  host: string;
  error: string;
  at: string;
}

export interface ProbeResult {
  state: LivenessState;
  reason: string;
  kind: ProbeKind;
  probeUrl: string | null;
  /** spider 站是否用推导出的地址探测（不是配置里写的地址） */
  reconstructed?: boolean;
  /** 根本没拿到可探测地址（如 spider 站 ext 里没有 URL），只能按 uncertain 保留 */
  unresolved?: boolean;
  status?: number;
  /** 200 但结果为空（活着但没内容） */
  empty?: boolean;
  media?: 'ok' | 'fail' | 'skipped';
  elapsedMs: number;
}

export interface ProbeOptions {
  timeoutMs: number;
  /** basic = 只验接口能不能出数据；full = 再走「搜索→详情→取链→媒体探测」 */
  depth: 'basic' | 'full';
  /** 死站同轮复探次数 */
  retryDead: number;
  /** 复探前的等待，避免瞬时限流被当成死站 */
  retryDelayMs: number;
  tlsDowngrade: boolean;
  /** 允许探测内网/本机地址（仅测试与本地调试用） */
  allowPrivate: boolean;
}

export const DEFAULT_PROBE_OPTIONS: ProbeOptions = {
  timeoutMs: 6000,
  depth: 'basic',
  retryDead: 1,
  retryDelayMs: 800,
  tlsDowngrade: true,
  allowPrivate: false,
};

interface RawResponse {
  status: number;
  body: string;
  tlsError?: string;
  error?: string;
  /** 3xx 的跳转目标，用来判断站点是不是还活着（很多站 http→https、加尾斜杠） */
  location?: string;
}

const MAX_BODY = 256 * 1024;

/** 不跟随重定向以外的一切花活：拿到状态码和前 256KB 就够判定 */
function rawRequest(target: string, timeoutMs: number, insecure: boolean, allowPrivate = false): Promise<RawResponse> {
  return new Promise((resolve) => {
    let settled = false;
    const done = (res: RawResponse): void => {
      if (settled) return;
      settled = true;
      resolve(res);
    };

    let u: URL;
    try {
      u = new URL(target);
    } catch {
      done({ status: 0, body: '', error: '地址不合法' });
      return;
    }

    if (!allowPrivate && isPrivateAddress(u.hostname)) {
      done({ status: 0, body: '', error: `拒绝探测内网地址：${u.hostname}` });
      return;
    }

    const isHttps = u.protocol === 'https:';
    const req = (isHttps ? httpsRequest : httpRequest)(
      {
        protocol: u.protocol,
        hostname: u.hostname,
        port: u.port || undefined,
        path: `${u.pathname}${u.search}`,
        method: 'GET',
        timeout: timeoutMs,
        rejectUnauthorized: isHttps ? !insecure : undefined,
        headers: {
          'User-Agent': 'Mozilla/5.0',
          Accept: 'application/json,text/xml,text/plain,*/*',
          'Accept-Encoding': 'identity',
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size <= MAX_BODY) chunks.push(chunk);
        });
        res.on('end', () => {
          done({
            status: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString('utf-8'),
            location: res.headers.location,
          });
          res.destroy();
        });
        res.on('error', (err: Error) => done({ status: res.statusCode ?? 0, body: '', error: err.message }));
      },
    );

    req.on('timeout', () => {
      req.destroy(new Error('timeout'));
    });
    req.on('error', (err: NodeJS.ErrnoException) => {
      const code = err.code ?? '';
      const message = err.message ?? '';
      const tlsLike =
        /CERT|TLS|SSL|SELF_SIGNED|UNABLE_TO_VERIFY|ERR_TLS|ALTNAME|EPROTO/i.test(code) ||
        /certificate|self signed|SSL|TLS/i.test(message);
      done({ status: 0, body: '', tlsError: tlsLike ? `${code || 'TLS'} ${message}` : undefined, error: code || message });
    });
    req.end();
  });
}

function isTlsError(res: RawResponse): boolean {
  return Boolean(res.tlsError);
}

interface HostState {
  insecure: boolean;
}

/** 按 host 只降级一次，降级事实写进审计，供 status.json 与 Actions 摘要上报 */
async function requestOnce(
  target: string,
  opts: ProbeOptions,
  hostStates: Map<string, HostState>,
  audit: TlsAuditEntry[],
): Promise<RawResponse> {
  let host = '';
  try {
    host = new URL(target).hostname;
  } catch {
    return { status: 0, body: '', error: '地址不合法' };
  }

  const state = hostStates.get(host) ?? { insecure: false };
  hostStates.set(host, state);

  const first = await rawRequest(target, opts.timeoutMs, state.insecure, opts.allowPrivate);
  if (!isTlsError(first) || state.insecure || !opts.tlsDowngrade) return first;

  // 证书链有问题：该 host 降级一次并记账，后续同 host 直接沿用降级状态
  const retry = await rawRequest(target, opts.timeoutMs, true, opts.allowPrivate);
  if (retry.status > 0 || !isTlsError(retry)) {
    state.insecure = true;
    audit.push({ host, error: truncate(first.tlsError ?? 'TLS 校验失败', 120), at: new Date().toISOString() });
    return retry;
  }
  return first;
}

/**
 * 跟随 3xx（最多 3 跳）。
 * 不跟随会把「http 跳 https」「加尾斜杠」「跳 www」的正常站点误判成 uncertain，
 * 上一版就是这样漏掉了一批活站。
 */
async function requestWithTlsFallback(
  target: string,
  opts: ProbeOptions,
  hostStates: Map<string, HostState>,
  audit: TlsAuditEntry[],
  depth = 0,
): Promise<RawResponse> {
  const res = await requestOnce(target, opts, hostStates, audit);
  const redirect = res.status === 301 || res.status === 302 || res.status === 303 || res.status === 307 || res.status === 308;
  if (!redirect || !res.location || depth >= 3) return res;

  let next = '';
  try {
    next = new URL(res.location, target).toString();
  } catch {
    return res;
  }
  if (!/^https?:\/\//i.test(next)) return res;
  return requestWithTlsFallback(next, opts, hostStates, audit, depth + 1);
}

function kindOf(site: SiteConfig): ProbeKind {
  const type = Number(site.type ?? 1);
  if (type === 0) return 'xml';
  if (type === 1) return 'json';
  if (type === 3) return 'spider';
  if (type === 4) return 'external';
  return 'unknown';
}

/** 从 ext 里捞出第一个 http 地址（spider 站常把真实地址藏在 ext） */
function urlInside(value: unknown): string {
  if (typeof value === 'string') {
    const m = value.match(/https?:\/\/[^\s"'\\,}]+/i);
    return m ? m[0] : '';
  }
  if (value && typeof value === 'object') {
    for (const v of Object.values(value as Record<string, unknown>)) {
      const hit = urlInside(v);
      if (hit) return hit;
    }
  }
  return '';
}

function withParam(base: string, extra: string): string {
  if (/\bac=/.test(base)) return base;
  return base + (base.includes('?') ? '&' : '?') + extra;
}

/**
 * 还原真实 API：
 *   - api 本身是 http 地址 → 直接用它
 *   - spider 站（api 是 csp_Xxx 类名）→ ext 里的地址 → 无法还原就报 uncertain，不判死
 *   - ext 是 `./lib/xxx.json` 这种规则文件路径 → 交给 resolveExtOrigin 去抓文件找域名
 */
export function buildProbePlan(site: SiteConfig): {
  urls: string[];
  reconstructed: boolean;
  kind: ProbeKind;
  extRef?: string;
  allowHtml?: boolean;
} {
  const kind = kindOf(site);
  const api = String(site.api ?? '').trim();

  if (isHttpUrl(api)) {
    const cleaned = canonicalUrlKey(api) || api;
    const urls = kind === 'xml'
      ? [withParam(cleaned, 'ac=videolist'), withParam(cleaned, 'ac=list'), cleaned]
      : [withParam(cleaned, 'ac=detail'), cleaned];
    return { urls: Array.from(new Set(urls)), reconstructed: false, kind };
  }

  const fromExt = urlInside(site.ext);
  if (fromExt) {
    const urls = kind === 'xml' ? [withParam(fromExt, 'ac=videolist'), fromExt] : [withParam(fromExt, 'ac=detail'), fromExt];
    return { urls: Array.from(new Set(urls)), reconstructed: true, kind };
  }

  // ext 指向一个规则文件（XBPQ / XYQHiker 这类通用壳全这么配），真实域名在文件里
  const extRef = refInside(site.ext);
  if (extRef) return { urls: [], reconstructed: false, kind, extRef };

  return { urls: [], reconstructed: false, kind: kind === 'unknown' ? 'unknown' : kind };
}

/** ext 里不含 http，但是个文件引用就取出来（规则文件的相对/绝对路径） */
function refInside(value: unknown, depth = 0): string {
  if (depth > 4) return '';
  if (typeof value === 'string') {
    const text = value.trim();
    if (!text || isHttpUrl(text)) return '';
    if (/\.(json|txt|js)$/i.test(text) || /^\.?\//.test(text)) return text;
    return '';
  }
  if (value && typeof value === 'object') {
    for (const v of Object.values(value as Record<string, unknown>)) {
      const hit = refInside(v, depth + 1);
      if (hit) return hit;
    }
  }
  return '';
}

/** 把 extRef 按配置源地址解析成绝对地址（配置源地址可能是文件也可能是目录） */
function resolveRef(ref: string, origin: string): string {
  if (!origin) return '';
  try {
    return new URL(ref.replace(/^\.\//, ''), origin).toString();
  } catch {
    return '';
  }
}

/** 规则文件里挑最可信的那条链接：首页推荐链接 > 首页片单前缀 > 分类链接 > 其他 */
function pickRuleUrl(rule: unknown, depth = 0): { url: string; score: number } {
  let best = { url: '', score: 0 };
  if (depth > 4 || !rule || typeof rule !== 'object') return best;

  for (const [key, value] of Object.entries(rule as Record<string, unknown>)) {
    if (typeof value === 'string') {
      const m = value.match(/https?:\/\/[^\s"'\\,}]+/i);
      if (!m) continue;
      let score = 1;
      if (/首页推荐链接|首页链接|站点地址|主域名/.test(key)) score = 5;
      else if (/片单链接加前缀|链接加前缀/.test(key)) score = 4;
      else if (/分类链接/.test(key)) score = 3;
      else if (/链接|网址|域名|主页/.test(key)) score = 2;
      if (score > best.score) best = { url: m[0], score };
    } else if (value && typeof value === 'object') {
      const nested = pickRuleUrl(value, depth + 1);
      if (nested.score > best.score) best = nested;
    }
  }
  return best;
}

function originOf(url: string): string {
  try {
    const u = new URL(url);
    return `${u.protocol}//${u.host}`;
  } catch {
    return '';
  }
}


interface ContentVerdict {
  ok: boolean;
  empty: boolean;
  reason: string;
}

/** 区分「空结果」与「错误页 / 反爬页」：空结果说明站是活的，只是没数据 */
function judgeContent(kind: ProbeKind, body: string, allowHtml = false): ContentVerdict {
  const text = body.trim();
  if (!text) return { ok: false, empty: false, reason: '响应为空' };

  if (/^</.test(text)) {
    if (/<html|<!doctype|<head[\s>]/i.test(text)) {
      if (/验证码|captcha|cloudflare|访问受限|安全验证|人机/i.test(text)) {
        return { ok: false, empty: false, reason: '返回人机验证页' };
      }
      if (allowHtml) {
        // 爬虫站还原出来的是站点首页，HTML 才是正常形态：有链接有文字就算活着
        const links = (text.match(/<a\s/gi) ?? []).length;
        const bodyText = text.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<[^>]+>/g, ' ').trim();
        if (links >= 3 || bodyText.length >= 200) {
          return { ok: true, empty: false, reason: '站点首页可访问（HTML 结构正常）' };
        }
        return { ok: false, empty: false, reason: 'HTML 页面内容过少，疑似空壳页' };
      }
      return { ok: false, empty: false, reason: '返回 HTML 页面而不是接口数据' };
    }
    if (/<list[\s>]|<class[\s>]|<video[\s>]/i.test(text)) {
      const empty = !/<video[\s>]/i.test(text);
      return { ok: true, empty, reason: empty ? 'XML 结构正常但列表为空' : 'XML 结构正常' };
    }
    if (/<error[\s>]/i.test(text)) return { ok: false, empty: false, reason: '接口返回 error 节点' };
    return { ok: false, empty: false, reason: 'XML 结构不认识' };
  }

  if (kind === 'xml') {
    // 少数 xml 接口在 ac=videolist 下返回 json
    return judgeContent('json', text);
  }

  try {
    const data = parseJsonLenient(text) as Record<string, unknown>;
    if (!data || typeof data !== 'object') return { ok: false, empty: false, reason: 'JSON 不是对象' };

    const list = data.list ?? data.data ?? data.videos ?? data.result;
    const classes = data.class ?? data.categories;
    if (Array.isArray(list)) {
      const empty = list.length === 0;
      return { ok: true, empty, reason: empty ? 'JSON 结构正常但 list 为空' : 'JSON 结构正常' };
    }
    if (Array.isArray(classes) && classes.length > 0) {
      return { ok: true, empty: false, reason: 'JSON 结构正常（仅分类）' };
    }
    if (data.error || data.msg) {
      return { ok: false, empty: false, reason: `接口报错：${truncate(String(data.error ?? data.msg), 60)}` };
    }
    return { ok: false, empty: false, reason: 'JSON 里没有 list/class 字段' };
  } catch (err) {
    return { ok: false, empty: false, reason: `JSON 解析失败：${truncate(String((err as Error)?.message ?? err), 60)}` };
  }
}

/** 状态码三态判定：只有 404/410/DNS 永久失败才判死，其余一律归 uncertain */
function stateOfStatus(status: number): LivenessState {
  if (status === 404 || status === 410) return 'dead';
  if (status >= 200 && status < 300) return 'alive';
  if (status === 0) return 'uncertain';
  if (status >= 500) return 'uncertain';
  return 'uncertain';
}

function dnsPermanent(error: string): boolean {
  return /ENOTFOUND|EAI_NONAME|EAI_NODATA|EAI_FAIL/i.test(error);
}

async function probeOnce(
  site: SiteConfig,
  plan: { urls: string[]; kind: ProbeKind; reconstructed: boolean; allowHtml?: boolean },
  opts: ProbeOptions,
  hostStates: Map<string, HostState>,
  audit: TlsAuditEntry[],
): Promise<ProbeResult> {
  const startedAt = Date.now();
  const base: ProbeResult = {
    state: 'uncertain',
    reason: '',
    kind: plan.kind,
    probeUrl: null,
    reconstructed: false,
    elapsedMs: 0,
  };

  if (plan.urls.length === 0) {
    return {
      ...base,
      state: 'uncertain',
      reason: plan.kind === 'spider' ? 'spider 站无法还原真实 API（ext 里没有地址）' : '没有可探测的接口地址',
      unresolved: plan.urls.length === 0,
      elapsedMs: Date.now() - startedAt,
    };
  }

  let lastReason = '';
  let lastStatus = 0;
  let sawDead = false;

  for (const url of plan.urls) {
    // HTTP/HTTPS 协议互切：一个协议被墙/证书坏，不代表站点死
    const variants = [url];
    if (/^https:\/\//i.test(url)) variants.push(url.replace(/^https:/i, 'http:'));
    else if (/^http:\/\//i.test(url)) variants.push(url.replace(/^http:/i, 'https:'));

    for (const target of variants) {
      const res = await requestWithTlsFallback(target, opts, hostStates, audit);
      lastStatus = res.status;

      if (res.error && res.status === 0) {
        lastReason = res.tlsError ? `TLS 失败：${truncate(res.tlsError, 60)}` : `网络错误：${res.error}`;
        if (dnsPermanent(res.error)) {
          sawDead = true;
          lastReason = `DNS 永久失败：${res.error}`;
        }
        continue;
      }

      const byStatus = stateOfStatus(res.status);
      if (byStatus === 'dead') {
        // 还原出来的地址是推导的（规则文件里抽的域名 + 拼出来的首页），
        // 它 404 不代表站点死了，只能算测不到
        if (plan.reconstructed) {
          lastReason = `HTTP ${res.status}（还原地址，按不确定保留）`;
          continue;
        }
        sawDead = true;
        lastReason = `HTTP ${res.status}`;
        continue;
      }
      if (res.status < 200 || res.status >= 300) {
        lastReason = `HTTP ${res.status}`;
        continue;
      }

      const verdict = judgeContent(plan.kind, res.body, plan.allowHtml === true);
      if (verdict.ok) {
        return {
          ...base,
          state: 'alive',
          reason: verdict.reason,
          probeUrl: target,
          reconstructed: plan.reconstructed,
          status: res.status,
          empty: verdict.empty,
          media: 'skipped',
          elapsedMs: Date.now() - startedAt,
        };
      }

      lastReason = verdict.reason;
      // 200 但内容不对：可能是反爬/验证，归 uncertain，不判死
    }
  }

  return {
    ...base,
    state: sawDead ? 'dead' : 'uncertain',
    reason: lastReason || '未取得有效响应',
    status: lastStatus || undefined,
    elapsedMs: Date.now() - startedAt,
  };
}

/** 媒体探测：详情页取第一个播放地址，探 HEAD/Range 是否可拉流 */
async function probeMedia(site: SiteConfig, opts: ProbeOptions): Promise<'ok' | 'fail' | 'skipped'> {
  const api = String(site.api ?? '').trim();
  if (!isHttpUrl(api)) return 'skipped';

  const search = await rawRequest(withParam(canonicalUrlKey(api), 'ac=detail&wd=电影'), opts.timeoutMs, false, opts.allowPrivate);
  if (search.status !== 200) return 'skipped';

  let id = '';
  try {
    const data = parseJsonLenient(search.body) as Record<string, unknown>;
    const list = (data.list ?? data.data) as unknown;
    if (Array.isArray(list) && list.length > 0) {
      const first = list[0] as Record<string, unknown>;
      id = String(first.vod_id ?? first.id ?? '');
    }
  } catch {
    return 'skipped';
  }
  if (!id) return 'skipped';

  const detail = await rawRequest(
    `${withParam(canonicalUrlKey(api), 'ac=detail')}&ids=${encodeURIComponent(id)}`,
    opts.timeoutMs,
    false,
    opts.allowPrivate,
  );
  if (detail.status !== 200) return 'skipped';

  let playUrl = '';
  try {
    const data = parseJsonLenient(detail.body) as Record<string, unknown>;
    const list = (data.list ?? data.data) as unknown;
    if (Array.isArray(list) && list.length > 0) {
      const first = list[0] as Record<string, unknown>;
      const raw = String(first.vod_play_url ?? '');
      const m = raw.match(/https?:\/\/[^\s#$]+\.(m3u8|mp4|flv|mkv)[^\s#$]*/i);
      if (m) playUrl = m[0];
    }
  } catch {
    return 'skipped';
  }
  if (!playUrl) return 'fail';

  const media = await rawRequest(playUrl, opts.timeoutMs, false, opts.allowPrivate);
  if (media.status >= 200 && media.status < 400) return 'ok';
  if (/ENOTFOUND|EAI_NONAME/i.test(media.error ?? '')) return 'fail';
  return 'fail';
}

export interface ProbeContext {
  options: ProbeOptions;
  hostStates: Map<string, HostState>;
  audit: TlsAuditEntry[];
  /** 规则文件抓取缓存：绝对地址 → 抽出来的站点 origin（空串表示抓不到或抽不出）。存 Promise 以便并发同文件只抓一次 */
  ruleCache: Map<string, Promise<string>>;
  /** 复探用的等待，测试里可以置 0 */
  wait: (ms: number) => Promise<void>;
}

export function createProbeContext(options: Partial<ProbeOptions> = {}, wait?: (ms: number) => Promise<void>): ProbeContext {
  return {
    options: { ...DEFAULT_PROBE_OPTIONS, ...options },
    hostStates: new Map(),
    audit: [],
    ruleCache: new Map(),
    wait: wait ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms))),
  };
}

/**
 * ext 指向规则文件时，先把文件抓下来，从「首页推荐链接/片单前缀/分类链接」里取域名，
 * 再探该域名首页。XBPQ / XYQHiker 这类通用壳的站全靠这一步才有可能测到。
 * 同一个规则文件被多个站引用时只抓一次。
 */
async function resolveExtOrigin(
  extRef: string,
  origin: string,
  ctx: ProbeContext,
): Promise<{ probeUrl: string } | null> {
  const target = resolveRef(extRef, origin);
  if (!target) return null;

  let pending = ctx.ruleCache.get(target);
  if (!pending) {
    pending = (async () => {
      const res = await requestWithTlsFallback(target, ctx.options, ctx.hostStates, ctx.audit);
      if (res.status < 200 || res.status >= 300 || !res.body) return '';
      try {
        const picked = pickRuleUrl(parseJsonLenient(res.body));
        return picked.url ? originOf(picked.url) : '';
      } catch {
        return '';
      }
    })();
    ctx.ruleCache.set(target, pending);
  }

  const siteOrigin = await pending;
  return siteOrigin ? { probeUrl: `${siteOrigin}/` } : null;
}

/** 单个站点测活：三态 + 死站同轮复探 */
export async function probeSite(site: SiteConfig, ctx: ProbeContext, origin?: string): Promise<ProbeResult> {
  let plan: { urls: string[]; kind: ProbeKind; reconstructed: boolean; allowHtml?: boolean; extRef?: string } =
    buildProbePlan(site);

  // ext 是规则文件：抓文件 → 抽域名 → 探首页（HTML 形态）
  if (plan.urls.length === 0 && plan.extRef) {
    const resolved = await resolveExtOrigin(plan.extRef, origin ?? '', ctx);
    if (resolved) {
      plan = { urls: [resolved.probeUrl], reconstructed: true, kind: plan.kind, allowHtml: true };
    }
  }

  let result = await probeOnce(site, plan, ctx.options, ctx.hostStates, ctx.audit);

  let retries = ctx.options.retryDead;
  while (result.state === 'dead' && retries > 0) {
    retries -= 1;
    await ctx.wait(ctx.options.retryDelayMs);
    const again = await probeOnce(site, plan, ctx.options, ctx.hostStates, ctx.audit);
    // 复探只要不再判死，就按不确定处理——避免一次抖动把站杀了
    result = again.state === 'dead' ? again : { ...again, state: 'uncertain', reason: `复探结果：${again.reason}` };
  }

  if (result.state === 'alive' && ctx.options.depth === 'full') {
    result.media = await probeMedia(site, ctx.options);
  }
  return result;
}

/** 并发跑一批站点，返回 key → 结果。origin = 该站点所属配置源的地址（解析 ext 相对路径要用） */
export async function probeSites(
  items: { key: string; site: SiteConfig; origin?: string }[],
  ctx: ProbeContext,
  concurrency: number,
  onProgress?: (done: number, total: number) => void,
): Promise<Map<string, ProbeResult>> {
  const out = new Map<string, ProbeResult>();
  let cursor = 0;
  let done = 0;

  const workers = Array.from({ length: Math.max(1, Math.min(concurrency, items.length)) }, async () => {
    for (;;) {
      const index = cursor;
      cursor += 1;
      const item = items[index];
      if (!item) return;
      try {
        out.set(item.key, await probeSite(item.site, ctx, item.origin));
      } catch (err) {
        out.set(item.key, {
          state: 'uncertain',
          reason: `探测异常：${truncate(String((err as Error)?.message ?? err), 80)}`,
          kind: 'unknown',
          probeUrl: null,
          elapsedMs: 0,
        });
      }
      done += 1;
      onProgress?.(done, items.length);
    }
  });

  await Promise.all(workers);
  return out;
}

export { siteProbeRef };
