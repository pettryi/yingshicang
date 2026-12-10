import type { SiteConfig } from './types.js';

/**
 * 成人站识别：只按「站点名 / key / 接口主机」判定，不看 ext 内容。
 * 关键词表偏向高精度——宁可漏判几个，也不要把普通影视站误洗出去，
 * 因为误判会直接让用户在正常订阅里丢站。
 */
export const DEFAULT_ADULT_KEYWORDS: string[] = [
  // 内容类型
  '成人',
  '情色',
  '色情',
  '無碼',
  '无码',
  '有码',
  '里番',
  '裡番',
  '伦理片',
  '三級片',
  '三级片',
  '福利视频',
  '福利片',
  '午夜剧场',
  '激情',
  // 厂牌 / 平台
  '麻豆',
  '天美传媒',
  '精东',
  '果冻传媒',
  '皇家华人',
  '蜜桃传媒',
  'swag',
  'onlyfans',
  'pornhub',
  'xvideos',
  'xhamster',
  'javdb',
  'javbus',
  'missav',
  // 英文标记
  'porn',
  'xxx',
  'hentai',
  'jav',
  'r18',
  '18禁',
  '18+',
  'adult',
  'hanime',
  'sex',
  'bokep',
  'desi',
  '18av',
  'av6k',
  '91porn',
  // 站点名常见的标记符（很多成人站只在名字前挂个 🔞/㊙ 当分类）
  '🔞',
  '㊙',
  // 中文补充
  '自拍',
  '偷拍',
];

/**
 * 良性词先剥离，再做子串匹配。
 * 生态里的站名经常是 `SupJav`、`JAVSB`、`18XXX` 这类首尾粘连写法，
 * 纯词边界会把它们全漏掉；改成「剥掉 javascript 之类的良性词后按子串命中」。
 */
const BENIGN_WORDS = ['javascript', 'javafx', 'java'];

function matchAscii(text: string, keyword: string): boolean {
  let cleaned = text;
  for (const word of BENIGN_WORDS) cleaned = cleaned.split(word).join(' ');
  const lower = keyword.toLowerCase();
  // 4 字符以上 + jav/xxx：子串匹配（JAVSB / SupJav / porn87 / 18XXX 都能命中）
  if (lower.length >= 4 || lower === 'jav' || lower === 'xxx') return cleaned.includes(lower);
  const escaped = lower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, 'i').test(cleaned);
}

function hostOf(api: string): string {
  if (!/^https?:\/\//i.test(api)) return '';
  try {
    return new URL(api).hostname.toLowerCase();
  } catch {
    return '';
  }
}

export interface AdultVerdict {
  adult: boolean;
  keyword?: string;
  /** 命中来源：name / key / host */
  field?: 'name' | 'key' | 'host';
}

export function classifyAdult(
  site: SiteConfig,
  keywords: string[] = DEFAULT_ADULT_KEYWORDS,
): AdultVerdict {
  const fields: { field: 'name' | 'key' | 'host'; text: string }[] = [
    { field: 'name', text: String(site.name ?? '') },
    { field: 'key', text: String(site.key ?? '') },
    { field: 'host', text: hostOf(String(site.api ?? '')) },
  ];

  for (const { field, text } of fields) {
    if (!text) continue;
    const lower = text.toLowerCase();
    for (const keyword of keywords) {
      const hit = /^[\x20-\x7e]+$/.test(keyword)
        ? matchAscii(lower, keyword)
        : lower.includes(keyword.toLowerCase());
      if (hit) return { adult: true, keyword, field };
    }
  }

  return { adult: false };
}

/** 拆成普通站与成人站两组，保持原有顺序 */
export function splitAdult<T extends { site: SiteConfig }>(
  entries: T[],
  keywords: string[] = DEFAULT_ADULT_KEYWORDS,
): { normal: T[]; adult: T[]; hits: Map<string, AdultVerdict> } {
  const normal: T[] = [];
  const adult: T[] = [];
  const hits = new Map<string, AdultVerdict>();

  for (const entry of entries) {
    const verdict = classifyAdult(entry.site, keywords);
    if (verdict.adult) {
      adult.push(entry);
      hits.set(String(entry.site.key ?? entry.site.name ?? ''), verdict);
    } else {
      normal.push(entry);
    }
  }

  return { normal, adult, hits };
}
