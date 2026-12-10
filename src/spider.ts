import type { ResolvedRepo, SiteConfig } from './types.js';
import type { SiteEntry } from './dedupe.js';
import { absolutizeRef, absolutizeSpider, typeOf } from './normalize.js';
import { chunk, isHttpUrl } from './utils.js';

export interface SpiderVote {
  spider: string;
  votes: number;
  repos: string[];
}

export interface SpiderDecision {
  winner: string;
  votes: SpiderVote[];
}

/**
 * 全局 spider 投票：多个源合并时，谁当全局 spider 不是「第一个说了算」——
 * 按声明该 spider 的仓数量投票，票数相同再按站点数加权，减少「一个源把整体 jar 带偏」。
 */
export function voteSpider(repos: ResolvedRepo[]): SpiderDecision {
  const tally = new Map<string, { votes: number; sites: number; repos: string[] }>();

  for (const repo of repos) {
    const spider = absolutizeSpider(repo.config.spider, repo.origin);
    if (!spider) continue;
    const hit = tally.get(spider) ?? { votes: 0, sites: 0, repos: [] };
    hit.votes += 1;
    hit.sites += repo.siteCount;
    hit.repos.push(repo.name);
    tally.set(spider, hit);
  }

  const votes: SpiderVote[] = Array.from(tally.entries())
    .map(([spider, v]) => ({ spider, votes: v.votes, repos: v.repos }))
    .sort((a, b) => {
      if (b.votes !== a.votes) return b.votes - a.votes;
      return (tally.get(b.spider)!.sites ?? 0) - (tally.get(a.spider)!.sites ?? 0);
    });

  return { winner: votes[0]?.spider ?? '', votes };
}

export interface JarAssignResult {
  sites: SiteEntry[];
  assigned: number;
  notes: string[];
}

/**
 * per-site jar 分配。
 *
 * 这是合并能不能「用得起来」的分水岭：type:3 站点依赖某个 spider jar 才能工作。
 * 如果某站点来自和自己全局 spider 不同的源，就必须给它单独写 jar 字段，
 * 否则它会去加载 winner 的 jar，结果就是「能导入、点开就报错」。
 */
export function assignPerSiteJar(
  sites: SiteEntry[],
  repoSpider: Map<string, string>,
  winner: string,
): JarAssignResult {
  const notes: string[] = [];
  let assigned = 0;

  const out = sites.map((entry) => {
    const site = { ...entry.site } as SiteConfig;
    if (typeOf(site) !== 3) return { ...entry, site };
    if (typeof site.jar === 'string' && site.jar.trim()) return { ...entry, site };

    const ownSpider = repoSpider.get(entry.repoName) ?? '';
    const inherited = ownSpider || winner;
    if (inherited && inherited !== winner) {
      site.jar = inherited;
      assigned += 1;
    }
    return { ...entry, site };
  });

  if (assigned > 0) {
    notes.push(
      `为 ${assigned} 个 type:3 站点补写了 per-site jar（它们来自使用了不同 spider 的源）`,
    );
  }

  return { sites: out, assigned, notes };
}

export interface JarHealth {
  url: string;
  ok: boolean;
  status?: number;
  bytes?: number;
  error?: string;
}

export interface JarCheckOptions {
  timeoutMs?: number;
  concurrency?: number;
  minBytes?: number;
}

/** 抽出配置里所有需要下载的 jar 引用（全局 spider 与 per-site jar），含相对路径 */
export function collectJarUrls(sites: SiteConfig[], spider: string): string[] {
  const urls = new Set<string>();
  const push = (value: string | undefined) => {
    const raw = String(value ?? '').trim();
    if (!raw) return;
    const head = raw.split(';')[0]!.trim();
    if (head) urls.add(head);
  };
  push(spider);
  for (const site of sites) {
    if (typeof site.jar === 'string') push(site.jar);
  }
  return Array.from(urls);
}

/**
 * jar 可达性检查：只取前 2KB，避免把整个 jar 拉下来。
 * 结论仅用于报告，不自动删站点——jar 可能只是临时抽风。
 */
export async function checkJars(
  urls: string[],
  options: JarCheckOptions = {},
): Promise<Map<string, JarHealth>> {
  const timeoutMs = options.timeoutMs ?? 8000;
  const concurrency = options.concurrency ?? 6;
  const minBytes = options.minBytes ?? 2048;
  const result = new Map<string, JarHealth>();

  for (const batch of chunk(urls, concurrency)) {
    await Promise.all(
      batch.map(async (url) => {
        try {
          const res = await fetch(url, {
            headers: { 'User-Agent': 'Mozilla/5.0', Range: 'bytes=0-2047' },
            signal: AbortSignal.timeout(timeoutMs),
            redirect: 'follow',
          });
          const buf = await res.arrayBuffer();
          const bytes = buf.byteLength;
          const declared = Number(res.headers.get('content-length') ?? 0);
          const sizeOk = bytes >= Math.min(minBytes, declared || minBytes) || declared > 20000;
          result.set(url, {
            url,
            ok: res.ok && (sizeOk || bytes > 1024),
            status: res.status,
            bytes: declared || bytes,
          });
        } catch (err) {
          result.set(url, { url, ok: false, error: String((err as Error)?.message ?? err) });
        }
      }),
    );
  }

  return result;
}

/** 站点自身依赖的 jar 是否不可达 */
export function jarDeadFor(site: SiteConfig, spider: string, health: Map<string, JarHealth>): boolean {
  if (typeOf(site) !== 3) return false;
  const own = typeof site.jar === 'string' ? site.jar.split(';')[0]!.trim() : '';
  const target = own || spider.split(';')[0]!.trim();
  if (!target) return false;
  const hit = health.get(target);
  return hit ? !hit.ok : false;
}

export { absolutizeRef };
