/**
 * 稳定 JSON 序列化：递归按键名排序，保证相同数据的输出字节完全一致，
 * 便于 SVN 文本比较与连续保存内容一致。
 */
export function stableStringify(value: unknown, space = 2): string {
  return JSON.stringify(sortValue(value), null, space);
}

function sortValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortValue);
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      const item = record[key];
      if (item === undefined) continue;
      sorted[key] = sortValue(item);
    }
    return sorted;
  }
  if (typeof value === 'number' && !Number.isInteger(value)) {
    return Number(value.toFixed(4));
  }
  return value;
}
