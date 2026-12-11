import { existsSync, readFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import { writeJson } from './output.js';
import type { SiteConfig } from './types.js';

/**
 * jar 修复：把「配置里引用了、但已经下载不到」的 csp jar，定向换成一个仍可达、
 * 且 dex 里确实带着该站点 api 类的 jar。
 *
 * 为什么这么做：TVBox 的 csp 站只有 jar 里存在 `com.github.catvod.spider.<类>` 才能起来，
 * 类名对不上等于白给。所以换 jar 的判据不是「名字像」，而是「这个类真的在里面」。
 *
 * 两类动作：
 *  - 下载不到 → 换同类名的活 jar（含大小写唯一的兜底）
 *  - 能下载但只有明文 http → 升级到同一文件的 https 版本（Android 9+ 默认禁 cleartext）
 * 能下载且已是 https 的一律不动，避免给正常站点平白多一个失败点。
 */

export interface JarClassInfo {
  url: string;
  ok: boolean;
  md5?: string;
  bytes?: number;
  classes: string[];
  error?: string;
  /** 真正下载到的时间；命中缓存时沿用旧值 */
  fetchedAt?: string;
  via?: string;
  /** 实际成功的那个通道地址：http 源如果 https 能通，这里就是 https 版本 */
  resolvedUrl?: string;
}

export interface JarIndexFile {
  updatedAt: string;
  note?: string;
  entries: Record<string, JarClassInfo>;
}

const DEX_CLASS_RE = /com\/github\/catvod\/spider\/([A-Za-z0-9_$]{2,48})/g;

/** 从 zip 里取 classes.dex 并抽出 spider 类名；不是合法 zip 返回 null */
export function dexClassesFromZip(buf: Buffer): string[] | null {
  if (buf.length < 30 || buf.readUInt32LE(0) !== 0x04034b50) {
    // 有的 jar 前面带空白，往后找第一个本地文件头
    const at = buf.indexOf(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
    if (at < 0) return null;
    buf = buf.subarray(at);
  }
  let eocd = -1;
  const tailStart = Math.max(0, buf.length - 66000);
  for (let i = buf.length - 22; i >= tailStart; i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return null;
  const count = buf.readUInt16LE(eocd + 10);
  let ptr = buf.readUInt32LE(eocd + 16);
  let dex: Buffer | null = null;
  for (let i = 0; i < count; i += 1) {
    if (ptr + 46 > buf.length || buf.readUInt32LE(ptr) !== 0x02014b50) break;
    const method = buf.readUInt16LE(ptr + 10);
    const compSize = buf.readUInt32LE(ptr + 20);
    const nameLen = buf.readUInt16LE(ptr + 28);
    const extraLen = buf.readUInt16LE(ptr + 30);
    const commentLen = buf.readUInt16LE(ptr + 32);
    const offset = buf.readUInt32LE(ptr + 42);
    const name = buf.subarray(ptr + 46, ptr + 46 + nameLen).toString('utf-8');
    if (name === 'classes.dex') {
      if (offset + 30 > buf.length) break;
      const localNameLen = buf.readUInt16LE(offset + 26);
      const localExtraLen = buf.readUInt16LE(offset + 28);
      const start = offset + 30 + localNameLen + localExtraLen;
      const raw = buf.subarray(start, start + compSize);
      if (method === 0) dex = Buffer.from(raw);
      else if (method === 8) {
        try {
          dex = inflateRawSync(raw);
        } catch {
          dex = null;
        }
      }
      break;
    }
    ptr += 46 + nameLen + extraLen + commentLen;
  }
  if (!dex) return null;
  const text = dex.toString('latin1');
  const found = new Set<string>();
  DEX_CLASS_RE.lastIndex = 0;
  let m: RegExpExecArray | null = DEX_CLASS_RE.exec(text);
  while (m) {
    found.add(m[1]!.split('$')[0]!);
    m = DEX_CLASS_RE.exec(text);
  }
  return Array.from(found).sort();
}

export function loadJarIndex(file: string): JarIndexFile {
  if (!existsSync(file)) return { updatedAt: '', entries: {} };
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf-8')) as JarIndexFile;
    return { updatedAt: parsed.updatedAt ?? '', note: parsed.note, entries: parsed.entries ?? {} };
  } catch {
    return { updatedAt: '', entries: {} };
  }
}

export function saveJarIndex(file: string, index: JarIndexFile): void {
  index.updatedAt = new Date().toISOString();
  writeJson(file, index);
}

/** `refs/heads/main` / `refs/tags/v1` 这类 ref 段要在换通道时还原成分支名 */
function normalizeRaw(url: string): { raw: string; owner?: string; repo?: string; ref?: string; path?: string } {
  let raw = url;
  const proxied = raw.match(/^https?:\/\/[^/]*gh-?proxy[^/]*\/(https?:\/\/.+)$/i);
  if (proxied) raw = proxied[1]!;
  const jsd = raw.match(/^https?:\/\/cdn\.jsdelivr\.net\/gh\/([^@]+)@([^/]+)\/(.+)$/i);
  if (jsd) return normalizeRaw(`https://raw.githubusercontent.com/${jsd[1]}/${jsd[2]}/${jsd[3]}`);
  const m = raw.match(/^https?:\/\/raw\.githubusercontent\.com\/([^/]+)\/([^/]+)\/(.+)$/i);
  if (!m) return { raw };
  const owner = m[1]!;
  const repo = m[2]!;
  let rest = m[3]!;
  const refMatch = rest.match(/^refs\/(?:heads|tags)\/([^/]+)\/(.+)$/i);
  if (refMatch) rest = `${refMatch[1]}/${refMatch[2]}`;
  const slash = rest.indexOf('/');
  if (slash < 0) return { raw: `https://raw.githubusercontent.com/${owner}/${repo}/${rest}` };
  const ref = rest.slice(0, slash);
  const path = rest.slice(slash + 1);
  return { raw: `https://raw.githubusercontent.com/${owner}/${repo}/${ref}/${path}`, owner, repo, ref, path };
}

/** 只裸 https 才算「首选通道」，代理/明文一律降级 */
export function isPlainHttps(url: string): boolean {
  return /^https:\/\//i.test(url) && !/(gh-?proxy|jsdelivr|ghproxy)/i.test(url);
}

/** 把各种写法展开成候选通道，dedupe 后按顺序试；http 源先试 https 版本 */
export function jarChannels(url: string): string[] {
  const out: string[] = [];
  const { raw, owner, repo, ref, path } = normalizeRaw(url);
  if (/^http:\/\//i.test(url)) out.push(url.replace(/^http:/i, 'https:'));
  out.push(url);
  if (raw !== url) out.push(raw);
  if (owner && repo && ref && path) {
    out.push(`https://cdn.jsdelivr.net/gh/${owner}/${repo}@${ref}/${path}`);
    out.push(`https://ghproxy.net/${raw}`);
    out.push(`https://gh-proxy.com/${raw}`);
  }
  return Array.from(new Set(out));
}

export interface RefreshOptions {
  timeoutMs?: number;
  concurrency?: number;
  /** 缓存有效期，超过则重新下载校验 */
  ttlDays?: number;
  /** 本次最多新建多少条记录（0 = 不限），控制首轮成本 */
  budget?: number;
  onProgress?: (done: number, total: number) => void;
}

/**
 * 保证 index 覆盖给定 url 集合：缺的、过期的下载一遍，其余复用缓存。
 * 下载失败也写进索引（ok:false），下次不必再空跑。
 */
export async function refreshJarIndex(
  urls: string[],
  index: JarIndexFile,
  options: RefreshOptions = {},
): Promise<{ fetched: number; reused: number; added: number }> {
  const timeoutMs = options.timeoutMs ?? 20000;
  const concurrency = options.concurrency ?? 6;
  const ttlMs = (options.ttlDays ?? 7) * 864e5;
  const budget = options.budget ?? 0;

  const stale = urls.filter((url) => {
    if (!/^https?:\/\//i.test(url)) return false;
    const hit = index.entries[url];
    if (!hit) return true;
    // 老记录没有 resolvedUrl，无法判断有没有 https 可用，重拉一遍补齐
    if (hit.ok) return !hit.resolvedUrl || Date.now() - Date.parse(hit.fetchedAt ?? '') > ttlMs;
    // 失败的也隔一段时间再试，避免每次都空转
    return Date.now() - Date.parse(hit.fetchedAt ?? '') > 864e5;
  });

  const targets = budget > 0 ? stale.slice(0, budget) : stale;
  let fetched = 0;
  let done = 0;
  const total = targets.length;
  const queue = [...targets];

  const worker = async (): Promise<void> => {
    for (;;) {
      const url = queue.shift();
      if (!url) return;
      let entry: JarClassInfo = { url, ok: false, classes: [] };
      for (const channel of jarChannels(url)) {
        try {
          const res = await fetch(channel, {
            headers: { 'User-Agent': 'Mozilla/5.0', Accept: '*/*' },
            signal: AbortSignal.timeout(timeoutMs),
            redirect: 'follow',
          });
          if (!res.ok) {
            entry = { ...entry, error: `HTTP ${res.status}` };
            continue;
          }
          const buf = Buffer.from(await res.arrayBuffer());
          const classes = dexClassesFromZip(buf);
          if (!classes) {
            entry = { ...entry, error: '不是合法 zip 或缺少 classes.dex' };
            continue;
          }
          const { createHash } = await import('node:crypto');
          entry = {
            url,
            ok: true,
            md5: createHash('md5').update(buf).digest('hex'),
            bytes: buf.length,
            classes,
            fetchedAt: new Date().toISOString(),
            via: channel === url ? 'direct' : 'mirror',
            resolvedUrl: channel,
          };
          break;
        } catch (err) {
          entry = { ...entry, error: String((err as Error)?.message ?? err).slice(0, 80) };
        }
      }
      index.entries[url] = entry;
      if (entry.ok) fetched += 1;
      done += 1;
      options.onProgress?.(done, total);
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, targets.length)) }, worker));
  return { fetched, reused: urls.length - targets.length, added: targets.length };
}

export interface JarFixTarget {
  key: string;
  api: string;
  jar: string;
  name?: string;
}

export interface JarReplacement {
  key: string;
  name?: string;
  api: string;
  /** 换了 jar 才有：命中的类名 */
  cls?: string;
  from: string;
  to: string;
  md5: string;
  /**
   * 这次替换的类型：
   *  - dead-jar：原 jar 下载不到，换成同类名的活 jar
   *  - dead-jar-case：原 jar 下载不到，活 jar 里只有大小写不同的同名类，连 api 大小写一起对齐
   *  - http-upgrade：jar 能下载，但只有明文 http（Android 9+ 默认禁），升级到同一文件的 https 版本
   */
  kind: 'dead-jar' | 'dead-jar-case' | 'http-upgrade';
  /** 大小写对齐后要写回站点的 api */
  apiTo?: string;
}

export interface JarFixPlan {
  replacements: JarReplacement[];
  /** 死 jar 且找不到能覆盖该类的替代品 */
  unresolved: { key: string; name?: string; api: string; from: string; reason: string }[];
  /** 能下载的 jar 数（不动的） */
  alive: number;
  /** 引用了 jar 但拿不到的 jar 数 */
  dead: number;
}

function classOf(api: string): string {
  return api.replace(/^csp_/i, '').trim();
}

/** 只对 csp_ 站点有意义：js/py 站不靠 jar 装载 */
function isCsp(api: string): boolean {
  return /^csp_/i.test(api.trim());
}

export function planJarFix(targets: JarFixTarget[], index: JarIndexFile): JarFixPlan {
  const replacements: JarReplacement[] = [];
  const unresolved: JarFixPlan['unresolved'] = [];
  const deadJars = new Set<string>();
  const aliveJars = new Set<string>();

  // 引用量统计：被越多站点依赖的 jar，越可能是真在用的、兼容性更好的那一个
  const usage = new Map<string, number>();
  for (const target of targets) {
    const url = target.jar.split(';')[0]!.trim();
    usage.set(url, (usage.get(url) ?? 0) + 1);
  }

  // 候选池：可达、带类清单、裸 https（代理/明文一律不当替代品），按「被依赖多 → 体积小」排
  const candidates = Object.values(index.entries)
    .filter((e) => e.ok && e.classes.length > 0 && e.md5 && isPlainHttps(e.url))
    .sort((a, b) => (usage.get(b.url) ?? 0) - (usage.get(a.url) ?? 0) || (a.bytes ?? 0) - (b.bytes ?? 0));

  const cache = new Map<string, JarClassInfo | undefined>();

  for (const target of targets) {
    const jarUrl = target.jar.split(';')[0]!.trim();
    if (!/^https?:\/\//i.test(jarUrl)) continue;
    const info = index.entries[jarUrl];

    if (info?.ok) {
      aliveJars.add(jarUrl);
      // 能下载的 jar 不动来源，只把明文 http 升级到同一文件的 https 版本
      // （Android 9+ 默认禁 cleartext，http 的 jar 在盒子上根本拉不下来）
      if (/^http:\/\//i.test(jarUrl) && info.resolvedUrl && /^https:\/\//i.test(info.resolvedUrl)) {
        replacements.push({
          key: target.key,
          name: target.name,
          api: target.api,
          from: jarUrl,
          to: info.resolvedUrl,
          md5: info.md5!,
          kind: 'http-upgrade',
        });
      }
      continue;
    }

    deadJars.add(jarUrl);
    if (!isCsp(target.api)) continue; // js/py 站不受 jar 影响

    const cls = classOf(target.api);
    if (!cls) continue;
    const cacheKey = `${jarUrl}|${cls}`;
    let hit = cache.get(cacheKey);
    if (hit === undefined) {
      hit = candidates.find((e) => e.url !== jarUrl && e.classes.includes(cls));
      cache.set(cacheKey, hit);
    }

    if (hit) {
      replacements.push({
        key: target.key,
        name: target.name,
        api: target.api,
        cls,
        from: jarUrl,
        to: hit.url,
        md5: hit.md5!,
        kind: 'dead-jar',
      });
      continue;
    }

    // 大小写兜底：Java 类名区分大小写，所以只有在「唯一一个 jar、且里面只有一个大小写变体」
    // 时才敢用，并且把站点 api 的大小写一起对齐，否则客户端依旧 ClassNotFound
    const ci = candidates.filter((e) => e.url !== jarUrl && e.classes.some((c) => c.toLowerCase() === cls.toLowerCase()));
    const distinct = new Set(ci.map((e) => e.url));
    const variant = distinct.size === 1 ? ci[0]!.classes.filter((c) => c.toLowerCase() === cls.toLowerCase()) : [];
    if (distinct.size === 1 && variant.length === 1) {
      const exact = variant[0]!;
      replacements.push({
        key: target.key,
        name: target.name,
        api: target.api,
        cls: exact,
        from: jarUrl,
        to: ci[0]!.url,
        md5: ci[0]!.md5!,
        kind: 'dead-jar-case',
        apiTo: `csp_${exact}`,
      });
      continue;
    }

    unresolved.push({
      key: target.key,
      name: target.name,
      api: target.api,
      from: jarUrl,
      reason: info?.error
        ? `原 jar 不可用（${info.error}），且没有替代 jar 含 ${cls}`
        : `原 jar 未取到，且没有替代 jar 含 ${cls}`,
    });
  }

  return { replacements, unresolved, alive: aliveJars.size, dead: deadJars.size };
}

/** 把替换落到站点上：`新地址;md5;<新 md5>`；大小写兜底时同时对齐 api */
export function applyJarFix(site: SiteConfig, replacement: JarReplacement | undefined): SiteConfig {
  if (!replacement) return site;
  const next: SiteConfig = { ...site, jar: `${replacement.to};md5;${replacement.md5}` };
  if (replacement.apiTo) next.api = replacement.apiTo;
  return next;
}

export function jarFixTargets(sites: SiteConfig[]): JarFixTarget[] {
  const out: JarFixTarget[] = [];
  for (const site of sites) {
    if (Number((site as { type?: number }).type ?? 0) !== 3) continue;
    const jar = typeof site.jar === 'string' ? site.jar.trim() : '';
    if (!jar) continue;
    out.push({
      key: String(site.key ?? site.name ?? ''),
      name: String(site.name ?? ''),
      api: String(site.api ?? ''),
      jar,
    });
  }
  return out;
}
