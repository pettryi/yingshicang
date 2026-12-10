import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';

export interface MirrorChannel {
  name: 'raw' | 'ghproxy' | 'jsdelivr' | 'gitee';
  url: string;
  /** 短超时可达性探测结果：null = 没探 */
  reachable: boolean | null;
  status?: number;
  ms?: number;
}

export interface MirrorEntry {
  artifact: string;
  path: string;
  channels: MirrorChannel[];
  /** 候选索引，不代表内容已校验 */
  verified: false;
}

export interface MirrorOptions {
  owner: string;
  repo: string;
  branch: string;
  timeoutMs: number;
  ghproxy: string;
  jsdelivr: boolean;
  /** Gitee 镜像前缀，形如 https://gitee.com/<user>/<repo>/raw/<branch> */
  gitee?: string;
}

/** 短超时可达性探测：只发 HEAD，失败再试一次 GET（部分 CDN 不支持 HEAD） */
function reach(target: string, timeoutMs: number): Promise<{ reachable: boolean; status?: number; ms: number }> {
  const startedAt = Date.now();
  return new Promise((resolve) => {
    let done = false;
    const finish = (reachable: boolean, status?: number): void => {
      if (done) return;
      done = true;
      resolve({ reachable, status, ms: Date.now() - startedAt });
    };

    let u: URL;
    try {
      u = new URL(target);
    } catch {
      finish(false);
      return;
    }

    const mod = u.protocol === 'https:' ? httpsRequest : httpRequest;
    const req = mod(
      {
        protocol: u.protocol,
        hostname: u.hostname,
        path: `${u.pathname}${u.search}`,
        method: 'HEAD',
        timeout: timeoutMs,
        headers: { 'User-Agent': 'Mozilla/5.0' },
      },
      (res) => {
        finish((res.statusCode ?? 0) > 0 && (res.statusCode ?? 0) < 400, res.statusCode);
        res.destroy();
      },
    );
    req.on('timeout', () => {
      req.destroy();
      finish(false);
    });
    req.on('error', () => finish(false));
    req.end();
  });
}

export function candidateChannels(path: string, opts: MirrorOptions): MirrorChannel[] {
  const rawUrl = `https://raw.githubusercontent.com/${opts.owner}/${opts.repo}/${opts.branch}/${path}`;
  const channels: MirrorChannel[] = [{ name: 'raw', url: rawUrl, reachable: null }];

  if (opts.ghproxy) {
    channels.push({ name: 'ghproxy', url: `${opts.ghproxy.replace(/\/+$/, '')}/${rawUrl}`, reachable: null });
  }
  if (opts.jsdelivr) {
    channels.push({
      name: 'jsdelivr',
      url: `https://cdn.jsdelivr.net/gh/${opts.owner}/${opts.repo}@${opts.branch}/${path}`,
      reachable: null,
    });
  }
  if (opts.gitee) {
    channels.push({ name: 'gitee', url: `${opts.gitee.replace(/\/+$/, '')}/${path}`, reachable: null });
  }

  return channels;
}

/**
 * 多通道候选索引。
 * 刻意标 `verified: false`：这里只做「短超时能不能连上」，不代表内容正确、
 * 更不代表播放器一定拿得到——不能冒充已验证。
 */
export async function buildMirrorIndex(
  artifacts: { artifact: string; path: string }[],
  opts: MirrorOptions,
  concurrency = 4,
): Promise<MirrorEntry[]> {
  const entries: MirrorEntry[] = artifacts.map((a) => ({
    artifact: a.artifact,
    path: a.path,
    channels: candidateChannels(a.path, opts),
    verified: false,
  }));

  const tasks: { entry: MirrorEntry; channel: MirrorChannel }[] = [];
  for (const entry of entries) for (const channel of entry.channels) tasks.push({ entry, channel });

  let cursor = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(concurrency, tasks.length)) }, async () => {
    for (;;) {
      const task = tasks[cursor];
      cursor += 1;
      if (!task) return;
      const result = await reach(task.channel.url, opts.timeoutMs);
      task.channel.reachable = result.reachable;
      task.channel.status = result.status;
      task.channel.ms = result.ms;
    }
  });

  await Promise.all(workers);
  return entries;
}
