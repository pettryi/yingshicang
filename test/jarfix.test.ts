import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyJarFix, dexClassesFromZip, planJarFix, type JarIndexFile } from '../src/jarfix';

/** 造一个最小可解析的 zip（store，不压缩），只为验证 zip/dex 解析路径 */
function makeZip(entries: { name: string; data: Buffer }[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf-8');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8); // store
    local.writeUInt32LE(0, 10);
    local.writeUInt32LE(0, 14);
    local.writeUInt32LE(entry.data.length, 18);
    local.writeUInt32LE(entry.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, name, entry.data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt32LE(0, 12);
    central.writeUInt32LE(0, 16);
    central.writeUInt32LE(entry.data.length, 20);
    central.writeUInt32LE(entry.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);

    offset += 30 + name.length + entry.data.length;
  }
  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, eocd]);
}

/** dex 真假无所谓，只要里面有类描述符字符串就能被扫到 */
function fakeDex(classes: string[]): Buffer {
  const strings = classes.flatMap((cls) => [`Lcom/github/catvod/spider/${cls};`, `Lcom/github/catvod/spider/${cls}$Inner;`]);
  return Buffer.concat([Buffer.from('dex\n035\0', 'latin1'), Buffer.from(strings.join('\0'), 'latin1')]);
}

test('dex 类名提取：能从 zip 里读出 spider 类，内部类折叠到宿主类', () => {
  const zip = makeZip([{ name: 'classes.dex', data: fakeDex(['XBPQ', 'AppYs']) }]);
  const classes = dexClassesFromZip(zip);
  assert.deepEqual(classes, ['AppYs', 'XBPQ']);
});

test('dex 类名提取：不是 zip 返回 null，缺 classes.dex 返回 null', () => {
  assert.equal(dexClassesFromZip(Buffer.from('not a zip at all')), null);
  assert.equal(dexClassesFromZip(makeZip([{ name: 'readme.txt', data: Buffer.from('hi') }])), null);
});

const index = (entries: JarIndexFile['entries']): JarIndexFile => ({ updatedAt: '', entries });

test('死 jar 替换：换成 dex 里真带该类的可达 jar，并带上新 md5', () => {
  const plan = planJarFix(
    [
      { key: 'k1', name: '某站', api: 'csp_XBPQ', jar: 'https://dead.example.com/a.jar' },
      { key: 'k2', name: '正常站', api: 'csp_XBPQ', jar: 'https://ok.example.com/a.jar;md5;abc' },
    ],
    index({
      'https://dead.example.com/a.jar': { url: 'https://dead.example.com/a.jar', ok: false, classes: [], error: 'HTTP 404' },
      'https://ok.example.com/a.jar': { url: 'https://ok.example.com/a.jar', ok: true, md5: 'aaa', bytes: 900, classes: ['XBPQ'] },
      'https://ok.example.com/b.jar': { url: 'https://ok.example.com/b.jar', ok: true, md5: 'bbb', bytes: 500, classes: ['XBPQ', 'YsV2'] },
    }),
  );

  assert.equal(plan.replacements.length, 1);
  assert.equal(plan.replacements[0]!.key, 'k1');
  // 候选优先「被更多站点依赖的活 jar」（兼容性更可信），其次才是体积小的
  assert.equal(plan.replacements[0]!.to, 'https://ok.example.com/a.jar');
  assert.equal(plan.replacements[0]!.md5, 'aaa');
  assert.equal(plan.alive, 1);
  assert.equal(plan.dead, 1);

  const fixed = applyJarFix({ key: 'k1', name: '某站', api: 'csp_XBPQ', jar: 'https://dead.example.com/a.jar' }, plan.replacements[0]);
  assert.equal(fixed.jar, 'https://ok.example.com/a.jar;md5;aaa');
});

test('死 jar 替换：没有替代 jar 时留在 unresolved，不动配置', () => {
  const plan = planJarFix(
    [{ key: 'k1', name: '某站', api: 'csp_没人有的类', jar: 'https://dead.example.com/a.jar' }],
    index({
      'https://dead.example.com/a.jar': { url: 'https://dead.example.com/a.jar', ok: false, classes: [], error: 'timeout' },
      'https://ok.example.com/b.jar': { url: 'https://ok.example.com/b.jar', ok: true, md5: 'bbb', bytes: 500, classes: ['XBPQ'] },
    }),
  );
  assert.equal(plan.replacements.length, 0);
  assert.equal(plan.unresolved.length, 1);
  assert.match(plan.unresolved[0]!.reason, /没有替代 jar 含 没人有的类/);
});

test('死 jar 替换：js/py 型 api 不依赖 jar，直接放过不替换', () => {
  const plan = planJarFix(
    [{ key: 'k1', name: 'js 站', api: './js/drpy.js', jar: 'https://dead.example.com/a.jar' }],
    index({ 'https://dead.example.com/a.jar': { url: 'https://dead.example.com/a.jar', ok: false, classes: [] } }),
  );
  assert.equal(plan.replacements.length, 0);
  assert.equal(plan.unresolved.length, 0);
});

test('死 jar 替换：同一死 jar 多站点共享同一个替代品（保持确定性）', () => {
  const plan = planJarFix(
    [
      { key: 'k1', name: 'A', api: 'csp_XBPQ', jar: 'https://dead.example.com/a.jar' },
      { key: 'k2', name: 'B', api: 'csp_XBPQ', jar: 'https://dead.example.com/a.jar;md5;old' },
    ],
    index({
      'https://dead.example.com/a.jar': { url: 'https://dead.example.com/a.jar', ok: false, classes: [] },
      'https://ok.example.com/b.jar': { url: 'https://ok.example.com/b.jar', ok: true, md5: 'bbb', bytes: 500, classes: ['XBPQ'] },
    }),
  );
  assert.equal(plan.replacements.length, 2);
  assert.ok(plan.replacements.every((r) => r.to === 'https://ok.example.com/b.jar' && r.md5 === 'bbb'));
});

test('http→https 升级：能下载但只有明文 http 的 jar 换成同一文件的 https 版本', () => {
  const plan = planJarFix(
    [{ key: 'k1', name: '明文站', api: 'csp_XBPQ', jar: 'http://plain.example.com/a.jar' }],
    index({
      'http://plain.example.com/a.jar': {
        url: 'http://plain.example.com/a.jar',
        ok: true,
        md5: 'ccc',
        bytes: 700,
        classes: ['XBPQ'],
        resolvedUrl: 'https://plain.example.com/a.jar',
      },
    }),
  );
  assert.equal(plan.replacements.length, 1);
  assert.equal(plan.replacements[0]!.kind, 'http-upgrade');
  assert.equal(plan.replacements[0]!.to, 'https://plain.example.com/a.jar');
  assert.equal(
    applyJarFix({ key: 'k1', api: 'csp_XBPQ', jar: 'http://plain.example.com/a.jar' }, plan.replacements[0]).jar,
    'https://plain.example.com/a.jar;md5;ccc',
  );

  // https 也不通（只有原 http 通道成功）时不动
  const keep = planJarFix(
    [{ key: 'k1', name: '明文站', api: 'csp_XBPQ', jar: 'http://plain.example.com/b.jar' }],
    index({
      'http://plain.example.com/b.jar': {
        url: 'http://plain.example.com/b.jar',
        ok: true,
        md5: 'ddd',
        bytes: 700,
        classes: ['XBPQ'],
        resolvedUrl: 'http://plain.example.com/b.jar',
      },
    }),
  );
  assert.equal(keep.replacements.length, 0);
});

test('大小写兜底：唯一命中时连 api 大小写一起对齐', () => {
  const plan = planJarFix(
    [{ key: 'k1', name: '小写站', api: 'csp_xBPQ', jar: 'https://dead.example.com/a.jar' }],
    index({
      'https://dead.example.com/a.jar': { url: 'https://dead.example.com/a.jar', ok: false, classes: [], error: 'HTTP 404' },
      'https://ok.example.com/b.jar': { url: 'https://ok.example.com/b.jar', ok: true, md5: 'bbb', bytes: 500, classes: ['XBPQ'] },
    }),
  );
  assert.equal(plan.replacements.length, 1);
  assert.equal(plan.replacements[0]!.kind, 'dead-jar-case');
  assert.equal(plan.replacements[0]!.cls, 'XBPQ');
  assert.equal(plan.replacements[0]!.apiTo, 'csp_XBPQ');

  const fixed = applyJarFix(
    { key: 'k1', name: '小写站', api: 'csp_xBPQ', jar: 'https://dead.example.com/a.jar' },
    plan.replacements[0],
  );
  assert.equal(fixed.api, 'csp_XBPQ');
  assert.equal(fixed.jar, 'https://ok.example.com/b.jar;md5;bbb');
});

test('大小写兜底：两个 jar 都有同名类（有歧义）时不采用，保持 unresolved', () => {
  const plan = planJarFix(
    [{ key: 'k1', name: '小写站', api: 'csp_xBPQ', jar: 'https://dead.example.com/a.jar' }],
    index({
      'https://dead.example.com/a.jar': { url: 'https://dead.example.com/a.jar', ok: false, classes: [] },
      'https://ok.example.com/b.jar': { url: 'https://ok.example.com/b.jar', ok: true, md5: 'bbb', bytes: 500, classes: ['XBPQ'] },
      'https://ok.example.com/c.jar': { url: 'https://ok.example.com/c.jar', ok: true, md5: 'ccc', bytes: 600, classes: ['XBPQ', 'Other'] },
    }),
  );
  assert.equal(plan.replacements.length, 0);
  assert.equal(plan.unresolved.length, 1);
});
