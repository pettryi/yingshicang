#!/usr/bin/env node
// Actions 摘要生成：把 dist/status.json 的测活、衰减、熔断、TLS 审计、镜像统计
// 汇总成 Markdown 追加到 $GITHUB_STEP_SUMMARY。失败不影响构建。
// 2026-12-11：新增「死 jar 修复」一段（可达/死、替换站数、无解站数、类索引条数）。
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const dist = process.argv[2] ?? 'dist';
const statusFile = join(dist, 'status.json');

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf-8'));
  } catch {
    return null;
  }
}

const status = existsSync(statusFile) ? readJson(statusFile) : null;
if (!status) {
  console.log('> ⚠️ 未找到 dist/status.json，跳过测活摘要');
  process.exit(0);
}

const lines = [];
const totals = status.totals ?? {};
const live = status.liveness ?? {};
const decay = status.decay ?? {};
const breaker = status.breaker ?? {};
const tls = Array.isArray(status.tlsDowngraded) ? status.tlsDowngraded : [];
const jars = status.jars ?? {};
const mirrors = Array.isArray(status.mirrors) ? status.mirrors : [];

const pct = (a, b) => (b > 0 ? `${((a / b) * 100).toFixed(1)}%` : '—');

lines.push('## 订阅构建报告', '');
lines.push(
  `站点：原始 ${totals.rawSites ?? '—'} → 全量 ${totals.fullSites ?? '—'}，主订阅 ${totals.sites ?? '—'}，成人专区 ${totals.adultSites ?? '—'}`,
  '',
);

lines.push('### 测活三态', '', '| 结果 | 数量 |', '| --- | --- |');
lines.push(`| 已探测 | ${live.probed ?? 0} |`);
lines.push(`| alive | ${live.alive ?? 0}（${pct(live.alive ?? 0, live.probed ?? 0)}） |`);
lines.push(`| uncertain | ${live.uncertain ?? 0}（403/验证码/超时，不判死） |`);
lines.push(`| dead | ${live.dead ?? 0} |`);
lines.push(`| 空结果（活着没数据） | ${live.empty ?? 0} |`);
lines.push(`| spider 还原真实 API | ${live.reconstructed ?? 0} |`);
if (live.mediaOk || live.mediaFail) lines.push(`| 媒体可拉流 / 取不到 | ${live.mediaOk ?? 0} / ${live.mediaFail ?? 0} |`);
lines.push('');

lines.push('### 衰减与熔断', '');
lines.push(`- 账本跟踪 ${decay.tracked ?? 0} 站：watch ${decay.watch ?? 0} / out ${decay.out ?? 0} / 已回捞 ${decay.recovered ?? 0} / dead ${decay.dead ?? 0}`);
lines.push(
  `- 熔断：${breaker.tripped ? '**已触发，本次保留旧订阅**' : '未触发'}（上次 ${breaker.previous ?? '—'} → 本次 ${breaker.current ?? '—'}，阈值 ${Math.round((breaker.threshold ?? 0.2) * 100)}%）`,
  '',
);

lines.push(`### TLS 降级审计（${tls.length} 个 host）`, '');
if (tls.length === 0) {
  lines.push('- 无降级：所有站点证书严格校验通过', '');
} else {
  lines.push('| host | 错误 | 时间 |', '| --- | --- | --- |');
  for (const entry of tls.slice(0, 30)) {
    lines.push(`| ${entry.host} | ${String(entry.error ?? '').slice(0, 80)} | ${entry.at ?? ''} |`);
  }
  if (tls.length > 30) lines.push(`| … | 其余 ${tls.length - 30} 条见 status.json | |`);
  lines.push('');
}

lines.push('### Jar 治理', '');
lines.push(`- 共 ${jars.total ?? 0} 个：不可达 ${jars.dead ?? 0}，已 pin ${jars.pinned ?? 0}，已剔除 ${jars.dropped ?? 0}`);
if (jars.fix?.enabled) {
  lines.push(
    `- 死 jar 修复：可达 ${jars.fix.alive ?? 0} / 死 ${jars.fix.dead ?? 0}，已替换 ${jars.fix.replaced ?? 0} 站，无解 ${jars.fix.unresolved ?? 0} 站（类索引 ${jars.fix.indexKnown ?? 0} 条，本轮新抓 ${jars.fix.fetched ?? 0}）`,
  );
  for (const sample of (jars.fixedSamples ?? []).slice(0, 5)) {
    lines.push(`  - ${sample.name}（${sample.cls}）← ${String(sample.to).split('/').pop()}`);
  }
}
lines.push('');

if (mirrors.length > 0) {
  lines.push('### 分发候选通道（未验证，仅可达性探测）', '');
  lines.push('| 产物 | 通道 | 状态 | 耗时 |', '| --- | --- | --- | --- |');
  for (const entry of mirrors) {
    for (const ch of entry.channels ?? []) {
      const state = ch.reachable === true ? `可达 ${ch.status ?? ''}` : ch.reachable === false ? '不可达' : '未探测';
      lines.push(`| ${entry.artifact} | ${ch.name} | ${state} | ${ch.ms ?? '—'}ms |`);
    }
  }
  lines.push('');
}

lines.push('---', '', `产物：multi.json / all.json / adult.json / live.json / status.json（generatedAt ${status.generatedAt ?? '—'}）`);
console.log(lines.join('\n'));
