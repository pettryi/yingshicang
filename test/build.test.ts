import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from '../src/build';
import type { SingleConfig } from '../src/types';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const fixtures = join(root, 'fixtures').replace(/\\/g, '/');

function writeConfig(dir: string): void {
  const yaml = `baseUrl: https://demo.github.io/tvbox
outputDir: dist
cacheDir: .cache

options:
  jarCheck: false
  includeMerged: true

sources:
  - name: 示例仓A
    url: ${fixtures}/source-a.json
    priority: 10
  - name: 示例多仓
    url: ${fixtures}/multi.json
    priority: 5
`;
  writeFileSync(join(dir, 'sources.yaml'), yaml, 'utf-8');
}

test('端到端构建：去重、自洽、多仓产物', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tvbox-merge-'));
  try {
    writeConfig(dir);
    const result = await build({ cwd: dir, skipJarCheck: true });
    const dist = join(dir, 'dist');

    // —— 去重 ——
    assert.equal(result.data.totals.rawSites, 15);
    assert.equal(result.data.totals.sites, 8);
    assert.equal(result.data.totals.mergedAway, 7);
    assert.equal(result.exitCode, 0);

    const all = JSON.parse(readFileSync(join(dist, 'all.json'), 'utf-8')) as SingleConfig;
    const sites = all.sites ?? [];
    assert.equal(sites.length, 8);

    // key 唯一
    const keys = sites.map((s) => s.key);
    assert.equal(new Set(keys).size, keys.length);

    // 本地接口被清洗掉
    assert.ok(!sites.some((s) => String(s.api ?? '').includes('127.0.0.1')));
    // 撞 key 的站点保留成 dup_2
    assert.ok(keys.includes('dup'));
    assert.ok(keys.includes('dup_2'));

    // —— spider 绝对化 ——
    assert.ok(all.spider, '全局 spider 应存在且已绝对化');
    assert.match(all.spider!, /pg\.jar/);
    assert.ok(!all.spider!.startsWith('./'), 'spider 不应保留相对路径前缀');

    // —— per-site jar 分配 ——
    const b2 = sites.find((s) => s.key === 'b2');
    assert.ok(b2, 'B2 站点应存在');
    assert.match(String(b2!.jar ?? ''), /spider-b\.jar/);

    // a1 用的是 winner 的 spider，不应重复写 jar
    const a1 = sites.find((s) => s.key === 'a1');
    assert.ok(a1);
    assert.equal(a1!.jar, undefined);

    // a3 自带 jar 保留
    const a3 = sites.find((s) => s.key === 'a3');
    assert.match(String(a3!.jar ?? ''), /xpath\.jar/);

    // —— 非站点段合并 ——
    assert.equal((all.parses ?? []).length, 3);
    assert.equal((all.lives ?? []).length, 2);
    assert.deepEqual(all.flags, ['youku', 'qq', 'mgtv']);

    // —— 多仓产物 ——
    const multi = JSON.parse(readFileSync(join(dist, 'multi.json'), 'utf-8')) as {
      urls: { name: string; url: string }[];
    };
    assert.ok(multi.urls.length >= 4);
    assert.equal(multi.urls[0]!.name, '全部合集');
    for (const item of multi.urls) {
      assert.ok(item.url.startsWith('https://demo.github.io/tvbox/'), `子仓地址应带 baseUrl：${item.url}`);
    }
    assert.ok(multi.urls.some((u) => u.name === '直播'));

    // —— 每源单仓 ——
    assert.ok(existsSync(join(dist, 'site')));
    assert.ok(existsSync(join(dist, 'live.json')));
    assert.ok(existsSync(join(dist, 'status.json')));
    assert.ok(existsSync(join(dist, 'shield.json')));
    assert.ok(existsSync(join(dist, 'index.html')));

    const report = readFileSync(join(dist, 'report.md'), 'utf-8');
    assert.match(report, /多仓订阅/);
    assert.match(report, /自洽性评估/);

    const status = JSON.parse(readFileSync(join(dist, 'status.json'), 'utf-8')) as {
      sources: { name: string; ok: boolean }[];
    };
    assert.equal(status.sources.length, 2);
    assert.ok(status.sources.every((s) => s.ok));

    const shield = JSON.parse(readFileSync(join(dist, 'shield.json'), 'utf-8')) as { message: string };
    assert.equal(shield.message, '2/2 可用');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('没有 baseUrl 时给出告警', async () => {
  // CI 里 GITHUB_REPOSITORY 天然存在，会推导出 baseUrl，要临时清掉才能覆盖这条分支
  const savedRepo = process.env.GITHUB_REPOSITORY;
  const savedPages = process.env.GITHUB_PAGES_URL;
  delete process.env.GITHUB_REPOSITORY;
  delete process.env.GITHUB_PAGES_URL;

  const dir = mkdtempSync(join(tmpdir(), 'tvbox-merge-'));
  try {
    writeFileSync(
      join(dir, 'sources.yaml'),
      `outputDir: dist\ncacheDir: .cache\noptions:\n  jarCheck: false\nsources:\n  - name: 示例仓A\n    url: ${fixtures}/source-a.json\n`,
      'utf-8',
    );
    const result = await build({ cwd: dir, skipJarCheck: true });
    assert.ok(result.data.warnings.some((w) => w.includes('baseUrl')));
    assert.equal(result.multiUrl, './multi.json');
  } finally {
    if (savedRepo !== undefined) process.env.GITHUB_REPOSITORY = savedRepo;
    if (savedPages !== undefined) process.env.GITHUB_PAGES_URL = savedPages;
    rmSync(dir, { recursive: true, force: true });
  }
});
