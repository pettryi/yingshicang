import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

export function ensureDir(dir: string): void {
  mkdirSync(dir, { recursive: true });
}

export function writeJson(file: string, data: unknown): void {
  ensureDir(dirname(file));
  writeFileSync(file, JSON.stringify(data, null, 2) + '\n', 'utf-8');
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
