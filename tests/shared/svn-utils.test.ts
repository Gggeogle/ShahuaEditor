import { describe, expect, it } from 'vitest';
import {
  describeSvnError,
  invalidWindowsNameReason,
  sanitizeWindowsFileName
} from '../../src/shared/utils/svn';

describe('invalidWindowsNameReason', () => {
  it('合法路径返回 null', () => {
    expect(invalidWindowsNameReason('levels/source/Level_1.json')).toBeNull();
    expect(invalidWindowsNameReason('测试 目录/配置 1.json')).toBeNull();
  });

  it('识别非法字符 < > : " | ? *', () => {
    for (const char of ['<', '>', ':', '"', '|', '?', '*']) {
      expect(invalidWindowsNameReason(`bad${char}name.json`)).toContain('非法字符');
    }
  });

  it('识别控制字符', () => {
    expect(invalidWindowsNameReason('bad\u0001name.json')).toContain('非法字符');
    expect(invalidWindowsNameReason('bad\u001Fname.json')).toContain('非法字符');
  });

  it('识别以点或空格结尾的名字', () => {
    expect(invalidWindowsNameReason('folder./a.json')).toContain('点或空格');
    expect(invalidWindowsNameReason('folder /a.json')).toContain('点或空格');
  });

  it('识别 Windows 保留名', () => {
    expect(invalidWindowsNameReason('CON/a.json')).toContain('保留名');
    expect(invalidWindowsNameReason('com1/a.json')).toContain('保留名');
    expect(invalidWindowsNameReason('a/prn.json')).toContain('保留名');
    expect(invalidWindowsNameReason('a/nul.txt')).toContain('保留名');
  });

  it('识别过长的路径段和完整路径', () => {
    expect(invalidWindowsNameReason(`${'x'.repeat(221)}/a.json`)).toContain('过长');
    expect(invalidWindowsNameReason(`a/${'x'.repeat(261)}`)).toContain('过长');
  });
});

describe('sanitizeWindowsFileName', () => {
  it('替换非法字符与控制字符为下划线', () => {
    expect(sanitizeWindowsFileName('a:b?c')).toBe('a_b_c');
    expect(sanitizeWindowsFileName('a\u0000b')).toBe('a_b');
  });

  it('去掉结尾的点与空格', () => {
    expect(sanitizeWindowsFileName('name. ')).toBe('name');
  });

  it('保留名追加下划线', () => {
    expect(sanitizeWindowsFileName('CON')).toBe('CON_');
    expect(sanitizeWindowsFileName('lpt1')).toBe('lpt1_');
    expect(sanitizeWindowsFileName('CON.txt')).toBe('CON.txt_');
  });

  it('清洗后为空时返回空字符串', () => {
    expect(sanitizeWindowsFileName('???')).toBe('');
    expect(sanitizeWindowsFileName('   ')).toBe('');
  });

  it('正常名称保持不变', () => {
    expect(sanitizeWindowsFileName('Level_1.json')).toBe('Level_1.json');
    expect(sanitizeWindowsFileName('A测 配置')).toBe('A测 配置');
  });
});

describe('describeSvnError', () => {
  it('E720123 追加排查提示且保留原始输出', () => {
    const message = describeSvnError("svn: E720123: Can't open file 'bad:name.json'");
    expect(message).toContain("Can't open file");
    expect(message).toContain('[提示]');
    expect(message).toContain('非法字符');
  });

  it('W155010 追加清理提示', () => {
    const message = describeSvnError('svn: E155010: The node ... is not clean, please run cleanup');
    expect(message).toContain('[提示]');
    expect(message).toContain('清理');
  });

  it('未知错误原样返回', () => {
    const message = describeSvnError('svn: E170000: 其他错误');
    expect(message).toBe('svn: E170000: 其他错误');
  });

  it('空输出返回空字符串', () => {
    expect(describeSvnError('')).toBe('');
  });
});
