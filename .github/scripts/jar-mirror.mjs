/**
 * 把订阅里引用的外部 jar 镜像到本仓库（jar/ 目录）。
 *
 * 为什么要放在 Actions 里跑：jar 是二进制，本地连接器只能写文本文件，
 * 只有 CI 里才有 git 和稳定的外网，所以镜像动作必须在这里完成。
 *
 * 支持多套配置源，用 CONFIG_SETS 选择：
 *   main  = 主仓 all.json（不含成人站）
 *   adult = 成人单仓 adult.json（单独发布，不进多仓）
 *
 * 去重分两层：
 *   1) URL 层：把 ghproxy / jsDelivr 等代理地址归一成 raw 地址，同一文件只算一次
 *   2) 内容层：下载后按 md5 合并，多个源地址指向同一份内容时只存一个文件，
 *      其余地址记进该条目的 aliases，改写配置时仍能查到对应关系
 *
 * 安全约束：
 *  - 只镜像「能下载到且是合法 zip」的 jar，拿不到的直接跳过并记进 index.json 的 failed
 *  - 允许 .png 之类改名的 jar（成人源里全局 spider 就是 .png），只按 zip 魔数判定
 *  - 文件名带 md5 前 8 位，内容变了不会被旧文件覆盖
 *  - 记录原地址、md5、sha256、字节数、来源集合，便于改写配置时决定要不要加 ;md5;
 *  - 已存在且 md5 相同的文件不重复下载
 */
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';

const PRESETS = {
  main: [
    'https://pettryi.github.io/yingshicang/all.json',
    'https://raw.githubusercontent.com/pettryi/yingshicang/gh-pages/all.json',
    'https://cdn.jsdelivr.net/gh/pettryi/yingshicang@gh-pages/all.json',
  ],
  adult: [
    'https://cdn.jsdelivr.net/gh/pettryi/tvbox-subscribe-adult@gh-pages/adult.json',
    'https://fastly.jsdelivr.net/gh/pettryi/tvbox-subscribe-adult@gh-pages/adult.json',
    'https://raw.githubusercontent.com/pettryi/tvbox-subscribe-adult/gh-pages/adult.json',
    'https://raw.githubusercontent.com/pettryi/tvbox-subscribe-adult/main/adult.json',
  ],
};

const CONFIG_SETS = (process.env.CONFIG_SETS ?? 'main')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
const EXTRA_CONFIGS = (process.env.CONFIGS ?? '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
const LIMIT = Number(process.env.LIMIT ?? '0') || 0;
const JAR_DIR = 'jar';
const INDEX_FILE = `${JAR_DIR}/index.json`;
const REPO = process.env.GITHUB_REPOSITORY ?? 'pettryi/yingshicang';
const REF = process.env.GITHUB_REF_NAME ?? 'main';
const MAX_BYTES = 12 * 1024 * 1024;

/** 代理地址归一成 raw，避免同一个文件被当成多个 */
function rawOf(url) {
  const proxied = url.match(/^https?:\/\/[^/]*gh-?proxy[^/]*\/(https?:\/\/.+)$/i);
  if (proxied) return proxied[1];
  const jsd = url.match(/^https?:\/\/[a-z.]*jsdelivr\.net\/gh\/([^@]+)@([^/]+)\/(.+)$/i);
  if (jsd) return `https://raw.githubusercontent.com/${jsd[1]}/${jsd[2]}/${jsd[3]}`;
  return url;
}

function candidates(url) {
  const out = [{ url, tag: 'direct' }];
  const raw = rawOf(url);
  if (raw !== url) out.push({ url: raw, tag: 'raw' });
  const m = raw.match(/^https?:\/\/raw\.githubusercontent\.com\/([^/]+)\/([^/]+)\/([^/]+)\/(.+)$/i);
  if (m) {
    out.push({ url: `https://cdn.jsdelivr.net/gh/${m[1]}/${m[2]}@${m[3]}/${m[4]}`, tag: 'jsdelivr' });
    out.push({ url: `https://ghproxy.net/${raw}`, tag: 'ghproxy' });
    out.push({ url: `https://gh-proxy.com/${raw}`, tag: 'gh-proxy' });
  }
  if (url.startsWith('http://')) out.push({ url: url.replace('http://', 'https://'), tag: 'https' });
  return out;
}

function splitJar(field) {
  const parts = String(field ?? '').split(';');
  const url = (parts[0] ?? '').trim();
  const pin = parts.find((p) => /^md5;/i.test(p.trim()));
  return { url, pin: pin ? pin.trim().slice(4) : '' };
}

function safeName(url, md5) {
  const base = decodeURIComponent(url.split('?')[0].split('/').pop() ?? 'spider.jar').replace(/[^\w.\-\u4e00-\u9fa5]/g, '_');
  const stem = base.replace(/\.(jar|zip|png|jpg|jpeg|gif|webp)$/i, '') || 'spider';
  return `${stem}-${md5.slice(0, 8)}.jar`;
}

/** 明显的非二进制配置，别浪费请求 */
function plausibleBinary(url) {
  const path = url.split('?')[0];
  return !/\.(json|js|mjs|py|txt|html?|css|xml|yaml|yml)$/i.test(path);
}

async function fetchConfig(setName) {
  const list = EXTRA_CONFIGS.length > 0 ? EXTRA_CONFIGS : PRESETS[setName] ?? [];
  let last = 'no candidate';
  for (const url of list) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const res = await fetch(url, {
          signal: AbortSignal.timeout(45000),
          headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json,*/*' },
          redirect: 'follow',
        });
        if (res.status !== 200) {
          last = `HTTP ${res.status}`;
          continue;
        }
        const text = await res.text();
        const cfg = JSON.parse(text);
        const n = Array.isArray(cfg.sites) ? cfg.sites.length : 0;
        if (n === 0) {
          last = 'sites 为空';
          continue;
        }
        console.log(`配置源 ${setName} 拉取成功：${url}（${n} 站）`);
        return { cfg, url };
      } catch (err) {
        last = String(err?.message ?? err).slice(0, 80);
      }
    }
  }
  throw new Error(`配置源 ${setName} 全部失败：${last}`);
}

async function download(url) {
  let last = '';
  for (const c of candidates(url)) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const res = await fetch(c.url, {
          signal: AbortSignal.timeout(30000),
          headers: { 'User-Agent': 'Mozilla/5.0', Accept: '*/*' },
          redirect: 'follow',
        });
        const buf = Buffer.from(await res.arrayBuffer());
        if (res.status === 200 && buf.length > 4 && buf.readUInt32LE(0) === 0x04034b50) {
          if (buf.length > MAX_BYTES) return { ok: false, error: `超过 ${(MAX_BYTES / 1048576).toFixed(0)}MB（${(buf.length / 1048576).toFixed(1)}MB）`, via: 'none' };
          return { ok: true, buf, via: c.tag };
        }
        last = `HTTP ${res.status} / ${buf.length}B`;
      } catch (err) {
        last = String(err?.message ?? err).slice(0, 100);
      }
    }
  }
  return { ok: false, error: last, via: 'none' };
}

async function main() {
  // 1) 收集所有配置源里的 jar 引用
  const usage = new Map();
  for (const setName of CONFIG_SETS) {
    const { cfg } = await fetchConfig(setName);
    const sites = Array.isArray(cfg.sites) ? cfg.sites : [];

    const add = (field, siteName) => {
      const { url, pin } = splitJar(field);
      if (!/^https?:\/\//i.test(url)) return;
      if (!plausibleBinary(url)) return;
      const key = rawOf(url);
      const item = usage.get(key) ?? { key, url, urls: new Set(), sites: new Set(), pin: '', sets: new Set() };
      item.urls.add(url);
      item.sets.add(setName);
      if (siteName && !item.sites.has(siteName)) item.sites.add(siteName);
      if (pin && !item.pin) item.pin = pin;
      usage.set(key, item);
    };

    for (const site of sites) {
      if (Number(site.type ?? 0) !== 3) continue;
      add(site.jar, `${setName}:${String(site.name ?? '')}`);
    }
    if (cfg.spider) add(cfg.spider, `${setName}:（全局 spider）`);
    console.log(`  ${setName}: type3 站点 ${sites.filter((s) => Number(s.type ?? 0) === 3).length} 个`);
  }

  const targets = Array.from(usage.values()).sort((a, b) => b.sites.size - a.sites.size);
  const picked = LIMIT > 0 ? targets.slice(0, LIMIT) : targets;
  console.log(`\nURL 去重后 jar ${targets.length} 个，本次处理 ${picked.length} 个`);

  // 2) 读旧索引，建 URL 与 md5 两个索引，便于增量与内容级合并
  await mkdir(JAR_DIR, { recursive: true });
  const index = existsSync(INDEX_FILE)
    ? JSON.parse(await readFile(INDEX_FILE, 'utf-8'))
    : { generatedAt: '', entries: [], failed: [] };
  index.entries ??= [];
  index.failed ??= [];

  const byOriginal = new Map();
  const byMd5 = new Map();
  for (const e of index.entries) {
    if (!Array.isArray(e.sets) || e.sets.length === 0) e.sets = ['main']; // 旧索引没有 sets，按主仓回填
    for (const u of [e.original, ...(e.aliases ?? [])]) if (u) byOriginal.set(rawOf(u), e);
    if (e.md5) byMd5.set(e.md5, e);
  }
  const failed = new Map((index.failed ?? []).map((f) => [f.original, f]));

  let added = 0;
  let merged = 0;
  let skipped = 0;

  for (const item of picked) {
    const known = byOriginal.get(item.key);
    if (known && existsSync(`${JAR_DIR}/${known.file}`)) {
      known.sets = Array.from(new Set([...(known.sets ?? ['main']), ...item.sets]));
      known.sites = Math.max(known.sites ?? 0, item.sites.size);
      for (const u of item.urls) if (!known.aliases?.includes(u)) (known.aliases ??= []).push(u);
      skipped += 1;
      continue;
    }

    const got = await download(item.url);
    if (!got.ok) {
      failed.set(item.key, { original: item.url, error: got.error, sites: item.sites.size, sets: Array.from(item.sets) });
      console.log(`  ✗ ${item.sites.size} 站 ${got.error} ${item.url.slice(0, 78)}`);
      continue;
    }

    const md5 = createHash('md5').update(got.buf).digest('hex');
    const dup = byMd5.get(md5);
    if (dup) {
      // 内容与已有镜像完全一致：不再写第二份文件，只记别名
      for (const u of item.urls) if (u !== dup.original && !dup.aliases?.includes(u)) (dup.aliases ??= []).push(u);
      dup.sets = Array.from(new Set([...(dup.sets ?? ['main']), ...item.sets]));
      dup.sites = Math.max(dup.sites ?? 0, item.sites.size);
      byOriginal.set(item.key, dup);
      failed.delete(item.key);
      merged += 1;
      console.log(`  = ${item.sites.size} 站 md5 命中 ${dup.file}（合并 ${item.url.slice(0, 60)}）`);
      continue;
    }

    const sha256 = createHash('sha256').update(got.buf).digest('hex');
    const file = safeName(item.url, md5);
    await writeFile(`${JAR_DIR}/${file}`, got.buf);
    const entry = {
      original: item.url,
      aliases: Array.from(item.urls).filter((u) => u !== item.url),
      file,
      raw: `https://raw.githubusercontent.com/${REPO}/${REF}/${JAR_DIR}/${file}`,
      md5,
      sha256,
      bytes: got.buf.length,
      sites: item.sites.size,
      sets: Array.from(item.sets),
      pin: item.pin,
      via: got.via,
      fetchedAt: new Date().toISOString(),
    };
    index.entries.push(entry);
    byOriginal.set(item.key, entry);
    byMd5.set(md5, entry);
    failed.delete(item.key);
    added += 1;
    console.log(`  ✓ ${item.sites.size} 站 ${(got.buf.length / 1024).toFixed(0)}KB ${file}`);
  }

  const payload = {
    generatedAt: new Date().toISOString(),
    note: '镜像自公开配置引用的第三方 jar，仅作可达性兜底；版权归原作者',
    sets: CONFIG_SETS,
    entries: index.entries.sort((a, b) => (b.sites ?? 0) - (a.sites ?? 0)),
    failed: Array.from(failed.values()).sort((a, b) => (b.sites ?? 0) - (a.sites ?? 0)),
  };
  await writeFile(INDEX_FILE, `${JSON.stringify(payload, null, 2)}\n`);
  console.log(
    `\n新增 ${added}，内容合并 ${merged}，已存在跳过 ${skipped}；累计 ${payload.entries.length} 个可用镜像，${payload.failed.length} 个抓不到`,
  );
}

await main();