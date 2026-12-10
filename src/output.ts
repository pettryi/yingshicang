import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

export function ensureDir(dir: string): void {
  mkdirSync(dir, { recursive: true });
}

export function writeJson(file: string, data: unknown): void {
  ensureDir(dirname(file));
  writeFileSync(file, JSON.stringify(data, null, 2) + '\n', 'utf-8');
}

export interface AtomicWriteResult {
  ok: boolean;
  error?: string;
  rolledBack?: boolean;
}

/**
 * 原子写：临时文件 → 回读 expect 校验 → 改名覆盖；失败则用 .bak 回滚。
 *
 * 订阅产物一旦写坏（比如进程被 kill 在写一半），客户端拉到的就是残缺 JSON，
 * 比「这次没更新」严重得多，所以宁可保留旧文件并报错。
 */
export function writeJsonAtomic(file: string, data: unknown, expect?: (parsed: unknown) => string | null): AtomicWriteResult {
  ensureDir(dirname(file));
  const tmp = `${file}.tmp`;
  const bak = `${file}.bak`;
  const text = JSON.stringify(data, null, 2) + '\n';

  try {
    // 先留一份已知可用的旧文件，后续任何失败都能还原
    if (existsSync(file)) copyFileSync(file, bak);

    writeFileSync(tmp, text, 'utf-8');

    // expect 校验：回读一次，确认能解析、且结构符合预期
    const parsed = JSON.parse(readFileSync(tmp, 'utf-8')) as unknown;
    const problem = expect ? expect(parsed) : null;
    if (problem) throw new Error(`校验未通过：${problem}`);

    renameSync(tmp, file);
    rmSync(bak, { force: true }); // 成功就清掉备份，别把 .bak 一起发布出去
    return { ok: true };
  } catch (err) {
    try {
      rmSync(tmp, { force: true });
    } catch {
      /* 清理失败不影响回滚 */
    }
    let rolledBack = false;
    if (existsSync(bak)) {
      try {
        copyFileSync(bak, file);
        rolledBack = true;
      } catch {
        /* 回滚也失败就只能如实报错 */
      }
    }
    return { ok: false, error: String((err as Error)?.message ?? err), rolledBack };
  }
}

export function writeText(file: string, text: string): void {
  ensureDir(dirname(file));
  writeFileSync(file, text, 'utf-8');
}

export function readJson<T>(file: string): T | null {
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, 'utf-8')) as T;
  } catch {
    return null;
  }
}

export function resetDir(dir: string): void {
  if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
  ensureDir(dir);
}

/** 产物地址：给了 baseUrl 用绝对地址（影视仓必需），否则退回相对地址 */
export function publicUrl(baseUrl: string, relPath: string): string {
  const clean = relPath.replace(/^\.?\//, '').replace(/\\/g, '/');
  if (!baseUrl) return `./${clean}`;
  return `${baseUrl.replace(/\/+$/, '')}/${clean}`;
}

export function relFrom(dir: string, file: string): string {
  return relative(dir, file).replace(/\\/g, '/');
}

export function outputPath(cwd: string, outputDir: string, ...parts: string[]): string {
  return resolve(cwd, outputDir, ...parts);
}

export function joinPath(...parts: string[]): string {
  return join(...parts);
}
