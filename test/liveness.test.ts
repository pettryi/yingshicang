import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { canonicalUrlKey, siteProbeRef, urlFingerprint } from '../src/urlkey';
import { classifyAdult } from '../src/classify';
import { governJars, parseJarRef } from '../src/jargovern';
import { SiteLedger, shouldDrop } from '../src/sitestate';
import { buildProbePlan, createProbeContext, probeSite } from '../src/probe';
import { writeJsonAtomic } from '../src/output';

test('URL 规范键：只小写 host，路径大小写保留', () => {
  assert.equal(
    canonicalUrlKey('HTTPS://Example.COM/API.php/Provide/vod/?ac=detail&pg=1'),
    'https://example.com/API.php/Provide/vod/',
  );
});

test('URL 规范键：剥代理前缀与探活参数，参数排序', () => {
  const a = canonicalUrlKey('https://ghproxy.net/https://raw.githubusercontent.com/o/r/main/m.json');
  const b = canonicalUrlKey('https://raw.githubusercontent.com/o/r/main/m.json');
  assert.equal(a, b);
  assert.equal(canonicalUrlKey('http://x.com/a?wd=电影&ac=detail&k=1'), 'http://x.com/a?k=1');
});

test('URL 规范键：类名（csp_）区分大小写，不被小写', () => {
  assert.equal(canonicalUrlKey('csp_AppYsV2'), 'csp_AppYsV2');
});

test('指纹只吐哈希，不含源地址', () => {
  const fp = urlFingerprint('https://secret-host.example.com/api.php/provide/vod');
  assert.match(fp, /^[0-9a-f]{20}$/);
  assert.ok(!fp.includes('secret-host'));
});

test('成人站识别：命中厂牌与英文词', () => {
  assert.equal(classifyAdult({ name: '麻豆传媒' }).adult, true);
  assert.equal(classifyAdult({ name: '某站', api: 'https://xxx.example.com/api' }).adult, true);
  assert.equal(classifyAdult({ name: '无码专区' }).adult, true);
});

test('成人站识别：不误伤普通站与 javascript 之类的串', () => {
  assert.equal(classifyAdult({ name: '老刘备', api: 'https://raw.liucn.cc/box/m.json' }).adult, false);
  assert.equal(classifyAdult({ name: 'javascript 学习' }).adult, false);
  assert.equal(classifyAdult({ name: '4K小盒子' }).adult, false);
});

test('成人站识别：粘连写法与标记符也要命中', () => {
  assert.equal(classifyAdult({ name: 'SupJav[js]' }).adult, true);
  assert.equal(classifyAdult({ name: 'JAVSB', key: 'JAVSB' }).adult, true);
  assert.equal(classifyAdult({ name: '18XXX' }).adult, true);
  assert.equal(classifyAdult({ name: '🔞MissAV.app' }).adult, true);
  assert.equal(classifyAdult({ name: 'Hanime[py]' }).adult, true);
  // 普通站不能被 91 / sex 之类的短串误伤
  assert.equal(classifyAdult({ name: '91美剧' }).adult, false);
  assert.equal(classifyAdult({ name: '919体育' }).adult, false);
});

test('jar 治理：md5 pin 继承', () => {
  const result = governJars(
    [{ key: 'a', jar: 'https://x.com/pg.jar' }, { key: 'b', jar: 'https://x.com/pg.jar;md5;abc123' }],
    undefined,
    { unifyPin: true, dropHttpNoPin: false },
  );
  assert.equal(result.sites[0]!.jar, 'https://x.com/pg.jar;md5;abc123');
  assert.equal(result.pinned, 1);
});

test('jar 治理：http 无 pin 默认不剔，开启才剔', () => {
  const sites = [{ key: 'a', jar: 'http://x.com/old.jar' }];
  assert.equal(governJars(sites, undefined, { unifyPin: true, dropHttpNoPin: false }).dropped, 0);
  const dropped = governJars(sites, undefined, { unifyPin: true, dropHttpNoPin: true });
  assert.equal(dropped.dropped, 1);
  assert.equal(dropped.sites[0]!.jar, undefined);
});

test('parseJarRef 拆出 url 与 md5', () => {
  assert.deepEqual(parseJarRef('https://a.com/x.jar;md5;deadbeef'), {
    url: 'https://a.com/x.jar',
    md5: 'deadbeef',
    rest: ['md5', 'deadbeef'],
  });
});

test('衰减：连续 3 天 dead → watch，7 天 → out，alive 立即回捞', () => {
  const dir = mkdtempSync(join(tmpdir(), 'state-'));
  const file = join(dir, 'site-state.json');
  const ledger = SiteLedger.load(file, { watchDays: 3, outDays: 7, pruneDays: 30 });
  const day = (n: number): Date => new Date(Date.UTC(2026, 0, n, 3, 0, 0));
  const fp = 'fp-1';

  ledger.apply(fp, 'dead', 'HTTP 404', day(1));
  assert.equal(ledger.get(fp)!.tier, 'main');
  ledger.apply(fp, 'dead', 'HTTP 404', day(2));
  assert.equal(ledger.get(fp)!.tier, 'main');
  ledger.apply(fp, 'dead', 'HTTP 404', day(3));
  assert.equal(ledger.get(fp)!.tier, 'watch');

  for (const d of [4, 5, 6, 7]) ledger.apply(fp, 'dead', 'HTTP 404', day(d));
  assert.equal(ledger.get(fp)!.tier, 'out');

  ledger.apply(fp, 'alive', 'ok', day(8));
  assert.equal(ledger.get(fp)!.tier, 'main');
  assert.equal(ledger.get(fp)!.badDays, 0);
  assert.ok(ledger.get(fp)!.recoveredAt);
});

test('uncertain（403/验证码/超时）不累计坏天数，也不退主订阅', () => {
  const ledger = SiteLedger.load(join(mkdtempSync(join(tmpdir(), 'state-')), 'x.json'), {
    watchDays: 3,
    outDays: 7,
    pruneDays: 30,
  });
  for (const d of [1, 2, 3, 4, 5, 6, 7, 8]) {
    ledger.apply('fp-u', 'uncertain', 'timeout', new Date(Date.UTC(2026, 0, d, 3)));
  }
  const record = ledger.get('fp-u')!;
  assert.equal(record.tier, 'main');
  assert.equal(record.badDays, 0);
  assert.equal(record.state, 'uncertain');
});

test('v1 账本里被误判的 watch 一次性回捞到 main', () => {
  const dir = mkdtempSync(join(tmpdir(), 'state-'));
  const file = join(dir, 'site-state.json');
  writeFileSync(
    file,
    JSON.stringify({
      version: 1,
      updatedAt: '',
      sites: {
        a: { state: 'uncertain', tier: 'watch', badDays: 5, firstSeenAt: '', lastSeenDay: '', lastSeenAt: '' },
        b: { state: 'dead', tier: 'out', badDays: 9, firstSeenAt: '', lastSeenDay: '', lastSeenAt: '' },
      },
    }),
  );
  const ledger = SiteLedger.load(file);
  assert.equal(ledger.get('a')!.tier, 'main');
  assert.equal(ledger.get('a')!.badDays, 0);
  assert.equal(ledger.get('b')!.tier, 'out');
});

test('衰减：同一天多次运行不重复计天', () => {
  const ledger = SiteLedger.load(join(mkdtempSync(join(tmpdir(), 'state-')), 'x.json'));
  const d = new Date(Date.UTC(2026, 0, 1, 3));
  const later = new Date(Date.UTC(2026, 0, 1, 9));
  ledger.apply('fp', 'dead', 'HTTP 404', d);
  ledger.apply('fp', 'dead', 'HTTP 404', later);
  assert.equal(ledger.get('fp')!.badDays, 1);
});

test('剔除规则：dead 要连续 2 天才退主订阅，watch 只退主订阅', () => {
  const dead1 = { state: 'dead', tier: 'main', badDays: 1, firstSeenAt: '', lastSeenDay: '', lastSeenAt: '' } as const;
  assert.equal(shouldDrop('dead', { ...dead1 }, 'main'), false);
  assert.equal(shouldDrop('dead', { ...dead1, badDays: 2 }, 'main'), true);
  assert.equal(shouldDrop('dead', { ...dead1, badDays: 2 }, 'full'), false);
  assert.equal(shouldDrop('uncertain', { ...dead1, tier: 'watch', badDays: 3 }, 'main'), true);
  assert.equal(shouldDrop('uncertain', { ...dead1, tier: 'watch', badDays: 3 }, 'full'), false);
  assert.equal(shouldDrop('dead', { ...dead1, tier: 'out', badDays: 9 }, 'full'), true);
});

test('探测计划：json 接口补 ac=detail，xml 补 ac=videolist', () => {
  const json = buildProbePlan({ type: 1, api: 'https://a.com/api.php/provide/vod/' });
  assert.ok(json.urls[0]!.includes('ac=detail'));
  const xml = buildProbePlan({ type: 0, api: 'https://a.com/api.php/provide/vod/' });
  assert.ok(xml.urls[0]!.includes('ac=videolist'));
});

test('探测计划：spider 站从 ext 还原地址并标记 reconstructed', () => {
  const plan = buildProbePlan({ type: 3, api: 'csp_AppYsV2', ext: '{"site":"https://b.com/api.php/provide/vod"}' });
  assert.equal(plan.reconstructed, true);
  assert.ok(plan.urls[0]!.startsWith('https://b.com'));
});

test('探测计划：spider 站无法还原时不给地址（按 uncertain 处理，不判死）', async () => {
  const plan = buildProbePlan({ type: 3, api: 'csp_AppYsV2' });
  assert.equal(plan.urls.length, 0);

  const ctx = createProbeContext({ timeoutMs: 500, retryDead: 0 }, async () => {});
  const result = await probeSite({ type: 3, api: 'csp_AppYsV2' }, ctx);
  assert.equal(result.state, 'uncertain');
  assert.equal(result.unresolved, true);
});

test('站点指纹：spider 类名不能当身份，共用同一类名的站要分开记', () => {
  const a = urlFingerprint(siteProbeRef({ api: 'csp_AppYsV2', key: '站A' }));
  const b = urlFingerprint(siteProbeRef({ api: 'csp_AppYsV2', key: '站B' }));
  assert.notEqual(a, b);

  // 真实 http 接口仍按接口地址合并（同一接口的多个站点共用一个健康记录）
  const c = urlFingerprint(siteProbeRef({ api: 'https://a.com/api.php/provide/vod?ac=detail', key: '站C' }));
  const d = urlFingerprint(siteProbeRef({ api: 'https://a.com/api.php/provide/vod', key: '站D' }));
  assert.equal(c, d);
});

test('原子写：正常写入，校验失败时回滚保留旧文件', () => {
  const dir = mkdtempSync(join(tmpdir(), 'atomic-'));
  const file = join(dir, 'multi.json');

  assert.equal(writeJsonAtomic(file, { urls: [{ url: 'a' }] }).ok, true);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf-8')), { urls: [{ url: 'a' }] });

  const bad = writeJsonAtomic(file, { urls: [] }, (parsed) => {
    const obj = parsed as { urls?: unknown[] };
    return Array.isArray(obj.urls) && obj.urls.length > 0 ? null : 'urls 为空';
  });
  assert.equal(bad.ok, false);
  // 旧内容必须还在
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf-8')), { urls: [{ url: 'a' }] });
});

test('原子写：已有文件被外部改坏时也能回滚', () => {
  const dir = mkdtempSync(join(tmpdir(), 'atomic-'));
  const file = join(dir, 'status.json');
  writeFileSync(file, '{"ok":1}', 'utf-8');
  const result = writeJsonAtomic(file, { ok: 2 }, () => '故意失败');
  assert.equal(result.ok, false);
  assert.equal(result.rolledBack, true);
  assert.equal(JSON.parse(readFileSync(file, 'utf-8')).ok, 1);
});
