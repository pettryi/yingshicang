import { createHash } from 'node:crypto';
import { isIP } from 'node:net';

export function sha1(input: string): string {
  return createHash('sha1').update(input).digest('hex');
}

export function shortHash(input: string, len = 6): string {
  return sha1(input).slice(0, len);
}

/** 稳定序列化：对象键排序，用于比较两个 JSON 值是否语义相同 */
export function stableStringify(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return '[' + value.map(stableStringify).join(',') + ']';
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return (
    '{' +
    keys
      .filter((k) => obj[k] !== undefined)
      .map((k) => JSON.stringify(k) + ':' + stableStringify(obj[k]))
      .join(',') +
    '}'
  );
}

export function isMissing(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value === 'string') return value.trim() === '';
  if (typeof value === 'number') return Number.isNaN(value);
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === 'object') return Object.keys(value as object).length === 0;
  return false;
}

/**
 * 归一化 api 地址：去空白、去 fragment、小写主机、去末尾斜杠。
 * 非 URL（如 csp_AppYsV2 这类爬虫类名）只做 trim，不做小写——类名区分大小写。
 */
export function normalizeApi(api: unknown): string {
  const raw = String(api ?? '').trim();
  if (!raw) return '';
  if (!/^https?:\/\//i.test(raw)) return raw;
  try {
    const u = new URL(raw);
    u.hash = '';
    if (u.pathname.length > 1) u.pathname = u.pathname.replace(/\/+$/, '');
    u.protocol = u.protocol.toLowerCase();
    u.hostname = u.hostname.toLowerCase();
    return u.toString();
  } catch {
    return raw.replace(/\/+$/, '');
  }
}

/** 归一化 ext：字符串里若是 JSON 就按排序键重排，避免键顺序不同导致漏合并 */
export function normalizeExt(ext: unknown): string {
  if (isMissing(ext)) return '';
  if (typeof ext === 'string') {
    const t = ext.trim();
    if (!t) return '';
    if (/^[[{]/.test(t)) {
      try {
        return stableStringify(JSON.parse(t));
      } catch {
        return t;
      }
    }
    return t;
  }
  return stableStringify(ext);
}

/**
 * 剥离常见 GitHub 代理前缀，让 `ghproxy.net/https://raw...` 与 `https://raw...`
 * 被视为同一条线路，避免同一源被多代理形态重复录入。
 */
export function stripProxyPrefix(url: string): string {
  let s = url.trim();
  const re = /^https?:\/\/[^/]*(ghproxy|gh-proxy|mirror|proxy)[^/]*\/(https?:\/\/.+)$/i;
  for (let i = 0; i < 3; i++) {
    const m = s.match(re);
    if (!m) break;
    s = m[2]!;
  }
  return s;
}

export function isHttpUrl(value: string): boolean {
  return /^https?:\/\//i.test(value.trim());
}

/** 中文域名转 punycode，避免 DNS 解析失败（Node 的 URL 已内置，这里做显式兜底） */
export function idnToAscii(url: string): string {
  try {
    const u = new URL(url);
    if (/[^\x00-\x7f]/.test(u.hostname)) {
      return new URL(u.href).toString();
    }
    return url;
  } catch {
    return url;
  }
}

function privateIPv4(ip: string): boolean {
  const parts = ip.split('.').map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return false;
  const [a = 0, b = 0] = parts;
  if (a === 10) return true;
  if (a === 127) return true;
  if (a === 0) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a >= 224) return true;
  return false;
}

/** SSRF 防护：仅拦截字面量私网地址，域名交给 DNS 层，避免误杀正常源 */
export function isPrivateAddress(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  if (host === '::1' || host === '0.0.0.0') return true;
  if (host.startsWith('fe80:') || host.startsWith('fc') || host.startsWith('fd')) return true;
  if (isIP(host) === 4) return privateIPv4(host);
  return false;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!;
}

/** 生成文件名安全的 id：保留 ascii，中文名退回 源N+短哈希 */
export function slugify(name: string, fallbackIndex: number): string {
  const ascii = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const base = ascii || `src${fallbackIndex + 1}`;
  return `${base}-${shortHash(name, 4)}`;
}

export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export function truncate(text: string, max: number): string {
  return text.length <= max ? text : text.slice(0, max - 3) + '...';
}
