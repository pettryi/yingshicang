import type { SiteConfig } from './types.js';
import { isMissing, normalizeApi, normalizeExt, shortHash, stableStringify } from './utils.js';

export interface SiteEntry {
  site: SiteConfig;
  /** 展示用仓名（多仓会带父仓路径） */
  repoName: string;
  /** 所属配置源 id */
  sourceId: string;
  /** 全局顺序，用于稳定排序与生成 key */
  order: number;
  origin: string;
}

export interface DuplicateGroup {
  fingerprint: string;
  kind: 'key+api' | 'api+ext';
  /** 保留下来的站点名 */
  site: string;
  kept: string;
  dropped: string[];
  repos: string[];
}

export interface FieldConflict {
  site: string;
  field: string;
  kept: unknown;
  dropped: unknown;
  keptFrom: string;
  droppedFrom: string;
}

export interface DedupeResult {
  sites: SiteEntry[];
  groups: DuplicateGroup[];
  conflicts: FieldConflict[];
  originalCount: number;
  mergedAway: number;
}

/**
 * 主指纹：key + api。
 * 生态里同一站点被多个源转抄，key 和 api 基本都会一起保留，这是最贴近事实的身份。
 */
export function fingerprintKeyApi(site: SiteConfig): string {
  const key = String(site.key ?? '').trim();
  const api = normalizeApi(site.api ?? '');
  if (!key && !api) return '';
  return `k:${key}|a:${api}`;
}

/**
 * 次指纹：api + ext。
 * 抓同一站点但 key 被上游改过的源时，靠它兜住。
 */
export function fingerprintApiExt(site: SiteConfig): string {
  const api = normalizeApi(site.api ?? '');
  if (!api) return '';
  return `a:${api}|e:${normalizeExt(site.ext)}`;
}

export function siteFingerprint(site: SiteConfig): string {
  return fingerprintKeyApi(site) || fingerprintApiExt(site);
}

function groupBy(entries: SiteEntry[], fpOf: (site: SiteConfig) => string): SiteEntry[][] {
  const map = new Map<string, SiteEntry[]>();
  const clusters: SiteEntry[][] = [];

  for (const entry of entries) {
    const fp = fpOf(entry.site);
    if (!fp) {
      clusters.push([entry]);
      continue;
    }
    const hit = map.get(fp);
    if (hit) {
      hit.push(entry);
      continue;
    }
    const cluster = [entry];
    map.set(fp, cluster);
    clusters.push(cluster);
  }

  return clusters;
}

function mergeClusters(clusters: SiteEntry[][], fpOf: (site: SiteConfig) => string): SiteEntry[][] {
  const map = new Map<string, SiteEntry[]>();
  const out: SiteEntry[][] = [];

  for (const cluster of clusters) {
    const fp = fpOf(cluster[0]!.site);
    if (!fp) {
      out.push(cluster);
      continue;
    }
    const hit = map.get(fp);
    if (hit) {
      for (const entry of cluster) if (!hit.includes(entry)) hit.push(entry);
      continue;
    }
    map.set(fp, cluster);
    out.push(cluster);
  }

  return out;
}

const CONFLICT_FIELDS = new Set([
  'name',
  'type',
  'api',
  'ext',
  'jar',
  'playerType',
  'searchable',
  'quickSearch',
  'filterable',
  'categories',
]);

const MAX_CONFLICTS_PER_GROUP = 4;

const sameValue = (field: string, a: unknown, b: unknown): boolean => {
  if (field === 'ext') return normalizeExt(a) === normalizeExt(b);
  return stableStringify(a) === stableStringify(b);
};

function mergeCluster(
  cluster: SiteEntry[],
  conflicts: FieldConflict[],
): { entry: SiteEntry; group: DuplicateGroup } {
  const base = cluster[0]!;
  const merged: Record<string, unknown> = { ...base.site };
  let recorded = 0;

  for (const other of cluster.slice(1)) {
    for (const [field, value] of Object.entries(other.site)) {
      if (isMissing(value)) continue;

      if (isMissing(merged[field])) {
        merged[field] = value;
        continue;
      }

      const same = sameValue(field, merged[field], value);
      if (same) continue;

      if (CONFLICT_FIELDS.has(field) && recorded < MAX_CONFLICTS_PER_GROUP) {
        conflicts.push({
          site: String(base.site.name ?? base.site.key ?? '未命名'),
          field,
          kept: merged[field],
          dropped: value,
          keptFrom: base.repoName,
          droppedFrom: other.repoName,
        });
        recorded += 1;
      }
    }
  }

  return {
    entry: { ...base, site: merged as SiteConfig },
    group: {
      fingerprint: siteFingerprint(base.site),
      kind: fingerprintKeyApi(base.site) ? 'key+api' : 'api+ext',
      site: String(base.site.name ?? base.site.key ?? '未命名'),
      kept: base.repoName,
      dropped: cluster.slice(1).map((e) => e.repoName),
      repos: Array.from(new Set(cluster.map((e) => e.repoName))),
    },
  };
}

export function dedupeSites(entries: SiteEntry[]): DedupeResult {
  const conflicts: FieldConflict[] = [];
  const groups: DuplicateGroup[] = [];

  let clusters = groupBy(entries, fingerprintKeyApi);
  clusters = mergeClusters(clusters, fingerprintApiExt);

  const sites: SiteEntry[] = [];

  for (const cluster of clusters) {
    if (cluster.length === 1) {
      sites.push(cluster[0]!);
      continue;
    }
    const { entry, group } = mergeCluster(cluster, conflicts);
    sites.push(entry);
    groups.push(group);
  }

  sites.sort((a, b) => a.order - b.order);

  return {
    sites,
    groups,
    conflicts,
    originalCount: entries.length,
    mergedAway: entries.length - sites.length,
  };
}

export interface KeyRenameRecord {
  from: string;
  to: string;
  name: string;
  sourceId: string;
}

export interface UniqueKeyResult {
  sites: SiteEntry[];
  renamed: KeyRenameRecord[];
  generated: number;
  dropped: number;
}

/**
 * key 必须是全局唯一的：影视仓/TVBox 用 key 做资源标识，重复 key 会互相覆盖。
 * 缺 key 的站点按 name+api 稳定生成一个，保证多次构建结果一致。
 */
export function ensureUniqueKeys(
  sites: SiteEntry[],
  mode: 'rename' | 'drop' | 'keep' = 'rename',
): UniqueKeyResult {
  const used = new Set<string>();
  const renamed: KeyRenameRecord[] = [];
  const out: SiteEntry[] = [];
  let generated = 0;
  let dropped = 0;

  for (const entry of sites) {
    const site = { ...entry.site };
    let key = String(site.key ?? '').trim();

    if (!key) {
      key = `k${shortHash(`${site.name ?? ''}|${site.api ?? ''}|${entry.order}`, 6)}`;
      generated += 1;
    }

    if (used.has(key)) {
      if (mode === 'drop') {
        dropped += 1;
        continue;
      }
      if (mode === 'keep') {
        site.key = key;
        out.push({ ...entry, site });
        continue;
      }
      let suffix = 2;
      let candidate = `${key}_${suffix}`;
      while (used.has(candidate)) {
        suffix += 1;
        candidate = `${key}_${suffix}`;
      }
      renamed.push({ from: key, to: candidate, name: String(site.name ?? ''), sourceId: entry.sourceId });
      key = candidate;
    }

    used.add(key);
    site.key = key;
    out.push({ ...entry, site });
  }

  return { sites: out, renamed, generated, dropped };
}
