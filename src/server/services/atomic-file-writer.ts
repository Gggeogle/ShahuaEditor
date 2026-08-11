import fs from 'node:fs/promises';
import path from 'node:path';

export async function ensureDir(dir: string): Promise<void> {
  await fs.mkdir(dir, { recursive: true });
}

/**
 * 原子写入：先写临时文件并 fsync，再重命名替换正式文件。
 * 程序异常时不会留下半截 JSON。
 */
export async function writeFileAtomic(filePath: string, content: string): Promise<void> {
  await ensureDir(path.dirname(filePath));
  const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  try {
    await fs.writeFile(tmpPath, content, { encoding: 'utf8', flag: 'w' });
    const handle = await fs.open(tmpPath, 'r+');
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
    await fs.rename(tmpPath, filePath);
  } catch (error) {
    await fs.rm(tmpPath, { force: true }).catch(() => undefined);
    throw error;
  }
}

export async function readJsonFile<T>(filePath: string): Promise<T> {
  const raw = (await fs.readFile(filePath, 'utf8')).replace(/^\uFEFF/, '');
  return JSON.parse(raw) as T;
}
