import { describe, expect, it } from 'vitest';
import path from 'node:path';
import { resolveWithinRoot, assertProjectRoot } from '../../src/server/security/path-guard';
import { assertSafeCommandArg, sanitizeCommitMessage } from '../../src/server/security/command-guard';

describe('服务端安全防护', () => {
  it('越界路径被拒绝', () => {
    const root = path.resolve('sample-project');
    expect(() => resolveWithinRoot(root, '../outside.json')).toThrow();
    expect(() => resolveWithinRoot(root, '/etc/passwd')).toThrow();
  });

  it('合法相对路径被解析到根目录内', () => {
    const root = path.resolve('sample-project');
    const target = resolveWithinRoot(root, 'levels/source/a.json');
    expect(target.startsWith(root)).toBe(true);
  });

  it('非法参数（换行/空字符）被拒绝', () => {
    expect(() => assertSafeCommandArg('a\nb')).toThrow();
    expect(() => assertSafeCommandArg('a\0b')).toThrow();
    expect(assertSafeCommandArg('safe')).toBe('safe');
  });

  it('提交说明被清洗与截断', () => {
    expect(sanitizeCommitMessage('  hello \n')).toBe('hello');
    expect(() => sanitizeCommitMessage('bad\0arg')).toThrow();
  });

  it('assertProjectRoot 拒绝不存在目录', () => {
    expect(() => assertProjectRoot(path.resolve('not-exists-xyz'))).toThrow();
  });
});
