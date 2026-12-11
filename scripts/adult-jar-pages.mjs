// 把成人单仓里引用的 jar 换成「本仓库自己托管」的副本，默认产出就是镜像版 adult.json。
//
// 为什么换源：上游 jar 仓库随时可能删库（Yoursmile.jar、jihulab 的 XBPQ.jar 都已 404），
// 一旦拉不到，依赖它的站点在影视仓里点开就是没反应。
//
// jar 本体从仓库根的 jar/ 目录复制到 dist/jar/，这样同一份产物在两种发布形态下都能被读到：
//   - Pages 已开：https://<owner>.github.io/<repo>/jar/<file>
//   - Pages 未开：https://raw.githubusercontent.com/<repo>/gh-pages/jar/<file>
// 播放器本来就要先读订阅 JSON，所以 JSON 能拉到的地址，jar 也一定能拉到（同一个 host）。
//
// 同时保留一份 adult-mirror.json，内容与 adult.json 完全一致，照顾已经添加过测试地址的盒子。
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

const distDir = process.argv[2] ?? 'dist';
const jarDir = 'jar';
const indexPath = join(jarDir, 'index.json');

const repo = process.env.GITHUB_REPOSITORY ?? 'pettryi/yingshicang';
const base = (process.env.GITHUB_PAGES_URL ?? `https://raw.githubusercontent.com/${repo}/gh-pages`).replace(/\/+$/, '');

const adultPath = join(distDir, 'adult.json');
if (!existsSync(adultPath) || !existsSync(indexPath)) {
  console.log(`跳过：缺少 ${existsSync(adultPath) ? indexPath : adultPath}`);
  process.exit(0);
}

const index = JSON.parse(readFileSync(indexPath, 'utf-8'));
const entries = Array.isArray(index.entries) ? index.entries : Object.values(index.entries ?? {});
const byUrl = new Map();
const byMd5 = new Map();
for (const entry of entries) {
  if (!entry?.file || !entry.md5) continue;
  if (entry.original) byUrl.set(entry.original.split(';')[0].trim(), entry);
  byMd5.set(String(entry.md5).toLowerCase(), entry);
}

const adult = JSON.parse(readFileSync(adultPath, 'utf-8'));
const copied = new Map();
const used = new Map();
let rewritten = 0;
let skipped = 0;

const sites = (adult.sites ?? []).map((site) => {
  if (typeof site.jar !== 'string' || !site.jar.trim()) return site;
  const parts = site.jar.split(';').map((s) => s.trim());
  const url = parts[0];
  const pin = parts[2]?.toLowerCase();
  const hit = (pin && byMd5.get(pin)) || byUrl.get(url);
  if (!hit) {
    skipped += 1;
    return site;
  }
  const src = join(jarDir, hit.file);
  if (!existsSync(src)) {
    console.log(`::warning::索引有 ${hit.file} 但仓库里没有该文件，保留原地址`);
    skipped += 1;
    return site;
  }
  if (!copied.has(hit.file)) {
    const dest = join(distDir, 'jar', hit.file);
    mkdirSync(join(distDir, 'jar'), { recursive: true });
    copyFileSync(src, dest);
    // 落盘后核对字节数，避免产物里出现半截文件
    if (statSync(dest).size !== statSync(src).size) throw new Error(`复制不完整：${hit.file}`);
    copied.set(hit.file, true);
  }
  used.set(hit.file, (used.get(hit.file) ?? 0) + 1);
  rewritten += 1;
  return { ...site, jar: `${base}/jar/${hit.file};md5;${hit.md5}` };
});

const out = {
  ...adult,
  name: adult.name ?? '成人专区',
  warningText: '站点引用的 jar 由本仓库托管（同一 host，订阅能拉的到 jar 就能拉到）；若上游站点本身失效仍会打不开',
  sites,
};

// 落盘前自检：JSON 可解析、站点数不变、每站有 key
if (sites.length !== (adult.sites ?? []).length) throw new Error('站点数发生变化，拒绝写出');
const missingKey = sites.filter((s) => !s.key);
if (missingKey.length > 0) throw new Error(`${missingKey.length} 个站点缺少 key，拒绝写出`);

const text = JSON.stringify(out, null, 2) + '\n';
JSON.parse(text);
// adult.json 是主产物；adult-mirror.json 保留同一份内容，旧地址不会失效
for (const name of ['adult.json', 'adult-mirror.json']) writeFileSync(join(distDir, name), text);

let bytes = 0;
for (const file of copied.keys()) bytes += statSync(join(jarDir, file)).size;
const digest = createHash('sha256').update(text).digest('hex').slice(0, 12);
console.log(
  `jar 镜像：改写 ${rewritten} 站 / 跳过 ${skipped} 站，托管 ${copied.size} 个 jar（${(bytes / 1048576).toFixed(1)}MB），` +
    `site 数 ${sites.length}，已覆盖 adult.json 与 adult-mirror.json（sha256 ${digest}）`,
);
for (const [file, count] of [...used.entries()].sort((a, b) => b[1] - a[1])) console.log(`  ${String(count).padStart(3)} 站  ${file}`);
