/** TVBox / 影视仓 配置类型 */

export interface SiteConfig {
  key?: string;
  name?: string;
  type?: number;
  api?: string;
  searchable?: number;
  quickSearch?: number;
  filterable?: number;
  ext?: unknown;
  jar?: string;
  playerType?: string | number;
  categories?: unknown;
  changeable?: number;
  timeOut?: number;
  style?: unknown;
  [k: string]: unknown;
}

export interface LiveConfig {
  name?: string;
  type?: number;
  url?: string;
  epg?: string;
  logo?: string;
  ua?: string;
  playerType?: string | number;
  [k: string]: unknown;
}

export interface ParseConfig {
  name?: string;
  type?: number | string;
  url?: string;
  ext?: unknown;
  [k: string]: unknown;
}

export interface IjkConfig {
  group?: string;
  type?: string;
  url?: string;
  [k: string]: unknown;
}

/** 单仓配置：含 sites 的完整配置 */
export interface SingleConfig {
  sites?: SiteConfig[];
  lives?: LiveConfig[];
  parses?: ParseConfig[];
  flags?: unknown[];
  ijk?: IjkConfig[];
  ads?: unknown[];
  rules?: unknown[];
  hosts?: unknown[];
  doh?: unknown[];
  exts?: unknown[];
  spider?: string;
  logo?: string;
  wallpaper?: string;
  warningText?: string;
  [k: string]: unknown;
}

/** 多仓订阅：顶层 urls 数组 */
export interface MultiUrlEntry {
  name?: string;
  url?: string;
  [k: string]: unknown;
}

export interface MultiConfig {
  urls?: MultiUrlEntry[];
  spider?: string;
  logo?: string;
  [k: string]: unknown;
}

/** 一个已解析、已展开到单仓级别的仓库 */
export interface ResolvedRepo {
  /** 所属配置源 id */
  sourceId: string;
  /** 仓名（可能带父仓路径，如 "聚合仓/子仓一"） */
  name: string;
  /** 该单仓配置的最终地址，用于解析相对 spider/jar */
  origin: string;
  config: SingleConfig;
  siteCount: number;
  depth: number;
}

export interface SourceStatus {
  id: string;
  name: string;
  ok: boolean;
  cached: boolean;
  usedUrl: string | null;
  triedUrls: number;
  error: string | null;
  repos: number;
  sites: number;
  spider: string | null;
  elapsedMs: number;
}
