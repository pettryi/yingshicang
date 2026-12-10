import type { DuplicateGroup, FieldConflict, KeyRenameRecord } from './dedupe.js';
import type { SelfCheck } from './selfcheck.js';
import { VERDICT_LABEL } from './selfcheck.js';
import type { SourceStatus } from './types.js';

export interface ArtifactEntry {
  name: string;
  file: string;
  url: string;
  sites: number;
  verdict?: SelfCheck['verdict'];
}

export interface ReportData {
  generatedAt: string;
  baseUrl: string;
  baseUrlSource: string;
  sources: SourceStatus[];
  checks: SelfCheck[];
  totals: {
    sources: number;
    okSources: number;
    cachedSources: number;
    repos: number;
    rawSites: number;
    sites: number;
    mergedAway: number;
    lives: number;
    parses: number;
    jars: number;
    jarDead: number;
  };
  groups: DuplicateGroup[];
  conflicts: FieldConflict[];
  renamed: KeyRenameRecord[];
  warnings: string[];
  prunable: { id: string; failStreak: number; lastError?: string }[];
  diff?: { added: string[]; removed: string[] };
  artifacts: { multi: ArtifactEntry; all: ArtifactEntry; live?: ArtifactEntry; perSource: ArtifactEntry[] };
}

function escapeCell(text: string): string {
  return text.replace(/\|/g, '/').replace(/\n/g, ' ');
}

function fmtValue(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

const CN_NUM = ['一', '二', '三', '四', '五', '六', '七', '八', '九'];

function verdictMark(verdict: SelfCheck['verdict']): string {
  if (verdict === 'good') return '🟢 自洽';
  if (verdict === 'usable') return '🟡 可用';
  return '🔴 偏弱';
}

export function buildReport(data: ReportData): string {
  const lines: string[] = [];
  const { totals } = data;
  let sectionIndex = 0;
  const sec = (title: string) => {
    lines.push(`## ${CN_NUM[sectionIndex++] ?? sectionIndex}、${title}`);
    lines.push('');
  };

  lines.push('# 订阅源合并报告');
  lines.push('');
  lines.push(
    `> 生成时间：${data.generatedAt} · 源 ${totals.okSources}/${totals.sources} 可用 · 站点 ${totals.rawSites} → ${totals.sites}（合并掉 ${totals.mergedAway}）`,
  );
  lines.push('');

  sec('填给影视仓的地址');
  lines.push('| 用途 | 地址 |');
  lines.push('| --- | --- |');
  lines.push(`| **多仓订阅（推荐）** | \`${data.artifacts.multi.url}\` |`);
  lines.push(`| 全部合集（单仓） | \`${data.artifacts.all.url}\` |`);
  if (data.artifacts.live) lines.push(`| 直播 | \`${data.artifacts.live.url}\` |`);
  lines.push('');

  if (data.artifacts.perSource.length > 0) {
    lines.push('各源独立单仓（多仓里的每一项，也可以单独填）：');
    lines.push('');
    lines.push('| 名称 | 站点 | 状态 | 地址 |');
    lines.push('| --- | --- | --- | --- |');
    for (const item of data.artifacts.perSource) {
      lines.push(
        `| ${escapeCell(item.name)} | ${item.sites} | ${item.verdict ? verdictMark(item.verdict) : '-'} | \`${item.url}\` |`,
      );
    }
    lines.push('');
  }

  sec('源抓取状态');
  lines.push('| 配置源 | 状态 | 仓数 | 站点 | 耗时 | 实际地址 |');
  lines.push('| --- | --- | --- | --- | --- | --- |');
  for (const s of data.sources) {
    const state = s.ok ? (s.cached ? '📦 缓存' : '✅ 成功') : '❌ 失败';
    const url = s.ok ? `\`${escapeCell(s.usedUrl ?? '')}\`` : escapeCell(s.error ?? '');
    lines.push(
      `| ${escapeCell(s.name)} | ${state} | ${s.repos} | ${s.sites} | ${(s.elapsedMs / 1000).toFixed(1)}s | ${url} |`,
    );
  }
  lines.push('');

  if (data.checks.length > 0) {
    sec('自洽性评估');
    lines.push(
      '> type:3 站点依赖 spider jar 才能工作。一个配置里 site 不带自己的 jar、全部靠全局 spider，才算「自洽」，这也是社区里好用配置的共同形态。',
    );
    lines.push('');
    lines.push('| 仓 | 站点 | type0 | type1 | type3 | 依赖全局spider | 评分 | 判定 |');
    lines.push('| --- | --- | --- | --- | --- | --- | --- | --- |');
    for (const c of data.checks) {
      lines.push(
        `| ${escapeCell(c.name)} | ${c.siteCount} | ${c.type0} | ${c.type1} | ${c.type3} | ${(c.spiderRatio * 100).toFixed(0)}% | ${c.score} | ${verdictMark(c.verdict)} |`,
      );
    }
    lines.push('');

    const weak = data.checks.filter((c) => c.reasons.length > 0);
    if (weak.length > 0) {
      lines.push('需要留意的：');
      lines.push('');
      for (const c of weak) {
        lines.push(`- **${escapeCell(c.name)}**：${c.reasons.join('；')}`);
      }
      lines.push('');
    }
  }

  sec('去重结果');
  lines.push(
    `站点 ${totals.rawSites} 个，合并后 ${totals.sites} 个，消除重复 ${totals.mergedAway} 个；直播 ${totals.lives} 条，解析 ${totals.parses} 条，jar ${totals.jars} 个（不可达 ${totals.jarDead} 个）。`,
  );
  lines.push('');

  if (data.groups.length > 0) {
    lines.push('重复最多的几组：');
    lines.push('');
    lines.push('| 站点 | 来自 | 被合并掉的来源 |');
    lines.push('| --- | --- | --- |');
    for (const g of data.groups.slice(0, 12)) {
      lines.push(
        `| ${escapeCell(g.site)} | ${escapeCell(g.kept)} | ${escapeCell(g.dropped.slice(0, 4).join('、'))} |`,
      );
    }
    lines.push('');
  }

  if (data.conflicts.length > 0) {
    lines.push('字段冲突（保留了高优先级源的值）：');
    lines.push('');
    lines.push('| 站点 | 字段 | 保留值 | 丢弃值 |');
    lines.push('| --- | --- | --- | --- |');
    for (const c of data.conflicts.slice(0, 15)) {
      lines.push(
        `| ${escapeCell(c.site)} | ${c.field} | ${escapeCell(fmtValue(c.kept).slice(0, 40))} | ${escapeCell(fmtValue(c.dropped).slice(0, 40))} |`,
      );
    }
    lines.push('');
  }

  if (data.renamed.length > 0) {
    lines.push(`key 冲突改名 ${data.renamed.length} 处，例如：`);
    lines.push('');
    for (const r of data.renamed.slice(0, 8)) {
      lines.push(`- \`${r.from}\` → \`${r.to}\`（${escapeCell(r.name)}）`);
    }
    lines.push('');
  }

  if (data.diff && (data.diff.added.length > 0 || data.diff.removed.length > 0)) {
    sec('与上一次构建的差异');
    lines.push(
      `新增 ${data.diff.added.length} 个站点，消失 ${data.diff.removed.length} 个站点。`,
    );
    if (data.diff.added.length > 0) {
      lines.push('');
      lines.push(`新增：${data.diff.added.slice(0, 15).map(escapeCell).join('、')}`);
    }
    if (data.diff.removed.length > 0) {
      lines.push('');
      lines.push(`消失：${data.diff.removed.slice(0, 15).map(escapeCell).join('、')}`);
    }
    lines.push('');
  }

  if (data.warnings.length > 0 || data.prunable.length > 0) {
    sec('告警与建议');
    for (const w of data.warnings.slice(0, 20)) lines.push(`- ${w}`);
    for (const p of data.prunable) {
      lines.push(
        `- 源 \`${p.id}\` 已连续失败 ${p.failStreak} 次且从未成功${p.lastError ? `（${escapeCell(p.lastError.slice(0, 60))}）` : ''}，建议从 sources.yaml 移除`,
      );
    }
    lines.push('');
  }

  lines.push('---');
  lines.push('');
  lines.push(
    '本仓库只做「配置的结构合并与可用性检查」，不存储、不分发任何影视内容；所有源来自互联网公开分享，版权归原作者所有。',
  );

  return lines.join('\n');
}

/** 单文件体检面板：不需要任何外部依赖，直接打开 dist/index.html 即可 */
export function buildPanel(data: ReportData): string {
  const payload = JSON.stringify({
    generatedAt: data.generatedAt,
    totals: data.totals,
    sources: data.sources,
    checks: data.checks,
    artifacts: data.artifacts,
    conflicts: data.conflicts.length,
    groups: data.groups.length,
  });

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>订阅源体检面板</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body { margin:0; padding:28px 20px 60px; background:#0d1117; color:#e6edf3;
         font-family:-apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif; }
  h1 { font-size:20px; margin:0 0 6px; }
  .sub { color:#8b949e; font-size:13px; margin-bottom:24px; }
  .cards { display:grid; grid-template-columns:repeat(auto-fit,minmax(150px,1fr)); gap:12px; margin-bottom:26px; }
  .card { background:#161b22; border:1px solid #21262d; border-radius:10px; padding:14px 16px; }
  .card .k { color:#8b949e; font-size:12px; margin-bottom:6px; }
  .card .v { font-size:22px; font-weight:600; }
  .card .v small { font-size:12px; font-weight:400; color:#8b949e; }
  h2 { font-size:15px; margin:26px 0 10px; }
  table { width:100%; border-collapse:collapse; font-size:13px; }
  th,td { text-align:left; padding:8px 10px; border-bottom:1px solid #21262d; vertical-align:top; }
  th { color:#8b949e; font-weight:500; font-size:12px; }
  tr:hover td { background:#161b22; }
  code { background:#161b22; padding:1px 5px; border-radius:4px; font-size:12px; word-break:break-all; }
  .ok { color:#3fb950; } .cache { color:#d29922; } .fail { color:#f85149; }
  .good { color:#3fb950; } .usable { color:#d29922; } .weak { color:#f85149; }
  .bar { height:5px; background:#21262d; border-radius:3px; overflow:hidden; margin-top:3px; }
  .bar i { display:block; height:100%; background:#2f81f7; }
</style>
</head>
<body>
<h1>订阅源体检面板</h1>
<div class="sub" id="sub"></div>
<div class="cards" id="cards"></div>

<h2>产物地址</h2>
<table id="artifacts"></table>

<h2>源抓取状态</h2>
<table id="sources"></table>

<h2>自洽性</h2>
<table id="checks"></table>

<script>
const D = ${payload};
const el = (id) => document.getElementById(id);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>\"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;'}[c]));

el('sub').textContent = '生成于 ' + D.generatedAt + ' · 只做配置合并与可用性检查，不存储任何影视内容';

const t = D.totals;
el('cards').innerHTML = [
  ['配置源', t.okSources + ' / ' + t.sources, '可用 / 总数'],
  ['站点', t.sites, '合并前 ' + t.rawSites],
  ['去重消除', t.mergedAway, '重复条目'],
  ['直播 / 解析', t.lives + ' / ' + t.parses, '条'],
  ['jar', t.jars, '不可达 ' + t.jarDead],
].map(([k,v,s]) => \`<div class="card"><div class="k">\${k}</div><div class="v">\${v} <small>\${s}</small></div></div>\`).join('');

const artRows = [['多仓订阅（推荐）', D.artifacts.multi.url]];
artRows.push(['全部合集', D.artifacts.all.url]);
if (D.artifacts.live) artRows.push(['直播', D.artifacts.live.url]);
D.artifacts.perSource.forEach(a => artRows.push([a.name, a.url]));
el('artifacts').innerHTML = '<tr><th>用途</th><th>地址</th></tr>' +
  artRows.map(([n,u]) => \`<tr><td>\${esc(n)}</td><td><code>\${esc(u)}</code></td></tr>\`).join('');

el('sources').innerHTML = '<tr><th>源</th><th>状态</th><th>仓/站点</th><th>耗时</th><th>地址</th></tr>' +
  D.sources.map(s => {
    const cls = s.ok ? (s.cached ? 'cache' : 'ok') : 'fail';
    const label = s.ok ? (s.cached ? '缓存' : '成功') : '失败';
    const info = s.ok ? esc(s.usedUrl) : esc(s.error || '');
    return \`<tr><td>\${esc(s.name)}</td><td class="\${cls}">\${label}</td><td>\${s.repos} / \${s.sites}</td><td>\${(s.elapsedMs/1000).toFixed(1)}s</td><td><code>\${info}</code></td></tr>\`;
  }).join('');

el('checks').innerHTML = '<tr><th>仓</th><th>站点</th><th>type3 依赖全局 spider</th><th>评分</th><th>判定</th></tr>' +
  D.checks.map(c => {
    const label = c.verdict === 'good' ? '自洽' : c.verdict === 'usable' ? '可用' : '偏弱';
    return \`<tr><td>\${esc(c.name)}</td><td>\${c.siteCount}</td><td>\${(c.spiderRatio*100).toFixed(0)}%
      <div class="bar"><i style="width:\${(c.spiderRatio*100).toFixed(0)}%"></i></div></td><td>\${c.score}</td>
      <td class="\${c.verdict}">\${label}</td></tr>\`;
  }).join('');
</script>
</body>
</html>`;
}
