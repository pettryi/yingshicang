import { dirname, resolve as resolvePath } from 'node:path';
import type { MultiConfig, ResolvedRepo, SingleConfig } from './types.js';
import type { Loader } from './fetch.js';
import { parseJsonLenient } from './parse.js';
import { isHttpUrl, stripProxyPrefix } from './utils.js';

export interface ResolveOptions {
  maxDepth: number;
  /** 单次构建最多展开多少个节点，防止异常源把构建拖死 */
  maxNodes: number;
  maxChildrenPerRepo: number;
  /** 单个源的总耗时预算（毫秒）。多仓扇出时子仓可能每个都要等超时，必须有上限 */
  timeBudgetMs: number;
  warn: (message: string) => void;
}

export const DEFAULT_RESOLVE_OPTIONS: ResolveOptions = {
  maxDepth: 3,
  maxNodes: 200,
  maxChildrenPerRepo: 60,
  timeBudgetMs: 120000,
  warn: () => {},
};

const SINGLE_KEYS = ['sites', 'lives', 'parses', 'spider', 'flags', 'ijk', 'ads', 'wallpaper', 'logo'];

export function isMultiConfig(data: unknown): data is MultiConfig {
  if (!data || typeof data !== 'object') return false;
  const urls = (data as MultiConfig).urls;
  return Array.isArray(urls) && urls.length > 0;
}

export function looksLikeConfig(data: unknown): data is SingleConfig | MultiConfig {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
  const obj = data as Record<string, unknown>;
  if (isMultiConfig(obj)) return true;
  return SINGLE_KEYS.some((key) => key in obj);
}

/** 子仓地址可能是相对的，按父仓地址解析 */
export function resolveChildRef(child: string, parent: string): string {
  const raw = stripProxyPrefix(String(child ?? '').trim());
  if (!raw) return '';
  if (isHttpUrl(raw)) return raw;
  if (isHttpUrl(parent)) {
    try {
      return new URL(raw, parent).toString();
    } catch {
      return raw;
    }
  }
  return resolvePath(dirname(parent), raw);
}

interface Node {
  ref: string;
  namePath: string[];
  depth: number;
}

export interface ResolveResult {
  repos: ResolvedRepo[];
  nodesVisited: number;
  errors: { ref: string; error: string }[];
}

/**
 * 把一个配置源展开成若干「单仓」。
 * 多仓（顶层 urls）会递归展开，深度与节点数都有上限，并做循环引用检测。
 */
export async function resolveSource(
  source: { id: string; name: string },
  ref: string,
  load: Loader,
  options: Partial<ResolveOptions> = {},
): Promise<ResolveResult> {
  const opts: ResolveOptions = { ...DEFAULT_RESOLVE_OPTIONS, ...options };
  const repos: ResolvedRepo[] = [];
  const errors: { ref: string; error: string }[] = [];
  const visited = new Set<string>();
  let nodesVisited = 0;
  const startedAt = Date.now();

  const queue: Node[] = [{ ref, namePath: [], depth: 0 }];

  while (queue.length > 0) {
    if (nodesVisited >= opts.maxNodes) {
      opts.warn(`「${source.name}」展开节点数达到上限 ${opts.maxNodes}，其余子仓已跳过`);
      break;
    }

    if (opts.timeBudgetMs > 0 && Date.now() - startedAt > opts.timeBudgetMs) {
      opts.warn(
        `「${source.name}」展开耗时超过 ${Math.round(opts.timeBudgetMs / 1000)}s，剩余 ${queue.length} 个子仓已跳过（可用 sourceBudgetMs 调大）`,
      );
      break;
    }

    const node = queue.shift()!;
    const normalized = stripProxyPrefix(node.ref);
    if (visited.has(normalized)) {
      opts.warn(`「${source.name}」检测到循环引用，已跳过：${node.ref}`);
      continue;
    }
    visited.add(normalized);
    nodesVisited += 1;

    let data: unknown;
    try {
      const outcome = await load(node.ref);
      data = parseJsonLenient(outcome.text);
    } catch (err) {
      errors.push({ ref: node.ref, error: String((err as Error)?.message ?? err) });
      continue;
    }

    if (!looksLikeConfig(data)) {
      errors.push({
        ref: node.ref,
        error: '不是 TVBox/影视仓 配置（既没有 sites 也没有 urls）',
      });
      continue;
    }

    if (isMultiConfig(data)) {
      if (node.depth >= opts.maxDepth) {
        opts.warn(`「${source.name}」多仓递归超过 ${opts.maxDepth} 层，已停止展开：${node.ref}`);
        continue;
      }
      const children = data.urls!
        .filter((entry) => entry && typeof entry === 'object' && entry.url)
        .slice(0, opts.maxChildrenPerRepo);

      if (data.urls!.length > children.length) {
        opts.warn(
          `「${source.name}」的子仓数量 ${data.urls!.length} 超过单仓上限 ${opts.maxChildrenPerRepo}，只取前 ${children.length} 个`,
        );
      }

      if (Array.isArray((data as SingleConfig).sites) && (data as SingleConfig).sites!.length > 0) {
        opts.warn(`「${source.name}」同时含 sites 和 urls，按多仓处理（忽略自身 sites）`);
      }

      for (const child of children) {
        const childRef = resolveChildRef(String(child.url), node.ref);
        if (!childRef) continue;
        const childName = String(child.name ?? '').trim() || `子仓${queue.length + 1}`;
        queue.push({
          ref: childRef,
          namePath: [...node.namePath, childName],
          depth: node.depth + 1,
        });
      }
      continue;
    }

    const config = data as SingleConfig;
    const displayName =
      node.namePath.length > 0 ? `${source.name} / ${node.namePath.join(' / ')}` : source.name;
    repos.push({
      sourceId: source.id,
      name: displayName,
      origin: node.ref,
      config,
      siteCount: Array.isArray(config.sites) ? config.sites.length : 0,
      depth: node.depth,
    });
  }

  return { repos, nodesVisited, errors };
}
