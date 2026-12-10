import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createProbeContext, probeSite, probeSites } from '../src/probe';

const ALIVE_JSON = JSON.stringify({ class: [{ 1: '电影' }], list: [{ vod_id: 1, vod_name: '测试片' }] });
const EMPTY_JSON = JSON.stringify({ class: [], list: [] });

async function startServer(): Promise<{ server: Server; base: string }> {
  const server = createServer((req, res) => {
    const url = req.url ?? '/';
    if (url.startsWith('/ok')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(ALIVE_JSON);
      return;
    }
    if (url.startsWith('/empty')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(EMPTY_JSON);
      return;
    }
    if (url.startsWith('/xml')) {
      res.writeHead(200, { 'Content-Type': 'text/xml' });
      res.end('<?xml version="1.0"?><rss><list page="1"><video><id>1</id></video></list></rss>');
      return;
    }
    if (url.startsWith('/html')) {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('<html><body>访问受限，请完成安全验证</body></html>');
      return;
    }
    if (url.startsWith('/forbidden')) {
      res.writeHead(403);
      res.end('forbidden');
      return;
    }
    if (url.startsWith('/gone')) {
      res.writeHead(410);
      res.end('gone');
      return;
    }
    if (url.startsWith('/slow')) {
      // 永不响应，触发超时
      return;
    }
    res.writeHead(404);
    res.end('not found');
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return { server, base: `http://127.0.0.1:${port}` };
}

test('测活三态：200 有数据 alive，空结果 alive+empty', async () => {
  const { server, base } = await startServer();
  try {
    const ctx = createProbeContext({ timeoutMs: 2000, retryDead: 0, allowPrivate: true }, async () => {});
    const alive = await probeSite({ type: 1, api: `${base}/ok` }, ctx);
    assert.equal(alive.state, 'alive');
    assert.equal(alive.empty, false);

    const empty = await probeSite({ type: 1, api: `${base}/empty` }, ctx);
    assert.equal(empty.state, 'alive');
    assert.equal(empty.empty, true);
  } finally {
    server.close();
  }
});

test('测活三态：XML 接口 alive', async () => {
  const { server, base } = await startServer();
  try {
    const ctx = createProbeContext({ timeoutMs: 2000, retryDead: 0, allowPrivate: true }, async () => {});
    const result = await probeSite({ type: 0, api: `${base}/xml` }, ctx);
    assert.equal(result.state, 'alive');
  } finally {
    server.close();
  }
});

test('测活三态：404/410 判 dead，403 与人机验证归 uncertain', async () => {
  const { server, base } = await startServer();
  try {
    const ctx = createProbeContext({ timeoutMs: 2000, retryDead: 0, allowPrivate: true }, async () => {});
    assert.equal((await probeSite({ type: 1, api: `${base}/nothere` }, ctx)).state, 'dead');
    assert.equal((await probeSite({ type: 1, api: `${base}/gone` }, ctx)).state, 'dead');
    assert.equal((await probeSite({ type: 1, api: `${base}/forbidden` }, ctx)).state, 'uncertain');
    assert.equal((await probeSite({ type: 1, api: `${base}/html` }, ctx)).state, 'uncertain');
  } finally {
    server.close();
  }
});

test('测活三态：超时归 uncertain，不判死', async () => {
  const { server, base } = await startServer();
  try {
    const ctx = createProbeContext({ timeoutMs: 300, retryDead: 0, allowPrivate: true }, async () => {});
    const result = await probeSite({ type: 1, api: `${base}/slow` }, ctx);
    assert.equal(result.state, 'uncertain');
  } finally {
    server.close();
  }
});

test('死站同轮复探：复探不是 dead 就降级为 uncertain', async () => {
  let hits = 0;
  const server = createServer((req, res) => {
    hits += 1;
    // 首轮两次请求都 404，把站点判死后复探时恢复 200，模拟抖动（同轮最多 2 次请求）
    if (hits <= 2) {
      res.writeHead(404);
      res.end('not found');
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(ALIVE_JSON);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;

  try {
    const ctx = createProbeContext({ timeoutMs: 2000, retryDead: 1, retryDelayMs: 0, allowPrivate: true }, async () => {});
    const result = await probeSite({ type: 1, api: `http://127.0.0.1:${port}/x` }, ctx);
    assert.equal(result.state, 'uncertain');
    assert.match(result.reason, /复探/);
  } finally {
    server.close();
  }
});

test('并发批量测活返回每个 key 的结果', async () => {
  const { server, base } = await startServer();
  try {
    const ctx = createProbeContext({ timeoutMs: 2000, retryDead: 0, allowPrivate: true }, async () => {});
    const results = await probeSites(
      [
        { key: 'a', site: { type: 1, api: `${base}/ok` } },
        { key: 'b', site: { type: 1, api: `${base}/nothere` } },
        { key: 'c', site: { type: 3, api: 'csp_AppYsV2' } },
      ],
      ctx,
      3,
    );
    assert.equal(results.get('a')!.state, 'alive');
    assert.equal(results.get('b')!.state, 'dead');
    assert.equal(results.get('c')!.state, 'uncertain');
  } finally {
    server.close();
  }
});
