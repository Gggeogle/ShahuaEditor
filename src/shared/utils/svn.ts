/**
 * SVN / Windows 文件名兼容工具。
 *
 * E720123 是 SVN 对 Windows 文件系统错误（ERROR_INVALID_NAME）的包装，
 * 常见原因：文件名包含 < > : " | ? * 等非法字符、控制字符、以点/空格结尾、
 * 使用了 CON/PRN 等保留名，或路径过长。
 */

const INVALID_WINDOWS_CHAR = /[<>:"|?*\u0000-\u001F]/;
const INVALID_WINDOWS_CHAR_RUN = /[<>:"|?*\u0000-\u001F]+/g;
const TRAILING_DOT_OR_SPACE = /[. ]$/;
const TRAILING_DOTS_AND_SPACES = /[. ]+$/;
const RESERVED_WINDOWS_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
const MAX_PATH_LENGTH = 260;
const MAX_SEGMENT_LENGTH = 220;

/** 返回相对路径中第一个无法在 Windows 上使用的名字，全部合法时返回 null。 */
export function invalidWindowsNameReason(relativePath: string): string | null {
  const parts = relativePath.split(/[\\/]/);
  for (const part of parts) {
    if (!part) continue;
    if (INVALID_WINDOWS_CHAR.test(part)) return `文件名包含非法字符：${part}`;
    if (TRAILING_DOT_OR_SPACE.test(part)) return `文件名以点或空格结尾：${part}`;
    if (RESERVED_WINDOWS_NAMES.test(part.split('.')[0] ?? part)) return `使用了 Windows 保留名：${part}`;
    if (part.length > MAX_SEGMENT_LENGTH) return '路径段过长（超过 220 字符）';
  }
  if (relativePath.length > MAX_PATH_LENGTH) return '相对路径过长（超过 260 字符）';
  return null;
}

/**
 * 将输入清洗为可在 Windows 上安全使用的文件名/文件夹名。
 * 非法字符与控制字符替换为下划线，去掉结尾的点/空格，保留名追加下划线。
 * 清洗后为空时返回空字符串，由调用方决定回退策略。
 */
export function sanitizeWindowsFileName(name: string): string {
  let out = String(name)
    .replace(INVALID_WINDOWS_CHAR_RUN, '_')
    .replace(TRAILING_DOTS_AND_SPACES, '')
    .trim();
  if (!out || /^_+$/.test(out)) return '';
  if (RESERVED_WINDOWS_NAMES.test(out.split('.')[0] ?? out)) out = `${out}_`;
  return out;
}

/** 给 SVN 报错输出追加可读的排查提示；无已知模式时原样返回。 */
export function describeSvnError(output: string): string {
  const trimmed = String(output ?? '').trim();
  if (!trimmed) return trimmed;
  if (/E720123/.test(trimmed)) {
    return `${trimmed}

[提示] E720123 是 Windows 文件系统错误：通常是文件名包含 < > : " | ? * 等非法字符、
以点/空格结尾、使用了 CON/PRN 等保留名，或路径过长。请先在仓库或另一台电脑上
重命名该文件/文件夹，然后执行 svn update；也可以在 SVN 面板点击“清理”后重试。`;
  }
  if (/W155010|E155010/.test(trimmed)) {
    return `${trimmed}

[提示] 该错误通常是操作被中断导致工作副本状态不一致，请在 SVN 面板点击“清理”
（svn cleanup）后重试。`;
  }
  return trimmed;
}
