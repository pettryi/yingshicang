import { existsSync } from 'node:fs';
import { join, resolve as resolvePath } from 'node:path';
import type { AppConfig, SourceConfigEntry } from './config.js';
import { loadAppConfig, resolveBaseUrl, sortSources } from './config.js';
import { createLoader, type FetchOptions } from './fetch.js';
import { resolveSource } from './resolve.js';
import type { ResolvedRepo, SiteConfig, SourceStatus } from './types.js';
import { absolutizeSpider, cleanSite, typeOf } from './normalize.js';
import type { SiteEntry } from './dedupe.js';
import { dedupeSites, ensureUniqueKeys } from './dedupe.js';
import { buildSingleConfig, mergeSections, type MergedSections } from './merge.js';
import { assignPerSiteJar, checkJars, collectJarUrls, voteSpider, type JarHealth } from './spider.js';
import { selfCheck, type SelfCheck } from './selfcheck.js';
import { HealthLedger } from './health.js';
import type { ArtifactEntry, ReportData } from './report.js';
import { buildPanel, buildReport } from './report.js';
import { ensureDir, publicUrl, readJson, resetDir, writeJson, writeText } from './output.js';

export interface BuildOptions {
  cwd?: string;
  configPath?: string;
  baseUrl?: string;
  skipJarCheck?: boolean;
  log?: (message: string) => void;
}

export interface BuildResult {
  exitCode: number;
  data: ReportData;
  multiUrl: string;
  allUrl: string;
  reportFile: string;
}

interface PerSourceBundle {
  source: SourceConfigEntry;
  repos: ResolvedRepo[];
  entries: SiteEntry[];
  /** 仓内去重、补 key 后真正写进产物的站点 */
  written: SiteEntry[];
  sections: MergedSections;
  check: SelfCheck;
  file: string;
}

const TYPE_LABEL: Record<number, string> = {
  0: 'XML 接口',
  1: 'JSON 接口',
  3: '爬虫站点',
  4: '外链站点',
};

export async function build(options: BuildOptions = {}): Promise<BuildResult> {
  const cwd = options.cwd ?? process.cwd();
  const log = options.log ?? (() => {});
  const config: AppConfig = loadAppConfig(cwd, options.configPath);
  const baseResolved = resolveBaseUrl(options.baseUrl ?? config.baseUrl);
  const baseUrl = baseResolved.baseUrl;

  const distDir = resolvePath(cwd, config.outputDir);
  const cacheDir = resolvePath(cwd, config.cacheDir);
  const previous = readJson<{ sites?: SiteConfig[] }>(join(distDir, 'all.json'));

  const fetchOptions: Partial<FetchOptions> = {
    timeoutMs: config.options.timeoutMs,
    retries: config.options.retries,
    userAgent: config.options.userAgent,
    maxBytes: config.options.maxBytes,
    allowPrivate: config.options.allowPrivate,
    cacheDir,
    offlineFallback: config.options.offlineFallback,
    intervalMs: config.options.intervalMs,
  };
  const loader = createLoader(fetchOptions, cwd);

  const warnings: string[] = [];
  const sources = sortSources(config.sources.filter((s) => s.enabled));
  const statuses: SourceStatus[] = [];
  const bundles: PerSourceBundle[] = [];
  const allRepos: ResolvedRepo[] = [];
  const globalEntries: SiteEntry[] = [];
  const repoSpiderByName = new Map<string, string>();
  const droppedReasons = new Map<string, number>();
  let order = 0;

  for (const source of sources) {
    const startedAt = Date.now();
    let repos: ResolvedRepo[] = [];
    let usedUrl: string | null = null;
    let errorText: string | null = null;

    for (const url of source.urls) {
      try {
        const result = await resolveSource({ id: source.id, name: source.name }, url, loader, {
          maxDepth: config.options.maxDepth,
          maxNodes: config.options.maxNodes,
          maxChildrenPerRepo: config.options.maxChildrenPerRepo,
          timeBudgetMs: config.options.sourceBudgetMs,
          warn: (message) => warnings.push(message),
        });

        for (const err of result.errors) {
          warnings.push(`「${source.name}」子仓解析失败 ${err.ref}：${err.error}`);
        }

        if (result.repos.length > 0) {
          repos = result.repos;
          usedUrl = url;
          break;
        }
        errorText = result.errors[0]?.error ?? '没有解析出任何可用配置';
        log(`  ${source.name}：${url} 未能解析出配置，尝试下一个地址`);
      } catch (err) {
        errorText = String((err as Error)?.message ?? err);
        log(`  ${source.name}：${url} 抓取失败（${errorText}），尝试下一个地址`);
      }
    }

    let cached = false;
    if (usedUrl) {
      try {
        const outcome = await loader(usedUrl);
        cached = outcome.via === 'cache';
        if (outcome.error) warnings.push(`「${source.name}」使用缓存：${outcome.error}`);
      } catch {
        /* 已成功解析过，这里失败不影响结果 */
      }
    }

    if (usedUrl && !/^https?:\/\//i.test(usedUrl)) {
      warnings.push(
        `「${source.name}」是本地文件，其中的相对 spider/jar 会按本机路径绝对化，部署到线上后不可用；正式使用请改成在线地址`,
      );
    }

    const entries: SiteEntry[] = [];
    for (const repo of repos) {
      const spider = absolutizeSpider(repo.config.spider, repo.origin);
      repoSpiderByName.set(repo.name, spider);

      for (const raw of repo.config.sites ?? []) {
        const cleaned = cleanSite(raw, {
          base: repo.origin,
          sourceId: source.id,
          sourceName: source.name,
          warnings,
        });
        if (!cleaned.item) {
          const reason = cleaned.reason ?? '未知原因';
          droppedReasons.set(reason, (droppedReasons.get(reason) ?? 0) + 1);
          continue;
        }
        entries.push({
          site: cleaned.item,
          repoName: repo.name,
          sourceId: source.id,
          order: order++,
          origin: repo.origin,
        });
      }
    }

    const status: SourceStatus = {
      id: source.id,
      name: source.name,
      ok: repos.length > 0,
      cached,
      usedUrl,
      triedUrls: source.urls.length,
      error: repos.length > 0 ? null : errorText,
      repos: repos.length,
      sites: entries.length,
      spider: repos.length > 0 ? absolutizeSpider(repos[0]!.config.spider, repos[0]!.origin) || null : null,
      elapsedMs: Date.now() - startedAt,
    };
    statuses.push(status);
    allRepos.push(...repos);
    globalEntries.push(...entries);

    if (entries.length > 0) {
      const ownDedupe = dedupeSites(entries);
      const ownVote = voteSpider(repos);
      const ownKeys = ensureUniqueKeys(ownDedupe.sites, config.options.keyConflict);
      const sections = mergeSections(repos, warnings);
      const singleConfig = buildSingleConfig(
        ownKeys.sites.map((e) => e.site),
        sections,
        { warningText: sourceWarningText(source.name) },
      );
      const file = join(distDir, 'site', `${source.id}.json`);
      const check = selfCheck(source.name, singleConfig);
      bundles.push({ source, repos, entries, written: ownKeys.sites, sections, check, file });

      log(
        `  ${source.name}：${repos.length} 个仓 / ${entries.length} 个站点` +
          (ownDedupe.mergedAway > 0 ? `（仓内去重 ${ownDedupe.mergedAway}）` : '') +
          (cached ? '（缓存）' : ''),
      );
    } else {
      log(`  ${source.name}：抓取失败${errorText ? `（${errorText}）` : ''}`);
    }
  }

  if (droppedReasons.size > 0) {
    const detail = Array.from(droppedReasons.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([reason, count]) => `${reason}（${count} 个）`)
      .join('；');
    warnings.push(`清洗阶段丢弃了 ${Array.from(droppedReasons.values()).reduce((a, b) => a + b, 0)} 个站点：${detail}`);
  }

  // —— 全局合并 ——
  const globalDedupe = dedupeSites(globalEntries);
  const spiderDecision = voteSpider(allRepos);
  const jarAssign = assignPerSiteJar(globalDedupe.sites, repoSpiderByName, spiderDecision.winner);
  for (const note of jarAssign.notes) warnings.push(note);
  const uniqueKeys = ensureUniqueKeys(jarAssign.sites, config.options.keyConflict);
  const globalSections = mergeSections(allRepos, []);

  const finalSites = uniqueKeys.sites;

  // —— jar 可达性 ——
  let jarHealth: Map<string, JarHealth> | undefined;
  const jarUrls = collectJarUrls(
    finalSites.map((e) => e.site),
    globalSections.spider,
  );
  const httpJars = jarUrls.filter((url) => /^https?:\/\//i.test(url));
  if (config.options.jarCheck && !options.skipJarCheck && httpJars.length > 0) {
    const limited = httpJars.slice(0, config.options.jarCheckLimit);
    log(`  检查 ${limited.length} 个 jar 可达性...`);
    jarHealth = await checkJars(limited, { concurrency: 8 });
    const dead = Array.from(jarHealth.values()).filter((j) => !j.ok);
    if (dead.length > 0) {
      warnings.push(`${dead.length} 个 jar 不可达（站点未删除，仅提示）：${dead.slice(0, 3).map((j) => j.url).join('、')}`);
    }
  }

  // 自洽性要在「补 per-site jar 之前」评估，否则指标会被自己的补写行为掩盖
  const allCheck = selfCheck(
    '全部合集',
    buildSingleConfig(globalDedupe.sites.map((e) => e.site), globalSections),
    jarHealth,
  );
  const checks: SelfCheck[] = bundles.map((b) => b.check);
  checks.push(allCheck);

  // —— 产物 ——
  resetDir(distDir);
  ensureDir(join(distDir, 'site'));

  const allFile = join(distDir, 'all.json');
  writeJson(
    allFile,
    buildSingleConfig(finalSites.map((e) => e.site), globalSections, {
      warningText:
        '本配置由多个公开源自动聚合，仅供学习交流；播放异常优先改用多仓里的单个源（自洽单仓更稳）',
    }),
  );

  for (const bundle of bundles) {
    writeJson(bundle.file, buildSingleConfig(bundle.written.map((e) => e.site), bundle.sections, {
      warningText: sourceWarningText(bundle.source.name),
    }));
  }

  const groupArtifacts: ArtifactEntry[] = [];

  if (config.options.groupBy === 'source') {
    for (const bundle of bundles) {
      groupArtifacts.push({
        name: bundle.source.name,
        file: bundle.file,
        url: publicUrl(baseUrl, `site/${bundle.source.id}.json`),
        sites: bundle.written.length,
        verdict: bundle.check.verdict,
      });
    }
  } else if (config.options.groupBy === 'type') {
    const byType = new Map<number, SiteEntry[]>();
    for (const entry of finalSites) {
      const type = typeOf(entry.site);
      const list = byType.get(type) ?? [];
      list.push(entry);
      byType.set(type, list);
    }
    for (const [type, list] of Array.from(byType.entries()).sort((a, b) => a[0] - b[0])) {
      const file = join(distDir, 'merged', `type-${type}.json`);
      writeJson(file, buildSingleConfig(list.map((e) => e.site), globalSections, {
        warningText: sourceWarningText(`${TYPE_LABEL[type] ?? `type ${type}`}`),
      }));
      groupArtifacts.push({
        name: TYPE_LABEL[type] ?? `type ${type}`,
        file,
        url: publicUrl(baseUrl, `merged/type-${type}.json`),
        sites: list.length,
      });
    }
  }

  const liveConfig = buildSingleConfig([], {
    ...globalSections,
    lives: globalSections.lives,
  } as MergedSections, { warningText: sourceWarningText('直播') });
  const liveFile = join(distDir, 'live.json');
  const liveArtifact: ArtifactEntry | undefined =
    globalSections.lives.length > 0
      ? {
          name: '直播',
          file: liveFile,
          url: publicUrl(baseUrl, 'live.json'),
          sites: globalSections.lives.length,
        }
      : undefined;
  if (liveArtifact) writeJson(liveFile, liveConfig);

  const multiUrls: { name: string; url: string }[] = [];
  const allArtifact: ArtifactEntry = {
    name: '全部合集',
    file: allFile,
    url: publicUrl(baseUrl, 'all.json'),
    sites: finalSites.length,
    verdict: allCheck.verdict,
  };

  if (config.options.includeMerged) {
    multiUrls.push({ name: '全部合集', url: allArtifact.url });
  }
  for (const artifact of groupArtifacts) multiUrls.push({ name: artifact.name, url: artifact.url });
  if (liveArtifact) multiUrls.push({ name: liveArtifact.name, url: liveArtifact.url });

  if (multiUrls.length === 0) {
    multiUrls.push({ name: '全部合集', url: allArtifact.url });
  }

  const multiFile = join(distDir, 'multi.json');
  writeJson(multiFile, { urls: multiUrls });
  writeText(join(distDir, '.nojekyll'), '');

  // —— 状态 / 报告 ——
  const okCount = statuses.filter((s) => s.ok).length;
  const statusFile = join(distDir, 'status.json');
  writeJson(statusFile, {
    generatedAt: new Date().toISOString(),
    baseUrl,
    baseUrlSource: baseResolved.source,
    totals: {
      sources: statuses.length,
      okSources: okCount,
      sites: finalSites.length,
      rawSites: globalEntries.length,
    },
    sources: statuses,
    artifacts: { multi: publicUrl(baseUrl, 'multi.json'), all: allArtifact.url },
  });

  writeJson(join(distDir, 'shield.json'), {
    schemaVersion: 1,
    label: '订阅源',
    message: `${okCount}/${statuses.length} 可用`,
    color: okCount === 0 ? 'red' : okCount < statuses.length ? 'orange' : 'green',
  });

  // —— 健康账本 ——
  const ledger = HealthLedger.load(join(cacheDir, 'health.json'));
  for (const status of statuses) {
    ledger.record(status.id, status.ok, {
      via: status.cached ? 'cache' : 'network',
      error: status.error ?? undefined,
    });
  }
  ledger.save();

  // —— 差异 ——
  const prevKeys = new Set((previous?.sites ?? []).map((s) => String(s.key ?? '')).filter(Boolean));
  const nextKeys = new Map(finalSites.map((e) => [String(e.site.key ?? ''), String(e.site.name ?? '')]));
  const diff = previous
    ? {
        added: Array.from(nextKeys.entries())
          .filter(([key]) => key && !prevKeys.has(key))
          .map(([, name]) => name),
        removed: Array.from(prevKeys)
          .filter((key) => key && !nextKeys.has(key))
          .map((key) => key),
      }
    : undefined;

  const data: ReportData = {
    generatedAt: new Date().toISOString(),
    baseUrl,
    baseUrlSource: baseResolved.source,
    sources: statuses,
    checks,
    totals: {
      sources: statuses.length,
      okSources: okCount,
      cachedSources: statuses.filter((s) => s.cached).length,
      repos: allRepos.length,
      rawSites: globalEntries.length,
      sites: finalSites.length,
      mergedAway: globalDedupe.mergedAway,
      lives: globalSections.lives.length,
      parses: globalSections.parses.length,
      jars: jarUrls.length,
      jarDead: jarHealth ? Array.from(jarHealth.values()).filter((j) => !j.ok).length : 0,
    },
    groups: globalDedupe.groups,
    conflicts: globalDedupe.conflicts,
    renamed: uniqueKeys.renamed,
    warnings,
    prunable: ledger.prunable(3),
    diff,
    artifacts: {
      multi: { name: '多仓订阅', file: multiFile, url: publicUrl(baseUrl, 'multi.json'), sites: finalSites.length },
      all: allArtifact,
      live: liveArtifact,
      perSource: groupArtifacts,
    },
  };

  if (baseUrl === '') {
    data.warnings.unshift(
      '未配置 baseUrl / GITHUB_PAGES_URL：多仓子仓地址输出为相对地址，部分客户端无法解析，建议在 sources.yaml 里显式指定 baseUrl',
    );
  }

  const reportFile = join(distDir, 'report.md');
  writeText(reportFile, buildReport(data));
  writeText(join(distDir, 'index.html'), buildPanel(data));

  let exitCode = 0;
  if (okCount === 0) exitCode = 1;
  else if (config.options.failOnError && statuses.some((s) => !s.ok)) exitCode = 1;

  return {
    exitCode,
    data,
    multiUrl: publicUrl(baseUrl, 'multi.json'),
    allUrl: allArtifact.url,
    reportFile,
  };
}

function sourceWarningText(name: string): string {
  return `本配置由「${name}」等公开源自动聚合，仅供学习交流，请勿商用；版权归原作者所有`;
}

export { TYPE_LABEL };
export const __internal = { existsSync };
