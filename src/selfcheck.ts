import type { SingleConfig, SiteConfig } from './types.js';
import { typeOf } from './normalize.js';
import { jarDeadFor, type JarHealth } from './spider.js';

export interface SelfCheck {
  name: string;
  siteCount: number;
  type0: number;
  type1: number;
  type3: number;
  type3SharedSpider: number;
  spiderRatio: number;
  hasGlobalSpider: boolean;
  jarCount: number;
  jarDeadSites: number;
  verdict: 'good' | 'usable' | 'weak';
  score: number;
  reasons: string[];
}

/**
 * 「自洽单仓」评估。
 *
 * 依据 tvbox-hub 的实测结论：把几百个 jar 混装进一个大配置，能导入但能播的很少。
 * 原因有三：per-site jar 不是所有客户端都支持、大量 jar 已失效、不同作者站点质量差异极大。
 * 真正好用的形态是「一个配置 + 一个 jar，站点与 jar 严格配套」。
 *
 * 判定 good 的三条（与社区事实标准一致）：
 *   1. 有全局 spider
 *   2. ≥90% 的 type:3 站点不带自己的 jar（全靠全局 spider）
 *   3. jar 实测可达
 */
export function selfCheck(
  name: string,
  config: SingleConfig,
  health?: Map<string, JarHealth>,
): SelfCheck {
  const sites = (config.sites ?? []) as SiteConfig[];
  const spider = typeof config.spider === 'string' ? config.spider : '';
  const hasGlobalSpider = spider.trim().length > 0;

  let type0 = 0;
  let type1 = 0;
  let type3 = 0;
  let type3SharedSpider = 0;
  let jarDeadSites = 0;
  const jars = new Set<string>();

  for (const site of sites) {
    const type = typeOf(site);
    if (type === 0) type0 += 1;
    else if (type === 1) type1 += 1;
    else if (type === 3) type3 += 1;

    if (type === 3) {
      const own = typeof site.jar === 'string' ? site.jar.trim() : '';
      if (own) jars.add(own.split(';')[0]!.trim());
      else type3SharedSpider += 1;
      if (own && !hasGlobalSpider) jars.add(own.split(';')[0]!.trim());
    }

    if (health && health.size > 0 && jarDeadFor(site, spider, health)) jarDeadSites += 1;
  }

  const spiderRatio = type3 === 0 ? 1 : type3SharedSpider / type3;
  const jarDead = Array.from(jars).filter((url) => health?.get(url) && !health.get(url)!.ok).length;

  const reasons: string[] = [];
  if (!hasGlobalSpider) reasons.push('没有全局 spider，type:3 站点无法加载爬虫');
  if (type3 > 0 && spiderRatio < 0.9) {
    reasons.push(
      `只有 ${(spiderRatio * 100).toFixed(0)}% 的 type:3 站点依赖全局 spider，其余各自带 jar，客户端可能忽略`,
    );
  }
  if (jarDead > 0) reasons.push(`${jarDead} 个 jar 实测不可达`);
  if (jarDeadSites > 0) reasons.push(`${jarDeadSites} 个站点依赖的 jar 打不开`);

  let verdict: SelfCheck['verdict'] = 'weak';
  if (hasGlobalSpider && spiderRatio >= 0.9 && jarDead === 0) verdict = 'good';
  else if (hasGlobalSpider && spiderRatio >= 0.6) verdict = 'usable';

  const score = Math.round(
    Math.min(100, sites.length > 0 ? 40 + Math.min(30, sites.length / 4) : 0) +
      (hasGlobalSpider ? 20 : 0) +
      spiderRatio * 10 -
      jarDead * 3,
  );

  return {
    name,
    siteCount: sites.length,
    type0,
    type1,
    type3,
    type3SharedSpider,
    spiderRatio,
    hasGlobalSpider,
    jarCount: jars.size,
    jarDeadSites,
    verdict,
    score,
    reasons,
  };
}

export const VERDICT_LABEL: Record<SelfCheck['verdict'], string> = {
  good: '自洽',
  usable: '可用',
  weak: '偏弱',
};
