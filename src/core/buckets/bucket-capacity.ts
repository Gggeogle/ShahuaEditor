import {
  BUCKET_COLS_MAX,
  BUCKET_ROWS_MAX,
  COLOR_LIMIT,
  DEFAULT_MAX_CAPACITY
} from '../../shared/constants/gameplay';
import { clampInt } from '../../shared/utils/clamp';
import type { BucketConfig, CapacitySettings } from '../../shared/models/bucket';

export function getDefaultBucketCapacity(settings: CapacitySettings): number {
  return Math.max(1, Math.min(settings.maxCapacity, settings.preferredCapacities[0] ?? DEFAULT_MAX_CAPACITY));
}

export function makeDefaultBucket(row: number, col: number, settings: CapacitySettings): BucketConfig {
  return {
    row,
    col,
    colorId: 0,
    num: getDefaultBucketCapacity(settings),
    mystery: false,
    phase: 'manual',
    order: row * 20 + col + 1,
    note: ''
  };
}

export function getBucketSlotCount(rows: number, cols: number): number {
  return Math.max(1, clampInt(rows, 1, BUCKET_ROWS_MAX, 1) * clampInt(cols, 1, BUCKET_COLS_MAX, 1));
}

export function choosePreferredBucketCapacity(
  available: number,
  remainingTarget: number,
  settings: CapacitySettings
): number {
  const limit = Math.max(1, Math.min(settings.maxCapacity, Math.floor(available), Math.floor(remainingTarget)));
  for (const preferred of settings.preferredCapacities) {
    if (preferred <= limit) return preferred;
  }
  return limit;
}

export function nextCapacityStep(current: number, settings: CapacitySettings): number {
  const steps = [...new Set([...settings.preferredCapacities, settings.maxCapacity])]
    .filter(value => value > 0 && value <= settings.maxCapacity)
    .sort((a, b) => a - b);
  for (const value of steps) if (value > current) return value;
  return settings.maxCapacity;
}

export function normalizeBuckets(
  buckets: BucketConfig[],
  rows: number,
  cols: number,
  settings: CapacitySettings
): BucketConfig[] {
  const slotCount = getBucketSlotCount(rows, cols);
  const normalized: BucketConfig[] = [];
  for (let index = 0; index < slotCount; index += 1) {
    const row = Math.floor(index / cols);
    const col = index % cols;
    const source = buckets[index];
    normalized.push(source ? {
      ...source,
      row,
      col,
      colorId: clampInt(source.colorId, 0, COLOR_LIMIT - 1, 0),
      num: clampInt(source.num, 1, settings.maxCapacity, getDefaultBucketCapacity(settings)),
      mystery: Boolean(source.mystery),
      phase: ['safe', 'blocker', 'recovery', 'manual'].includes(source.phase) ? source.phase : 'manual',
      order: Number.isFinite(Number(source.order)) ? Number(source.order) : index + 1,
      note: typeof source.note === 'string' ? source.note : ''
    } : makeDefaultBucket(row, col, settings));
  }
  return normalized;
}

export interface CapacityStatusResult {
  status: 'ok' | 'warning' | 'error';
  text: string;
  requiredSlots: number;
  totalPeople: number;
  maxCoverage: number;
  impossibleColors: Array<{ colorId: number; required: number }>;
}

/** 校验固定槽位与最大容量是否能覆盖全部人物（原 updateCapacityRuleStatus 的纯函数版）。 */
export function computeCapacityStatus(
  rows: number,
  cols: number,
  peopleCounts: number[],
  settings: CapacitySettings
): CapacityStatusResult {
  const slotCount = getBucketSlotCount(rows, cols);
  const totalPeople = peopleCounts.reduce((sum, value) => sum + value, 0);
  const requiredSlots = peopleCounts.reduce(
    (sum, count) => sum + (count > 0 ? Math.ceil(count / settings.maxCapacity) : 0),
    0
  );
  const maxCoverage = slotCount * settings.maxCapacity;
  const impossibleColors = peopleCounts
    .map((count, colorId) => count > 0 ? { colorId, required: Math.ceil(count / settings.maxCapacity) } : null)
    .filter((item): item is { colorId: number; required: number } => item !== null)
    .filter(item => item.required > slotCount);

  let status: 'ok' | 'warning' | 'error';
  let text: string;
  if (requiredSlots > slotCount || totalPeople > maxCoverage || impossibleColors.length) {
    status = 'error';
    const colorText = impossibleColors.length
      ? `；单色槽位不足：${impossibleColors.map(item => `${item.colorId}色至少需${item.required}个`).join('、')}`
      : '';
    text = `容量配置不可完整覆盖：固定 ${slotCount} 个盒子、单盒上限 ${settings.maxCapacity}，理论总容量 ${maxCoverage}；当前人物 ${totalPeople}，按颜色至少需要 ${requiredSlots} 个盒子${colorText}。请提高最大容量或手动增加行列。编辑器不会突破最大容量。`;
  } else if (requiredSlots === slotCount || totalPeople > maxCoverage * 0.9) {
    status = 'warning';
    text = `容量较紧：固定 ${slotCount} 个盒子，单盒上限 ${settings.maxCapacity}，按颜色至少需要 ${requiredSlots} 个盒子；优先容量为 ${settings.preferredCapacities.join('、')}。当前仍可正确覆盖，但可调整空间较少。`;
  } else {
    status = 'ok';
    text = `容量校验通过：固定 ${slotCount} 个盒子，单盒上限 ${settings.maxCapacity}，优先容量 ${settings.preferredCapacities.join('、')}；当前人物 ${totalPeople}，按颜色至少需要 ${requiredSlots} 个盒子。`;
  }
  return { status, text, requiredSlots, totalPeople, maxCoverage, impossibleColors };
}
