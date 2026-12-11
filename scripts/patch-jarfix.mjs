#!/usr/bin/env node
/**
 * 把「死 jar 修复」这一步接进 src/build.ts（只改这一处，幂等）。
 *
 * 为什么用脚本而不是直接改文件：build.ts 有 800 多行，本地没有 git 也无法整文件推送，
 * 这种定点插入更安全；脚本里带校验，锚点对不上就直接报错退出，不会写坏文件。
 */
import { readFileSync, writeFileSync } from 'node:fs';

const target = process.argv[2] ?? 'src/build.ts';
let text = readFileSync(target, 'utf-8');

if (text.includes('./jarfix.js')) {
  console.log('已经打过补丁，跳过');
  process.exit(0);
}

function replaceOnce(anchor, replacement, label) {
  const at = text.indexOf(anchor);
  if (at < 0) {
    console.error(`锚点未命中：${label}`);
    process.exit(2);
  }
  const next = text.indexOf(anchor, at + anchor.length);
  if (next >= 0) {
    console.error(`锚点重复出现：${label}`);
    process.exit(2);
  }
  text = text.slice(0, at) + replacement + text.slice(at + anchor.length);
  console.log(`已替换：${label}`);
}

// 1) 引入 jarfix
replaceOnce(
  "import { governJars } from './jargovern.js';\n",
  "import { governJars } from './jargovern.js';\n" +
    'import {\n' +
    '  applyJarFix,\n' +
    '  jarFixTargets,\n' +
    '  loadJarIndex,\n' +
    '  planJarFix,\n' +
    '  refreshJarIndex,\n' +
    '  saveJarIndex,\n' +
    '  type JarReplacement,\n' +
    "} from './jarfix.js';\n",
  'import jarfix',
);

// 2) 在自洽性检查之后插入修复步骤
replaceOnce(
  '  const checks: SelfCheck[] = bundles.map((b) => b.check);\n  checks.push(allCheck);\n',
  '  const checks: SelfCheck[] = bundles.map((b) => b.check);\n' +
    '  checks.push(allCheck);\n' +
    '\n' +
    '  // —— 死 jar 修复：不可达的 jar 换成一个仍可达、且 dex 里真带该站点类的 jar ——\n' +
    '  // 只动下载不到的目标；能下载的一律保持原样，避免给正常站点平白多一个失败点。\n' +
    '  let jarFix:\n' +
    '    | { enabled: boolean; replaced: number; unresolved: number; alive: number; dead: number; indexKnown: number; fetched: number }\n' +
    '    | undefined;\n' +
    '  const jarFixDetails: JarReplacement[] = [];\n' +
    '  if (config.options.jarFix && httpJars.length > 0) {\n' +
    "    const indexFile = join(cacheDir, 'jar-classes.json');\n" +
    '    const jarIndex = loadJarIndex(indexFile);\n' +
    '    const refresh = await refreshJarIndex(httpJars, jarIndex, {\n' +
    '      ttlDays: config.options.jarFixTtlDays,\n' +
    '      budget: config.options.jarFixLimit,\n' +
    '      onProgress: (done, total) => {\n' +
    '        if (done % 20 === 0 || done === total) log(`    jar 类索引 ${done}/${total}`);\n' +
    '      },\n' +
    '    });\n' +
    '    saveJarIndex(indexFile, jarIndex);\n' +
    '\n' +
    '    const targets = jarFixTargets([...fullSites, ...adultSites].map((e) => e.site));\n' +
    '    const plan = planJarFix(targets, jarIndex);\n' +
    '    const byKey = new Map(plan.replacements.map((r) => [r.key, r]));\n' +
    '    const fixArray = (entries: SiteEntry[]): void => {\n' +
    '      for (const entry of entries) {\n' +
    "        const hit = byKey.get(String(entry.site.key ?? entry.site.name ?? ''));\n" +
    '        if (hit) entry.site = applyJarFix(entry.site, hit);\n' +
    '      }\n' +
    '    };\n' +
    '    fixArray(mainSites);\n' +
    '    fixArray(fullSites);\n' +
    '    fixArray(adultSites);\n' +
    '\n' +
    '    jarFix = {\n' +
    '      enabled: true,\n' +
    '      replaced: plan.replacements.length,\n' +
    '      unresolved: plan.unresolved.length,\n' +
    '      alive: plan.alive,\n' +
    '      dead: plan.dead,\n' +
    '      indexKnown: Object.keys(jarIndex.entries).length,\n' +
    '      fetched: refresh.fetched,\n' +
    '    };\n' +
    '    jarFixDetails.push(...plan.replacements);\n' +
    '    if (plan.replacements.length > 0) {\n' +
    '      warnings.push(`把 ${plan.replacements.length} 个站点依赖的死 jar 换成了可用 jar（按 dex 类名匹配，原地址不可达）`);\n' +
    '    }\n' +
    '    if (plan.unresolved.length > 0) {\n' +
    '      warnings.push(`${plan.unresolved.length} 个站点依赖的 jar 不可达且找不到含同类名的替代 jar，保持原样`);\n' +
    '    }\n' +
    '    log(\n' +
    '      `  jar 修复：可达 ${plan.alive} 个 / 死 ${plan.dead} 个，替换 ${plan.replacements.length} 处，无解 ${plan.unresolved.length} 处`,\n' +
    '    );\n' +
    '  }\n',
  'insert jarFix step',
);

// 3) status.json 的 jars 段补上修复统计
replaceOnce(
  '      pinned: jarGovern.pinned,\n      dropped: jarGovern.dropped,\n    },\n',
  '      pinned: jarGovern.pinned,\n' +
    '      dropped: jarGovern.dropped,\n' +
    '      fix: jarFix ?? { enabled: false },\n' +
    '      fixedSites: jarFixDetails.length,\n' +
    '      fixedSamples: jarFixDetails.slice(0, 8).map((r) => ({\n' +
    '        name: r.name,\n' +
    '        api: r.api,\n' +
    '        cls: r.cls,\n' +
    '        from: r.from,\n' +
    '        to: r.to,\n' +
    '      })),\n' +
    '    },\n',
  'status jars fix',
);

writeFileSync(target, text);
console.log(`完成，写入 ${target}（${Buffer.byteLength(text)} 字节）`);
