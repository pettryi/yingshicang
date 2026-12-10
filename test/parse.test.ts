import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseJsonLenient, scanJson, ParseError } from '../src/parse';

test('解析普通 JSON', () => {
  const data = parseJsonLenient('{"sites":[{"key":"a"}]}') as { sites: unknown[] };
  assert.equal(data.sites.length, 1);
});

test('剥离 // 行注释', () => {
  const text = `{
    "spider": "http://x.com/a.jar", // 这是注释
    "sites": [] // 尾注释
  }`;
  const data = parseJsonLenient(text) as { spider: string };
  assert.equal(data.spider, 'http://x.com/a.jar');
});

test('不误伤字符串里的 //', () => {
  const text = '{"api":"https://a.com/api.php/provide/vod/","note":"a // b"}';
  const data = parseJsonLenient(text) as { api: string; note: string };
  assert.equal(data.api, 'https://a.com/api.php/provide/vod/');
  assert.equal(data.note, 'a // b');
});

test('剥离 /* */ 块注释', () => {
  const text = '{"a":1, /* 多行\n注释 */ "b":2}';
  assert.deepEqual(parseJsonLenient(text), { a: 1, b: 2 });
});

test('剥离尾逗号', () => {
  const text = '{"sites":[1,2,3,],"x":{"y":1,},}';
  assert.deepEqual(parseJsonLenient(text), { sites: [1, 2, 3], x: { y: 1 } });
});

test('剥离 BOM', () => {
  const data = parseJsonLenient('\uFEFF{"sites":[]}') as { sites: unknown[] };
  assert.deepEqual(data.sites, []);
});

test('解析 Base64 包裹的 JSON', () => {
  const raw = JSON.stringify({ sites: [{ key: 'k' }] });
  const encoded = Buffer.from(raw, 'utf-8').toString('base64');
  const data = parseJsonLenient(encoded) as { sites: { key: string }[] };
  assert.equal(data.sites[0]!.key, 'k');
});

test('多段 JSON 拼接时取第一段', () => {
  const text = '{"sites":[{"key":"a"}]}\n{"sites":[{"key":"b"}]}';
  const data = parseJsonLenient(text) as { sites: { key: string }[] };
  assert.equal(data.sites[0]!.key, 'a');
});

test('非法控制字符可以容错', () => {
  const text = '{"name":"ab\u0001c"}';
  const data = parseJsonLenient(text) as { name: string };
  assert.ok(data.name.includes('a'));
});

test('字符串内的裸换行按转义处理（不毁掉词）', () => {
  // 真实源里出现过 "优\n酷" 这种手改出来的裸换行
  const text = '{"sites":[{"name":"优\n酷","key":"a"}]}';
  const data = parseJsonLenient(text) as { sites: { name: string }[] };
  assert.equal(data.sites[0]!.name, '优\n酷');
});

test('字符串外的空白不受转义影响', () => {
  const text = '{\n  "sites": [],\n  "x": 1\n}';
  const data = parseJsonLenient(text) as { x: number };
  assert.equal(data.x, 1);
});

test('HTML 页面抛出可读错误', () => {
  assert.throws(() => parseJsonLenient('<html>403</html>'), (err: Error) => {
    assert.ok(err instanceof ParseError);
    assert.match(err.message, /HTML/);
    return true;
  });
});

test('scanJson 在字符串内不做任何替换', () => {
  const text = '"a,]"';
  assert.equal(scanJson(text, { stripTrailingCommas: true }), text);
});
