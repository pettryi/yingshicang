import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createLoader } from '../src/fetch';
import { resolveSource, isMultiConfig, resolveChildRef } from '../src/resolve';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const loader = createLoader({ offlineFallback: false, intervalMs: 0, cacheDir: resolve(root, '.cache-test') }, root);

test('单仓配置解析成一个仓', async () => {
  const result = await resolveSource({ id: 'a', name: 'A' }, './fixtures/source-a.json', loader);
  assert.equal(result.repos.length, 1);
  assert.equal(result.repos[0]!.siteCount, 5);
});

test('多仓递归展开成多个仓', async () => {
  const result = await resolveSource({ id: 'm', name: '多仓' }, './fixtures/multi.json', loader);
  assert.equal(result.repos.length, 3);
  const names = result.repos.map((r) => r.name);
  assert.deepEqual(names, ['多仓 / 子仓A', '多仓 / 子仓B', '多仓 / 子仓C']);
  assert.equal(result.repos.reduce((sum, r) => sum + r.siteCount, 0), 12);
});

test('循环引用不会死循环', async () => {
  const result = await resolveSource({ id: 'c', name: '循环' }, './fixtures/cycle.json', loader);
  assert.equal(result.repos.length, 0);
  assert.ok(result.nodesVisited <= 2);
});

test('子仓是 HTML 时记录错误而不是崩溃', async () => {
  const result = await resolveSource(
    { id: 'b', name: '坏源' },
    './fixtures/broken.json',
    loader,
  );
  assert.equal(result.repos.length, 0);
  assert.equal(result.errors.length, 1);
  assert.match(result.errors[0]!.error, /HTML/);
});

test('相对子仓地址按父仓解析', () => {
  assert.equal(resolveChildRef('./a.json', 'https://x.com/dir/multi.json'), 'https://x.com/dir/a.json');
  assert.equal(resolveChildRef('a.json', 'https://x.com/dir/multi.json'), 'https://x.com/dir/a.json');
  assert.equal(resolveChildRef('https://y.com/a.json', 'https://x.com/m.json'), 'https://y.com/a.json');
  // 代理前缀应被剥离，避免同一源重复入库
  assert.equal(
    resolveChildRef('https://ghproxy.net/https://raw.githubusercontent.com/a/b/main/c.json', 'https://x.com/m.json'),
    'https://raw.githubusercontent.com/a/b/main/c.json',
  );
});

test('识别多仓配置', () => {
  assert.equal(isMultiConfig({ urls: [{ url: 'a' }] }), true);
  assert.equal(isMultiConfig({ urls: [] }), false);
  assert.equal(isMultiConfig({ sites: [] }), false);
});
