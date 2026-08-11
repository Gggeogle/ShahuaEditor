import path from 'node:path';
import fs from 'node:fs';

export function ensureAbsolutePath(input: string): string {
  return path.resolve(String(input).trim());
}

/** 将用户提供的路径解析为项目根目录内的绝对路径，越界时抛错。 */
export function resolveWithinRoot(root: string, userPath: string): string {
  const base = path.resolve(root);
  const target = path.isAbsolute(userPath) ? path.resolve(userPath) : path.resolve(base, userPath);
  const relative = path.relative(base, target);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error(`路径越界：${userPath} 不在项目根目录内。`);
  }
  return target;
}

export function assertProjectRoot(input: string): string {
  const root = ensureAbsolutePath(input);
  let stat: fs.Stats;
  try {
    stat = fs.statSync(root);
  } catch {
    throw new Error(`目录不存在：${root}`);
  }
  if (!stat.isDirectory()) throw new Error(`不是目录：${root}`);
  return root;
}
