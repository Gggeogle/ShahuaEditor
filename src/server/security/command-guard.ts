/** SVN 命令参数安全校验：拒绝换行/空字符等控制字符。 */
export function assertSafeCommandArg(arg: string): string {
  if (typeof arg !== 'string') throw new Error('非法命令参数类型。');
  if (/[\r\n\0]/.test(arg)) throw new Error('命令参数包含非法控制字符。');
  return arg;
}

export function assertSafeSvnArgs(args: string[]): string[] {
  return args.map(assertSafeCommandArg);
}

export function sanitizeCommitMessage(message: string): string {
  return assertSafeCommandArg(String(message).trim()).slice(0, 500) || '（空提交说明）';
}
