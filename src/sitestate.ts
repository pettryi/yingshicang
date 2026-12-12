import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { LivenessState } from './probe.js';

export type SiteTier = 'main' | 'watch' | 'out';

export interface SiteStateRecord {
  state: LivenessState;
  tier: SiteTier;
  /** 连续「不达标」天数（跨运行累计，同一天只算一次） */
  badDays: number;
  firstSeenAt: string;
  /** 最后一次计入统计的 UTC 日期，用于避免同一天多次运行重复计天 */
  lastSeenDay: string;
  lastSeenAt: string;
  lastAliveAt?: string;
  lastReason?: string;
  everAlive?: boolean;
  /** 从 watch/out 回捞到 main 的时间 */
  recoveredAt?: string;
}

interface LedgerFile {
  version: 2;
  updatedAt: string;
  /** key 是 URL 的 SHA 指纹，绝不落源地址 */
  sites: Record<string, SiteStateRecord>;
}

export interface DecayOptions {
  /** 连续不达标多少天退主订阅（留全量） */
  watchDays: number;
  /** 连续不达标多少天从全量也剔除 */
  outDays: number;
  /** 账本里多久没出现的记录直接清掉 */
  pruneDays: number;
}

export const DEFAULT_DECAY: DecayOptions = { watchDays: 3, outDays: 7, pruneDays: 30 };

/**
 * 站点状态账本：跨运行记住「谁一直不行」。
 *
 * 设计约束：账本会被提交进仓库，所以**只存 URL 的 SHA 指纹**，
 * 不存站点名、不存地址——即使仓库公开，也反推不出具体源。
 */
export class SiteLedger {
  private file: string;
  private data: LedgerFile;
  private decay: DecayOptions;
  private changed = 0;

  private constructor(file: string, data: LedgerFile, decay: DecayOptions) {
    this.file = file;
    this.data = data;
    this.decay = decay;
  }

  static load(file: string, decay: Partial<DecayOptions> = {}): SiteLedger {
    const opts: DecayOptions = { ...DEFAULT_DECAY, ...decay };
    if (existsSync(file)) {
      try {
        const parsed = JSON.parse(readFileSync(file, 'utf-8')) as {
          version?: number;
          updatedAt?: string;
          sites?: Record<string, SiteStateRecord>;
        };
        if (parsed && typeof parsed === 'object' && parsed.sites) {
          // v1 → v2：早期把 uncertain（403/验证码/超时）也算不达标，三天就把整片站点退成 watch。
          // 判定口径修正后这些 watch 是误伤，一次性回捞到 main；out 是连续 7 天判死，保留。
          if (parsed.version !== 2) {
            for (const record of Object.values(parsed.sites)) {
              if (record.tier === 'watch') {
                record.tier = 'main';
                record.badDays = 0;
              }
            }
          }
          return new SiteLedger(file, { version: 2, updatedAt: parsed.updatedAt ?? '', sites: parsed.sites }, opts);
        }
      } catch {
        /* 损坏就从空账本开始，别让一次坏文件挡住整个构建 */
      }
    }
    return new SiteLedger(file, { version: 2, updatedAt: new Date().toISOString(), sites: {} }, opts);
  }

  get(fingerprint: string): SiteStateRecord | undefined {
    return this.data.sites[fingerprint];
  }

  tierOf(fingerprint: string): SiteTier {
    return this.data.sites[fingerprint]?.tier ?? 'main';
  }

  /** 记录一次探测结果；同一天多次运行只更新结果，不重复累加天数 */
  apply(fingerprint: string, state: LivenessState, reason?: string, now = new Date()): SiteStateRecord {
    const nowIso = now.toISOString();
    const day = nowIso.slice(0, 10);
    const prev = this.data.sites[fingerprint];

    const record: SiteStateRecord = prev
      ? { ...prev }
      : { state, tier: 'main', badDays: 0, firstSeenAt: nowIso, lastSeenDay: '', lastSeenAt: nowIso };

    const sameDay = record.lastSeenDay === day;
    const recovered = () => {
      if (prev && prev.tier !== 'main') {
        record.recoveredAt = nowIso;
      }
      record.tier = 'main';
      record.badDays = 0;
    };

    if (state === 'alive') {
      recovered();
      record.lastAliveAt = nowIso;
      record.everAlive = true;
      delete record.lastReason;
    } else if (state === 'dead') {
      if (!sameDay) record.badDays += 1;
      if (record.badDays >= this.decay.outDays) record.tier = 'out';
      else if (record.badDays >= this.decay.watchDays) record.tier = 'watch';
      else record.tier = 'main';
      if (reason) record.lastReason = reason;
    } else {
      // uncertain：403/验证码/超时，探测拿不到结论。按「不误杀」原则既不累加天数，也不动层级，
      // 否则一次网络抖动或反爬就会把整片站点误判成衰减，主订阅里整条线路消失。
      if (reason) record.lastReason = reason;
    }

    record.state = state;
    record.lastSeenDay = day;
    record.lastSeenAt = nowIso;
    this.data.sites[fingerprint] = record;
    this.changed += 1;
    return record;
  }

  /** 清理长期没出现的记录，避免账本无限膨胀 */
  prune(now = new Date()): number {
    const limit = now.getTime() - this.decay.pruneDays * 86400_000;
    let removed = 0;
    for (const [fp, record] of Object.entries(this.data.sites)) {
      if (new Date(record.lastSeenAt).getTime() < limit) {
        delete this.data.sites[fp];
        removed += 1;
      }
    }
    return removed;
  }

  stats(): { tracked: number; watch: number; out: number; recovered: number; dead: number } {
    const records = Object.values(this.data.sites);
    return {
      tracked: records.length,
      watch: records.filter((r) => r.tier === 'watch').length,
      out: records.filter((r) => r.tier === 'out').length,
      recovered: records.filter((r) => Boolean(r.recoveredAt)).length,
      dead: records.filter((r) => r.state === 'dead').length,
    };
  }

  save(): void {
    this.data.updatedAt = new Date().toISOString();
    mkdirSync(dirname(this.file), { recursive: true });
    writeFileSync(this.file, JSON.stringify(this.data, null, 2) + '\n', 'utf-8');
  }

  snapshot(): LedgerFile {
    return this.data;
  }

  get changes(): number {
    return this.changed;
  }
}

/**
 * 是否该从某个产物里剔除：
 *   - watch：退主订阅，全量保留
 *   - out：全量也剔
 *   - dead 且连续 2 天才剔（单次死亡不剔，避免抖动误杀）
 */
export function shouldDrop(
  state: LivenessState,
  record: SiteStateRecord | undefined,
  scope: 'main' | 'full',
): boolean {
  if (!record) {
    // 首次出现就 404/410：不立刻踢，先观察一轮
    return false;
  }
  if (record.tier === 'out') return true;
  if (scope === 'full') return false;
  if (record.tier === 'watch') return true;
  if (state === 'dead' && record.badDays >= 2) return true;
  return false;
}
