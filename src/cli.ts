import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve as resolvePath } from 'node:path';
import YAML from 'yaml';
import { build } from './build.js';
import { loadAppConfig, sortSources } from './config.js';
import { createLoader } from './fetch.js';
import { resolveSource } from './resolve.js';
import { parseJsonLenient } from './parse.js';
import { slugify } from './utils.js';

interface ParsedArgs {
  command: string;
  positional: string[];
  flags: Record<string, string | boolean>;
}

function parseArgs(argv: string[]): ParsedArgs {
  const [command = 'build', ...rest] = argv;
  const positional: string[] = [];
  const flags: Record<string, string | boolean> = {};

  for (let i = 0; i < rest.length; i += 1) {
    const token = rest[i]!;
    if (token.startsWith('--')) {
      const key = token.slice(2);
      const next = rest[i + 1];
      if (next === undefined || next.startsWith('--')) {
        flags[key] = true;
      } else {
        flags[key] = next;
        i += 1;
      }
    } else {
      positional.push(token);
    }
  }

  return { command, positional, flags };
}

function str(value: string | boolean | undefined): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

export async function run(argv: string[]): Promise<number> {
  const { command, positional, flags } = parseArgs(argv);
  const cwd = process.cwd();

  switch (command) {
    case 'build':
      return runBuild(
        cwd,
        str(flags.config),
        str(flags['base-url']),
        Boolean(flags['no-jar-check']),
        Boolean(flags['skip-probe']),
      );
    case 'check':
      return runCheck(cwd, str(flags.config));
    case 'list':
      return runList(cwd, str(flags.config));
    case 'add':
      return runAdd(cwd, positional, flags);
    case 'remove':
    case 'rm':
      return runRemove(cwd, positional, flags);
    case 'help':
    case '--help':
    case '-h':
      printHelp();
      return 0;
    default:
      console.error(`未知命令：${command}`);
      printHelp();
      return 1;
  }
}

function printHelp(): void {
  console.log(`
用法：npm run <命令> -- [参数]

  build    抓取 → 去重 → 合并 → 测活 → 生成多仓订阅（默认）
           --config <file>     指定配置文件（默认 sources.yaml）
           --base-url <url>    覆盖多仓子仓地址前缀
           --no-jar-check      跳过 jar 可达性检查（更快）
           --skip-probe        跳过站点测活（只做合并，最快）

  check    只检查每个源是否可达、能否解析，不写产物
  list     列出当前配置里的源
  add      添加源：npm run add -- <url> --name "源名" [--priority 10]
  remove   移除源：npm run remove -- <源名或id或地址>

示例：
  npm run add -- https://example.com/config.json --name 某某接口 --priority 8
  npm run build -- --no-jar-check
`);
}

async function runBuild(
  cwd: string,
  configPath?: string,
  baseUrl?: string,
  skipJarCheck = false,
  skipProbe = false,
): Promise<number> {
  console.log('开始构建订阅源...');
  try {
    const result = await build({
      cwd,
      configPath,
      baseUrl,
      skipJarCheck,
      skipProbe,
      log: (message) => console.log(message),
    });

    const { totals } = result.data;
    console.log('');
    console.log('构建完成');
    console.log(`  配置源：${totals.okSources}/${totals.sources} 可用${totals.cachedSources > 0 ? `（其中 ${totals.cachedSources} 个走的缓存）` : ''}`);
    console.log(`  站点：${totals.rawSites} → ${totals.sites}（去重消除 ${totals.mergedAway}）`);
    console.log(`  直播 ${totals.lives} 条 / 解析 ${totals.parses} 条 / jar ${totals.jars} 个`);
    console.log(`  多仓订阅：${result.multiUrl}`);
    console.log(`  全部合集：${result.allUrl}`);
    console.log(`  报告：${result.reportFile}`);

    if (result.data.prunable.length > 0) {
      console.log(`  提示：${result.data.prunable.map((p) => p.id).join('、')} 连续失败且从未成功，建议移除`);
    }
    if (result.exitCode !== 0) {
      console.error('构建失败：没有任何源可用（或已开启 failOnError）');
    }
    return result.exitCode;
  } catch (err) {
    console.error(`构建出错：${(err as Error)?.message ?? err}`);
    return 1;
  }
}

async function runCheck(cwd: string, configPath?: string): Promise<number> {
  const config = loadAppConfig(cwd, configPath);
  const loader = createLoader(
    {
      timeoutMs: config.options.timeoutMs,
      retries: config.options.retries,
      userAgent: config.options.userAgent,
      cacheDir: resolvePath(cwd, config.cacheDir),
      offlineFallback: config.options.offlineFallback,
      intervalMs: config.options.intervalMs,
    },
    cwd,
  );

  const sources = sortSources(config.sources);
  console.log(`检查 ${sources.length} 个源...\n`);

  let ok = 0;
  for (const source of sources) {
    let label = '失败';
    let detail = '';
    for (const url of source.urls) {
      const started = Date.now();
      try {
        const result = await resolveSource({ id: source.id, name: source.name }, url, loader, {
          maxDepth: config.options.maxDepth,
          maxNodes: config.options.maxNodes,
          warn: () => {},
        });
        if (result.repos.length === 0) {
          detail = result.errors[0]?.error ?? '没有可用配置';
          continue;
        }
        const sites = result.repos.reduce((sum, r) => sum + (r.config.sites?.length ?? 0), 0);
        const kind = result.repos.length > 1 ? `多仓 ${result.repos.length} 个` : '单仓';
        label = '正常';
        detail = `${kind} / ${sites} 个站点 / ${Date.now() - started}ms`;
        ok += 1;
        break;
      } catch (err) {
        detail = String((err as Error)?.message ?? err);
      }
    }
    console.log(`[${label}] ${source.name}  ${detail}`);
  }

  console.log(`\n${ok}/${sources.length} 个源可用`);
  return ok > 0 ? 0 : 1;
}

function runList(cwd: string, configPath?: string): number {
  const config = loadAppConfig(cwd, configPath);
  console.log(`共 ${config.sources.length} 个源：\n`);
  for (const source of config.sources) {
    const flag = source.enabled ? '' : '（已禁用）';
    console.log(`- ${source.name}${flag}  id=${source.id}  priority=${source.priority}`);
    for (const url of source.urls) console.log(`    ${url}`);
  }
  return 0;
}

function configFile(cwd: string, flags: Record<string, string | boolean>): string {
  return resolvePath(cwd, str(flags.config) ?? 'sources.yaml');
}

function runAdd(cwd: string, positional: string[], flags: Record<string, string | boolean>): number {
  const url = positional[0];
  if (!url) {
    console.error('用法：npm run add -- <url> --name "源名" [--priority 10]');
    return 1;
  }

  const file = configFile(cwd, flags);
  if (!existsSync(file)) {
    console.error(`找不到配置文件：${file}`);
    return 1;
  }

  const text = readFileSync(file, 'utf-8');
  const doc = YAML.parseDocument(text);
  const seq = doc.get('sources');

  if (!seq || !(seq instanceof YAML.YAMLSeq)) {
    console.error('sources.yaml 里的 sources 不是列表，无法自动添加，请手动编辑');
    return 1;
  }

  const name = str(flags.name) ?? `源${seq.items.length + 1}`;
  const existing = seq.items
    .map((item) => (item as { toJSON?: () => unknown }).toJSON?.() as Record<string, unknown> | undefined)
    .filter((item): item is Record<string, unknown> => Boolean(item));
  const duplicate = existing.some(
    (item) => String(item.url ?? '') === url || (Array.isArray(item.urls) && item.urls.includes(url)),
  );
  if (duplicate) {
    console.error(`该地址已在清单里：${url}`);
    return 1;
  }

  const entry: Record<string, unknown> = { name, url };
  if (typeof flags.priority === 'string') entry.priority = Number(flags.priority) || 0;
  if (typeof flags.id === 'string') entry.id = slugify(flags.id, seq.items.length);

  seq.add(entry);
  writeFileSync(file, doc.toString(), 'utf-8');
  console.log(`已添加源：${name} → ${url}`);
  console.log('下一步：npm run build');
  return 0;
}

function runRemove(cwd: string, positional: string[], flags: Record<string, string | boolean>): number {
  const target = positional[0];
  if (!target) {
    console.error('用法：npm run remove -- <源名或id或地址>');
    return 1;
  }

  const file = configFile(cwd, flags);
  if (!existsSync(file)) {
    console.error(`找不到配置文件：${file}`);
    return 1;
  }

  const doc = YAML.parseDocument(readFileSync(file, 'utf-8'));
  const seq = doc.get('sources');
  if (!seq || !(seq instanceof YAML.YAMLSeq)) {
    console.error('sources.yaml 里的 sources 不是列表');
    return 1;
  }

  let removed = 0;
  for (let i = seq.items.length - 1; i >= 0; i -= 1) {
    const item = (seq.items[i] as { toJSON?: () => unknown }).toJSON?.() as Record<string, unknown> | undefined;
    if (!item) continue;
    const urls = [item.url, ...(Array.isArray(item.urls) ? item.urls : [])].filter(Boolean).map(String);
    const id = String(item.id ?? '');
    const name = String(item.name ?? '');
    if (name === target || id === target || urls.includes(target)) {
      seq.items.splice(i, 1);
      removed += 1;
    }
  }

  if (removed === 0) {
    console.error(`没有找到匹配的源：${target}`);
    return 1;
  }

  writeFileSync(file, doc.toString(), 'utf-8');
  console.log(`已移除 ${removed} 个源：${target}`);
  return 0;
}

export { parseJsonLenient };
