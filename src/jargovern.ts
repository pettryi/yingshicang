import type { SiteConfig } from './types.js';

export interface JarGovernOptions {
  /** 同一 jar 在别处带了 md5 pin 时，给没带的地方补上（统一/继承） */
  unifyPin: boolean;
  /** http 且没有 md5 pin 的 jar 直接剔除；默认关，开启有丢站风险 */
  dropHttpNoPin: boolean;
}

export const DEFAULT_JAR_GOVERN: JarGovernOptions = { unifyPin: true, dropHttpNoPin: false };

export interface JarParts {
  url: string;
  md5?: string;
  rest: string[];
}

/** `url;md5;xxxx` → { url, md5 } */
export function parseJarRef(ref: string): JarParts {
  const parts = String(ref ?? '').split(';');
  const url = (parts.shift() ?? '').trim();
  const rest = parts.map((p) => p.trim()).filter(Boolean);
  const md5Index = rest.findIndex((p) => p.toLowerCase() === 'md5');
  const md5 = md5Index >= 0 ? rest[md5Index + 1] : undefined;
  return { url, md5, rest };
}

function rebuild(parts: JarParts): string {
  const tail = parts.rest.length > 0 ? `;${parts.rest.join(';')}` : '';
  return `${parts.url}${tail}`;
}

export interface JarGovernResult {
  sites: SiteConfig[];
  spider?: string;
  /** 补上 md5 pin 的 jar 数 */
  pinned: number;
  /** 因 http 无 pin 被剔除的 jar 数 */
  dropped: number;
  notes: string[];
}

/**
 * jar 治理：
 *   1. 预收集所有 `url;md5;xxx`，建立 url → md5 表
 *   2. 统一/继承：没带 pin 的同名 jar 补上 pin（影视仓靠 md5 判断是否需要重新下载）
 *   3. http 且无 pin 的 jar 可选剔除——默认关，因为很多老源只有 http，剔了会丢站
 */
export function governJars(
  sites: SiteConfig[],
  spider: string | undefined,
  opts: JarGovernOptions = DEFAULT_JAR_GOVERN,
): JarGovernResult {
  const pinByUrl = new Map<string, string>();
  const notes: string[] = [];

  const collect = (ref: unknown): void => {
    const raw = String(ref ?? '').trim();
    if (!raw) return;
    const parts = parseJarRef(raw);
    if (!parts.url || !/^https?:\/\//i.test(parts.url)) return;
    if (parts.md5 && !pinByUrl.has(parts.url)) pinByUrl.set(parts.url, parts.md5);
  };

  collect(spider);
  for (const site of sites) collect(site.jar);

  let pinned = 0;
  let dropped = 0;

  const fix = (ref: unknown): string | undefined => {
    const raw = String(ref ?? '').trim();
    if (!raw) return undefined;
    const parts = parseJarRef(raw);
    if (!/^https?:\/\//i.test(parts.url)) return raw; // csp_/py_/js_ 类名原样返回

    const httpNoPin = /^http:\/\//i.test(parts.url) && !parts.md5;

    if (httpNoPin && opts.dropHttpNoPin) {
      dropped += 1;
      return undefined;
    }

    if (opts.unifyPin && !parts.md5) {
      const pin = pinByUrl.get(parts.url);
      if (pin) {
        pinned += 1;
        return rebuild({ url: parts.url, md5: pin, rest: [...parts.rest, 'md5', pin] });
      }
    }

    return raw;
  };

  const out: SiteConfig[] = [];
  for (const site of sites) {
    if (!site.jar) {
      out.push(site);
      continue;
    }
    const fixed = fix(site.jar);
    if (fixed === undefined) {
      const { jar: _jar, ...rest } = site;
      out.push(rest as SiteConfig);
      continue;
    }
    out.push(fixed === site.jar ? site : { ...site, jar: fixed });
  }

  const fixedSpider = fix(spider);
  if (spider && fixedSpider === undefined) {
    notes.push('全局 spider 是 http 且无 md5，已保留（剔除它会拖垮所有站点）');
  }

  if (pinned > 0) notes.push(`为 ${pinned} 处 jar 补上了 md5 pin（统一/继承）`);
  if (dropped > 0) notes.push(`剔除了 ${dropped} 处 http 且无 md5 的 jar`);

  return { sites: out, spider: fixedSpider ?? spider, pinned, dropped, notes };
}
