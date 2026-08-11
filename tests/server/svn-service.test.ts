import { describe, expect, it } from 'vitest';
import path from 'node:path';
import { decodeSvnOutput, SvnService } from '../../src/server/services/svn-service';
import type { SvnCommandResult } from '../../src/shared/models/project';

function mockRunner(script: (args: string[]) => SvnCommandResult) {
  return async (args: string[]): Promise<SvnCommandResult> => script(args);
}

describe('SVN 服务（mock runner）', () => {
  const root = path.resolve('sample-project');

  it('isAvailable 根据 --version 结果判断', async () => {
    const svn = new SvnService(root, mockRunner(args => args[0] === '--version'
      ? { ok: true, code: 0, stdout: 'svn, version 1.14', stderr: '' }
      : { ok: false, code: 1, stdout: '', stderr: 'not found' }));
    expect(await svn.isAvailable()).toBe(true);
  });

  it('getInfo 解析 URL 与 Revision', async () => {
    const svn = new SvnService(root, mockRunner(() => ({
      ok: true,
      code: 0,
      stdout: 'URL: https://svn.example.com/proj\nRevision: 12345\nRepository Root: https://svn.example.com\n',
      stderr: ''
    })));
    const info = await svn.getInfo();
    expect(info.url).toBe('https://svn.example.com/proj');
    expect(info.revision).toBe('12345');
  });

  it('getStatus 解析纯文本状态行', async () => {
    const svn = new SvnService(root, mockRunner(() => ({
      ok: true,
      code: 0,
      stdout: 'M       levels/source/L1.level.json\nA       levels/runtime/1.json\nC       editor-project.json\n?       levels/source/L2.level.json\n',
      stderr: ''
    })));
    const entries = await svn.getStatus();
    expect(entries).toHaveLength(4);
    expect(entries[0]).toMatchObject({ status: 'M', statusText: '已修改' });
    expect(entries[1]!.status).toBe('A');
    expect(entries[2]!.status).toBe('C');
    expect(entries[3]!.status).toBe('?');
  });

  it('SVN 未安装时返回友好错误而非抛异常', async () => {
    const svn = new SvnService(root, mockRunner(() => ({ ok: false, code: null, stdout: '', stderr: 'spawn svn ENOENT' })));
    const result = await svn.update();
    expect(result.ok).toBe(false);
    expect(result.stderr).toContain('未检测到 SVN');
  });

  it('commit 使用 -m 参数数组，不做 shell 拼接', async () => {
    let captured: string[] = [];
    const svn = new SvnService(root, mockRunner(args => {
      captured = args;
      return { ok: true, code: 0, stdout: 'Committed revision 9.', stderr: '' };
    }));
    await svn.commit('[LevelEditor] 调整容量');
    expect(captured).toEqual(['commit', '-m', '[LevelEditor] 调整容量']);
  });

  it('commitSelected：未版本控制文件自动 add，仅提交勾选路径', async () => {
    const calls: string[][] = [];
    const svn = new SvnService(root, mockRunner(args => {
      calls.push(args);
      if (args[0] === '--version') return { ok: true, code: 0, stdout: 'svn 1.14', stderr: '' };
      if (args[0] === 'status') {
        return { ok: true, code: 0, stdout: '?       new.json\nM       mod.json\n', stderr: '' };
      }
      if (args[0] === 'add' || args[0] === 'commit') {
        return { ok: true, code: 0, stdout: 'done', stderr: '' };
      }
      return { ok: false, code: 1, stdout: '', stderr: 'unexpected' };
    }));
    const result = await svn.commitSelected('提交说明', ['new.json', 'mod.json']);
    expect(result.ok).toBe(true);
    const addCall = calls.find(call => call[0] === 'add');
    expect(addCall).toBeTruthy();
    expect(addCall!.slice(1)).toEqual(['--force', '--parents', path.join(root, 'new.json')]);
    const commitCall = calls.find(call => call[0] === 'commit');
    expect(commitCall!.slice(1)).toEqual(['-m', '提交说明', path.join(root, 'new.json'), path.join(root, 'mod.json')]);
  });

  it('commitSelected：文件位于未版本控制子目录时，补建目录并提交目录节点', async () => {
    const calls: string[][] = [];
    const svn = new SvnService(root, mockRunner(args => {
      calls.push(args);
      if (args[0] === '--version') return { ok: true, code: 0, stdout: 'svn 1.14', stderr: '' };
      if (args[0] === 'status') {
        return { ok: true, code: 0, stdout: '?       sub\n?       sub\\new.json\n', stderr: '' };
      }
      if (args[0] === 'add' || args[0] === 'commit') {
        return { ok: true, code: 0, stdout: 'done', stderr: '' };
      }
      return { ok: false, code: 1, stdout: '', stderr: 'unexpected' };
    }));
    const result = await svn.commitSelected('msg', ['sub\\new.json']);
    expect(result.ok).toBe(true);
    const addCall = calls.find(call => call[0] === 'add');
    expect(addCall!.slice(1)).toEqual(['--force', '--parents', path.join(root, 'sub', 'new.json')]);
    const commitCall = calls.find(call => call[0] === 'commit');
    expect(commitCall!.slice(1)).toEqual(['-m', 'msg', path.join(root, 'sub')]);
  });

  it('commitSelected：无未版本控制文件时不执行 add', async () => {
    const calls: string[][] = [];
    const svn = new SvnService(root, mockRunner(args => {
      calls.push(args);
      if (args[0] === '--version') return { ok: true, code: 0, stdout: 'svn 1.14', stderr: '' };
      if (args[0] === 'status') return { ok: true, code: 0, stdout: 'M       mod.json\n', stderr: '' };
      if (args[0] === 'commit') return { ok: true, code: 0, stdout: 'done', stderr: '' };
      return { ok: false, code: 1, stdout: '', stderr: 'unexpected' };
    }));
    await svn.commitSelected('msg', ['mod.json']);
    expect(calls.some(call => call[0] === 'add')).toBe(false);
  });

  it('commitSelected：缺失（!）文件先 svn delete --force 登记删除再提交', async () => {
    const calls: string[][] = [];
    const svn = new SvnService(root, mockRunner(args => {
      calls.push(args);
      if (args[0] === '--version') return { ok: true, code: 0, stdout: 'svn 1.14', stderr: '' };
      if (args[0] === 'status') return { ok: true, code: 0, stdout: '!       gone.json\n', stderr: '' };
      if (args[0] === 'delete' || args[0] === 'commit') {
        return { ok: true, code: 0, stdout: 'done', stderr: '' };
      }
      return { ok: false, code: 1, stdout: '', stderr: 'unexpected' };
    }));
    const result = await svn.commitSelected('msg', ['gone.json']);
    expect(result.ok).toBe(true);
    const deleteCall = calls.find(call => call[0] === 'delete');
    expect(deleteCall).toBeTruthy();
    expect(deleteCall!.slice(1)).toEqual(['--force', path.join(root, 'gone.json')]);
    const commitCall = calls.find(call => call[0] === 'commit');
    expect(commitCall!.slice(1)).toEqual(['-m', 'msg', path.join(root, 'gone.json')]);
  });
});

describe('decodeSvnOutput', () => {
  it('UTF-8 内容按 UTF-8 解码', () => {
    const utf8 = Buffer.from('svn: E155007: 不是工作副本', 'utf8');
    expect(decodeSvnOutput(utf8)).toBe('svn: E155007: 不是工作副本');
  });

  it('GBK 内容回退到 GBK 解码（中文 Windows 下 svn 的输出）', () => {
    // “不是一个工作副本” 的 GBK（936）字节
    const gbk = Buffer.from('b2bbcac7d2bbb8f6b9a4d7f7b8b1b1be', 'hex');
    expect(decodeSvnOutput(gbk)).toBe('不是一个工作副本');
  });

  it('空输出返回空字符串', () => {
    expect(decodeSvnOutput(Buffer.alloc(0))).toBe('');
  });
});
