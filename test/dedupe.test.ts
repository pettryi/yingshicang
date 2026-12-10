import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  dedupeSites,
  ensureUniqueKeys,
  fingerprintApiExt,
  fingerprintKeyApi,
  type SiteEntry,
} from '../src/dedupe';

function entry(site: Record<string, unknown>, repoName = '仓1', order = 0): SiteEntry {
  return {
    site: site as never,
    repoName,
    sourceId: repoName,
    order,
    origin: 'x',
  };
}

test('key+api 相同的站点合并', () => {
  const result = dedupeSites([
    entry({ key: 'a', name: '甲', api: 'http://a.com/vod/' }),
    entry({ key: 'a', name: '甲(镜像)', api: 'http://a.com/vod' }, '仓2', 1),
  ]);
  assert.equal(result.sites.length, 1);
  assert.equal(result.mergedAway, 1);
  assert.equal(result.sites[0]!.site.name, '甲');
});

test('key 被改过但 api+ext 相同的站点也能合并', () => {
  const a = { key: 'a1', name: '甲', type: 3, api: 'csp_X', ext: { siteId: '1' } };
  const b = { key: 'zz', name: '甲转抄', type: 3, api: 'csp_X', ext: '{"siteId":"1"}' };

  assert.notEqual(fingerprintKeyApi(a as never), fingerprintKeyApi(b as never));
  assert.equal(fingerprintApiExt(a as never), fingerprintApiExt(b as never));

  const result = dedupeSites([entry(a), entry(b, '仓2', 1)]);
  assert.equal(result.sites.length, 1);
});

test('ext 键顺序不同视为相同', () => {
  const a = { key: 'k', api: 'csp_Y', ext: { a: 1, b: 2 } };
  const b = { key: 'k', api: 'csp_Y', ext: { b: 2, a: 1 } };
  assert.equal(fingerprintApiExt(a as never), fingerprintApiExt(b as never));
});

test('api 不同则不合并且记录冲突', () => {
  const result = dedupeSites([
    entry({ key: 'dup', name: '甲', api: 'http://a.com/vod/' }),
    entry({ key: 'dup', name: '乙', api: 'http://b.com/vod/' }, '仓2', 1),
  ]);
  assert.equal(result.sites.length, 2);

  const keys = result.sites.map((e) => e.site.key);
  assert.deepEqual(keys, ['dup', 'dup']);

  const unique = ensureUniqueKeys(result.sites);
  assert.deepEqual(unique.sites.map((e) => e.site.key), ['dup', 'dup_2']);
  assert.equal(unique.renamed.length, 1);
});

test('合并时用高优先级源的字段填充缺失项', () => {
  const result = dedupeSites([
    entry({ key: 'a', name: '甲', api: 'http://a.com/vod/', searchable: 1 }),
    entry({ key: 'a', name: '甲', api: 'http://a.com/vod/', quickSearch: 1, filterable: 1 }, '仓2', 1),
  ]);
  const site = result.sites[0]!.site;
  assert.equal(site.searchable, 1);
  assert.equal(site.quickSearch, 1);
  assert.equal(site.filterable, 1);
});

test('缺 key 的站点会生成稳定 key', () => {
  const sites = [entry({ name: '无key站', api: 'http://a.com/vod/' })];
  const first = ensureUniqueKeys(sites).sites[0]!.site.key;
  const second = ensureUniqueKeys(sites).sites[0]!.site.key;
  assert.ok(first);
  assert.equal(first, second);
});

test('key 冲突 drop 模式丢弃后来的', () => {
  const sites = [
    entry({ key: 'dup', name: '甲', api: 'http://a.com/' }),
    entry({ key: 'dup', name: '乙', api: 'http://b.com/' }, '仓2', 1),
  ];
  const result = ensureUniqueKeys(sites, 'drop');
  assert.equal(result.sites.length, 1);
  assert.equal(result.dropped, 1);
});

test('空指纹的站点不会被错误合并', () => {
  const result = dedupeSites([entry({ name: '甲' }), entry({ name: '甲' }, '仓2', 1)]);
  assert.equal(result.sites.length, 2);
});
