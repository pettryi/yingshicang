import { mkdirSync, readFileSync, existsSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve as resolvePath } from 'node:path';
import { isHttpUrl, idnToAscii, isPrivateAddress, sha1, sleep, truncate } from './utils.js';

export interface FetchOptions {
  timeoutMs: number;
  retries: number;
  userAgent: string;
  maxBytes: number;
  allowPrivate: boolean;
  cacheDir: string;
  offlineFallback: boolean;
  /** 每个请求之间的间隔，降低被限流概率 */
  intervalMs: number;
}

export interface FetchOutcome {
  ref: string;
  text: string;
  via: 'network' | 'cache' | 'file';
  status?: number;
  bytes: number;
  elapsedMs: number;
  error?: string;
}

export type Loader = (ref: string) => Promise<FetchOutcome>;

export const DEFAULT_FETCH_OPTIONS: FetchOptions = {
  timeoutMs: 15000,
  retries: 2,
  // 简洁 UA：部分接口对完整 Chrome UA 反而下发挑战页
  userAgent: 'Mozilla/5.0',
  maxBytes: 4 * 1024 * 1024,
  allowPrivate: false,
  cacheDir: '.cache',
  offlineFallback: true,
  intervalMs: 300,
};

interface CacheEntry {
  ref: string;
  fetchedAt: string;
  text: string;
}

function cachePath(cacheDir: string, ref: string): string {
  return join(cacheDir, 'snapshots', `${sha1(ref)}.json`);
}

function readCache(cacheDir: string, ref: string): CacheEntry | null {
  const file = cachePath(cacheDir, ref);
  if (!existsSync(file)) return null;
  try {
    const entry = JSON.parse(readFileSync(file, 'utf-8')) as CacheEntry;
    return typeof entry.text === 'string' && entry.text.length > 0 ? entry : null;
  } catch {
    return null;
  }
}

function writeCache(cacheDir: string, ref: string, text: string): void {
  const file = cachePath(cacheDir, ref);
  mkdirSync(dirname(file), { recursive: true });
  const entry: CacheEntry = { ref, fetchedAt: new Date().toISOString(), text };
  writeFileSync(file, JSON.stringify(entry), 'utf-8');
}

function isTransient(err: unknown): boolean {
  const name = (err as { name?: string } | null)?.name ?? '';
  if (name === 'TimeoutError' || name === 'AbortError') return true;
  if (name === 'TypeError') return true; // fetch 的网络层错误
  const message = String((err as { message?: string } | null)?.message ?? '');
  return /ECONNRESET|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|socket hang up|fetch failed/i.test(message);
}

function assertSafe(ref: string, allowPrivate: boolean): void {
  let host = '';
  try {
    host = new URL(ref).hostname;
  } catch {
    return;
  }
  if (!allowPrivate && isPrivateAddress(host)) {
    throw new Error(`拒绝访问内网地址：${host}（如确需本地调试请开 allowPrivate）`);
  }
}

/**
 * 创建一个带缓存兜底的加载器：
 *   - http(s) 走网络，失败且 offlineFallback 时回退上一次成功快照
 *   - 其它路径按本地文件读取
 *   - 同一 ref 在一次构建内只请求一次
 */
export function createLoader(
  options: Partial<FetchOptions> = {},
  cwd = process.cwd(),
): Loader & { stats: () => { network: number; cache: number; file: number } } {
  const opts: FetchOptions = { ...DEFAULT_FETCH_OPTIONS, ...options };
  const memo = new Map<string, FetchOutcome>();
  const stats = { network: 0, cache: 0, file: 0 };

  async function loadOnce(ref: string): Promise<FetchOutcome> {
    const started = Date.now();

    if (!isHttpUrl(ref)) {
      const file = resolvePath(cwd, ref);
      if (!existsSync(file)) throw new Error(`本地文件不存在：${file}`);
      const text = readFileSync(file, 'utf-8');
      stats.file += 1;
      return { ref, text, via: 'file', bytes: Buffer.byteLength(text), elapsedMs: Date.now() - started };
    }

    const target = idnToAscii(ref);
    assertSafe(target, opts.allowPrivate);

    let lastError: string = '未知错误';
    const attempts = opts.retries + 1;

    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      try {
        const res = await fetch(target, {
          headers: {
            'User-Agent': opts.userAgent,
            Accept: 'application/json,text/plain,*/*',
          },
          signal: AbortSignal.timeout(opts.timeoutMs),
          redirect: 'follow',
        });

        if (!res.ok) {
          const body = await res.text().catch(() => '');
          lastError = `HTTP ${res.status} ${truncate(body.replace(/\s+/g, ' '), 80)}`;
          // 4xx/5xx 视为确定性失败，除了 429 需要退避
          if (res.status === 429 && attempt < attempts) {
            await sleep(1000 * attempt * 2);
            continue;
          }
          throw new Error(lastError);
        }

        const contentLength = Number(res.headers.get('content-length') ?? 0);
        if (contentLength > opts.maxBytes) {
          throw new Error(`响应体过大（${contentLength} 字节，上限 ${opts.maxBytes}）`);
        }

        const text = await res.text();
        if (text.trim().length === 0) {
          lastError = '响应内容为空';
          if (attempt < attempts) {
            await sleep(600 * attempt * 2);
            continue;
          }
          throw new Error(lastError);
        }

        if (Buffer.byteLength(text) > opts.maxBytes) {
          throw new Error(`响应体过大（超过 ${opts.maxBytes} 字节）`);
        }

        if (opts.intervalMs > 0) await sleep(opts.intervalMs);
        stats.network += 1;
        writeCache(opts.cacheDir, ref, text);
        return {
          ref,
          text,
          via: 'network',
          status: res.status,
          bytes: Buffer.byteLength(text),
          elapsedMs: Date.now() - started,
        };
      } catch (err) {
        lastError = String((err as Error)?.message ?? err);
        const transient = isTransient(err) || /响应内容为空/.test(lastError);
        if (transient && attempt < attempts) {
          await sleep(700 * attempt * 2);
          continue;
        }
        break;
      }
    }

    if (opts.offlineFallback) {
      const cached = readCache(opts.cacheDir, ref);
      if (cached) {
        stats.cache += 1;
        return {
          ref,
          text: cached.text,
          via: 'cache',
          bytes: Buffer.byteLength(cached.text),
          elapsedMs: Date.now() - started,
          error: `${lastError}（已使用 ${cached.fetchedAt} 的缓存快照）`,
        };
      }
    }

    throw new Error(lastError);
  }

  const loader = async (ref: string): Promise<FetchOutcome> => {
    const hit = memo.get(ref);
    if (hit) return hit;
    const result = await loadOnce(ref);
    memo.set(ref, result);
    return result;
  };

  loader.stats = () => ({ ...stats });
  return loader;
}

/** 仅供测试：构造一个内存加载器 */
export function createMemoryLoader(files: Record<string, string>): Loader {
  return async (ref: string): Promise<FetchOutcome> => {
    const text = files[ref];
    if (text === undefined) throw new Error(`找不到：${ref}`);
    return { ref, text, via: 'file', bytes: Buffer.byteLength(text), elapsedMs: 0 };
  };
}
