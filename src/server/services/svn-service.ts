import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { TextDecoder } from 'node:util';
import iconv from 'iconv-lite';
import { assertSafeSvnArgs, sanitizeCommitMessage } from '../security/command-guard';
import { resolveWithinRoot } from '../security/path-guard';
import type { SvnCommandResult, SvnInfo, SvnStatusEntry } from '../../shared/models/project';
import { describeSvnError } from '../../shared/utils/svn';

/**
 * Windows 上的 svn 按系统代码页（如中文系统为 GBK）输出文本。
 * Node 默认按 UTF-8 解码会得到乱码，这里先严格按 UTF-8 尝试，
 * 失败（含非法字节序列）再回退到 GBK。
 */
export function decodeSvnOutput(buffer: Buffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    // Node 内置 TextDecoder 的 gbk 解码有丢字符 bug，这里用 iconv-lite
    return iconv.decode(buffer, 'gbk');
  }
}

const STATUS_TEXT: Record<string, string> = {
  M: '已修改',
  A: '新增',
  D: '已删除',
  '!': '缺失',
  C: '冲突',
  '?': '未版本控制',
  I: '已忽略',
  '~': '类型变更',
  ' ': '正常'
};

function runCommand(bin: string, args: string[], cwd: string): Promise<SvnCommandResult> {
  return new Promise(resolve => {
    const child = spawn(bin, assertSafeSvnArgs(args), {
      cwd,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', chunk => { stdout += decodeSvnOutput(chunk as Buffer); });
    child.stderr.on('data', chunk => { stderr += decodeSvnOutput(chunk as Buffer); });
    child.on('error', error => {
      resolve({ ok: false, code: null, stdout: '', stderr: String(error.message) });
    });
    child.on('close', code => {
      resolve({ ok: code === 0, code, stdout, stderr });
    });
  });
}

/** 定位 svn 可执行文件：优先显式路径，其次 PATH，最后常见安装目录。 */
function resolveSvnExecutable(): string {
  if (process.env.SVN_BIN && fs.existsSync(process.env.SVN_BIN)) return process.env.SVN_BIN;
  const candidates = [
    'C:\\Program Files\\SlikSvn\\bin\\svn.exe',
    'C:\\Program Files\\TortoiseSVN\\bin\\svn.exe',
    'C:\\Program Files (x86)\\TortoiseSVN\\bin\\svn.exe'
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return 'svn';
}

type Runner = (args: string[], cwd: string) => Promise<SvnCommandResult>;

const runWithBin = (bin: string): Runner => (args, cwd) => runCommand(bin, args, cwd);

export class SvnService {
  private available: boolean | null = null;

  constructor(
    private root: string,
    private runner: Runner = runWithBin(resolveSvnExecutable())
  ) {}

  async isAvailable(): Promise<boolean> {
    if (this.available !== null) return this.available;
    const result = await this.runner(['--version', '--quiet'], this.root);
    this.available = result.ok;
    return this.available;
  }

  async getInfo(): Promise<SvnInfo> {
    const result = await this.run(['info']);
    if (!result.ok) throw new Error(describeSvnError(`svn info 失败：${result.stderr || result.stdout}`));
    const url = /^URL: (.*)$/m.exec(result.stdout)?.[1] ?? '';
    const revision = /^Revision: (.*)$/m.exec(result.stdout)?.[1] ?? '';
    const root = /^Repository Root: (.*)$/m.exec(result.stdout)?.[1] ?? '';
    return { url, revision, root };
  }

  async getStatus(): Promise<SvnStatusEntry[]> {
    const result = await this.run(['status']);
    if (!result.ok) throw new Error(describeSvnError(`svn status 失败：${result.stderr || result.stdout}`));
    return result.stdout
      .split(/\r?\n/)
      .filter(line => line.trim().length > 0)
      .map(line => {
        const codes = line.slice(0, 7).replace(/\s/g, '');
        const filePath = line.slice(8).trim();
        const status = codes.charAt(0) || ' ';
        return {
          path: filePath,
          status,
          statusText: STATUS_TEXT[status] ?? '未知'
        };
      });
  }

  async update(): Promise<SvnCommandResult> {
    return this.run(['update', '--accept', 'postpone']);
  }

  async add(paths: string[]): Promise<SvnCommandResult> {
    const resolved = paths.map(p => resolveWithinRoot(this.root, p));
    return this.run(['add', '--force', ...resolved]);
  }

  async revert(paths: string[]): Promise<SvnCommandResult> {
    const resolved = paths.map(p => resolveWithinRoot(this.root, p));
    return this.run(['revert', ...resolved]);
  }

  /** 清理工作副本（修复中断操作导致的节点状态不一致，如 W155010/E155010）。 */
  async cleanup(paths: string[] = []): Promise<SvnCommandResult> {
    const resolved = paths.map(p => resolveWithinRoot(this.root, p));
    return this.run(['cleanup', ...resolved]);
  }

  async commit(message: string): Promise<SvnCommandResult> {
    return this.run(['commit', '-m', sanitizeCommitMessage(message)]);
  }

  /**
   * 选择性提交：只提交指定路径；其中未版本控制的文件先自动 svn add。
   * 路径来自 svn status 列表（相对工作副本根目录）。
   */
  async commitSelected(message: string, paths: string[]): Promise<SvnCommandResult> {
    const status = await this.getStatus();
    const statusByPath = new Map(status.map(entry => [normalizeSlashes(entry.path), entry.status]));
    const commitTargets = new Set<string>();

    for (const rawPath of paths) {
      const pathKey = normalizeSlashes(rawPath);
      const statusCode = statusByPath.get(pathKey);
      if (statusCode === '?') {
        // 未版本控制文件：找出所有未版本控制的上级目录，用 --parents 一并补建
        const parts = pathKey.split('/');
        let ancestor = '';
        let topAdded: string | null = null;
        for (let i = 0; i < parts.length - 1; i += 1) {
          ancestor = ancestor ? `${ancestor}/${parts[i]}` : parts[i];
          if (statusByPath.get(ancestor) === '?') topAdded = ancestor;
        }
        const addResult = await this.run(['add', '--force', '--parents', resolveWithinRoot(this.root, rawPath)]);
        if (!addResult.ok) return addResult;
        commitTargets.add(topAdded ?? pathKey);
      } else if (statusCode === '!') {
        // 文件缺失（例如在编辑器里删除后未告知 SVN）：直接 commit 不会生效，
        // 先 svn delete --force 登记删除，再随本次提交一起提交。
        const deleteResult = await this.run(['delete', '--force', resolveWithinRoot(this.root, rawPath)]);
        if (!deleteResult.ok) return deleteResult;
        commitTargets.add(pathKey);
      } else {
        commitTargets.add(pathKey);
      }
    }

    if (!commitTargets.size) return this.commit(message);
    const resolved = [...commitTargets].map(p => resolveWithinRoot(this.root, p));
    return this.run(['commit', '-m', sanitizeCommitMessage(message), ...resolved]);
  }

  async diff(filePath: string): Promise<string> {
    const resolved = resolveWithinRoot(this.root, filePath);
    const result = await this.run(['diff', resolved]);
    if (!result.ok) throw new Error(describeSvnError(`svn diff 失败：${result.stderr || result.stdout}`));
    return result.stdout;
  }

  async resolve(filePath: string, choice: 'working' | 'mine-full' | 'theirs-full'): Promise<SvnCommandResult> {
    const resolved = resolveWithinRoot(this.root, filePath);
    return this.run(['resolve', '--accept', choice, resolved]);
  }

  private async run(args: string[]): Promise<SvnCommandResult> {
    if (!(await this.isAvailable())) {
      return { ok: false, code: null, stdout: '', stderr: '未检测到 SVN 命令行工具，请在系统安装 TortoiseSVN / Subversion 并确保 svn 命令可用。' };
    }
    return this.runner(args, this.root);
  }
}

function normalizeSlashes(value: string): string {
  return value.replace(/\\/g, '/');
}
