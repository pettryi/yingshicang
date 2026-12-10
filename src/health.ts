import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export interface HealthRecord {
  okStreak: number;
  failStreak: number;
  lastOk?: string;
  lastFail?: string;
  lastVia?: 'network' | 'cache' | 'file';
  lastError?: string;
  /** 历史上是否曾经成功过 */
  everOk?: boolean;
}

interface LedgerFile {
  version: 1;
  updatedAt: string;
  sources: Record<string, HealthRecord>;
}

/**
 * 源健康账本。
 * 单次抓取失败不代表源死了，用连续失败次数判断，避免某天网络抖动就把源删掉。
 */
export class HealthLedger {
  private file: string;
  private data: LedgerFile;

  private constructor(file: string, data: LedgerFile) {
    this.file = file;
    this.data = data;
  }

  static load(file: string): HealthLedger {
    if (existsSync(file)) {
      try {
        const parsed = JSON.parse(readFileSync(file, 'utf-8')) as LedgerFile;
        if (parsed && typeof parsed === 'object' && parsed.sources) {
          return new HealthLedger(file, parsed);
        }
      } catch {
        /* 损坏就从空账本开始 */
      }
    }
    return new HealthLedger(file, { version: 1, updatedAt: new Date().toISOString(), sources: {} });
  }

  get(id: string): HealthRecord {
    return this.data.sources[id] ?? { okStreak: 0, failStreak: 0 };
  }

  record(id: string, ok: boolean, info: { via?: HealthRecord['lastVia']; error?: string } = {}): HealthRecord {
    const now = new Date().toISOString();
    const record = { ...this.get(id) };

    if (ok) {
      record.okStreak += 1;
      record.failStreak = 0;
      record.lastOk = now;
      record.everOk = true;
      delete record.lastError;
    } else {
      record.failStreak += 1;
      record.okStreak = 0;
      record.lastFail = now;
      if (info.error) record.lastError = info.error;
    }
    if (info.via) record.lastVia = info.via;

    this.data.sources[id] = record;
    return record;
  }

  /** 连续失败达到阈值、且从未成功过的源，建议从清单里移除 */
  prunable(threshold = 3): { id: string; failStreak: number; lastError?: string }[] {
    return Object.entries(this.data.sources)
      .filter(([, r]) => r.failStreak >= threshold && !r.everOk)
      .map(([id, r]) => ({ id, failStreak: r.failStreak, lastError: r.lastError }));
  }

  save(): void {
    this.data.updatedAt = new Date().toISOString();
    mkdirSync(dirname(this.file), { recursive: true });
    writeFileSync(this.file, JSON.stringify(this.data, null, 2), 'utf-8');
  }

  snapshot(): LedgerFile {
    return this.data;
  }
}
