import { createHash } from 'node:crypto';
import { stripProxyPrefix } from './utils.js';

/**
 * 探活参数：这些参数只影响「取哪一页、搜什么词」，不影响站点身份。
 * 不剥掉的话，同一个接口的 ?ac=detail、?ac=list、?wd=xx 会被当成不同站点。
 */
const PROBE_PARAMS = new Set(['ac', 'pg', 'wd', 'at', 'ids', 't', 'page']);

/**
 * URL 规范键。
 *
 * 规则刻意保守：**只小写 host**，路径与 query 的大小写一律保留。
 * 生态里不少接口的 path 是大小写敏感的（`/API.php` 与 `/api.php` 可能是两个东西），
 * 全串小写会把不同站点合并成一个，属于不可逆的误合并。
 */
export function canonicalUrlKey(raw: string): string {
  const input = String(raw ?? '').trim();
  if (!input) return '';

  const stripped = stripProxyPrefix(input);
  if (!/^https?:\/\//i.test(stripped)) {
    // csp_Xxx / py_Xxx 这类类名引用，区分大小写，只去空白
    return stripped;
  }

  try {
    const u = new URL(stripped);
    u.hash = '';

    const kept: [string, string][] = [];
    for (const [key, value] of u.searchParams.entries()) {
      if (PROBE_PARAMS.has(key.toLowerCase())) continue;
      kept.push([key, value]);
    }
    kept.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));

    const query = kept.map(([k, v]) => `${k}=${v}`).join('&');
    const port = u.port && !((u.protocol === 'https:' && u.port === '443') || (u.protocol === 'http:' && u.port === '80'))
      ? `:${u.port}`
      : '';
    const path = u.pathname === '/' ? '' : u.pathname;

    return `${u.protocol.toLowerCase()}//${u.hostname.toLowerCase()}${port}${path}${query ? `?${query}` : ''}`;
  } catch {
    return stripped.replace(/\/+$/, '');
  }
}

/** 失败记忆只落指纹，不落源地址：即使账本被公开提交也看不出站点是谁 */
export function urlFingerprint(raw: string, len = 20): string {
  return createHash('sha256').update(canonicalUrlKey(raw)).digest('hex').slice(0, len);
}

/**
 * 站点身份指纹：优先取真实可探测的 api 地址。
 *
 * 注意：爬虫站的 api 是 `csp_Xxx` 这类**类名**，几百个站会共用同一个字符串，
 * 直接拿它当身份会让「一个站挂掉」污染整批站点的健康记录，所以类名一律退到 key。
 */
export function siteProbeRef(site: { api?: unknown; key?: unknown }): string {
  const api = String(site.api ?? '').trim();
  if (/^https?:\/\//i.test(api)) return api;
  const key = String(site.key ?? '').trim();
  if (key) return `key:${key}`;
  return api;
}
