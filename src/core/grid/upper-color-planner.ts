import { clampInt, clampNumber } from '../../shared/utils/clamp';
import { COLOR_LIMIT } from '../../shared/constants/gameplay';

/** 主图案中每种颜色的位置画像。 */
export interface MainColorProfile {
  colorId: number;
  totalCount: number;
  totalRatio: number;
  bottomRatio: number;
  sideRatio: number;
  topRatio: number;
  centerRatio: number;
  earlyExposureScore: number;
  lateExposureScore: number;
}

/** 分析主图案各颜色在底部/两侧/顶部/中心的比例与暴露评分。 */
export function analyzeMainColorProfiles(sandGrid: Uint8Array, size: number): MainColorProfile[] {
  const total = Math.max(1, sandGrid.length);
  const counts = new Array(COLOR_LIMIT).fill(0);
  const bottom = new Array(COLOR_LIMIT).fill(0);
  const top = new Array(COLOR_LIMIT).fill(0);
  const side = new Array(COLOR_LIMIT).fill(0);
  const center = new Array(COLOR_LIMIT).fill(0);
  const bottomStart = Math.floor(size * 0.75);
  const topEnd = Math.floor(size * 0.35);
  const sideW = Math.floor(size * 0.2);
  const centerStart = Math.floor(size * 0.3);
  const centerEnd = Math.ceil(size * 0.7);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const colorId = sandGrid[y * size + x];
      if (colorId < 0 || colorId >= COLOR_LIMIT) continue;
      counts[colorId] += 1;
      if (y >= bottomStart) bottom[colorId] += 1;
      if (y < topEnd) top[colorId] += 1;
      if (x < sideW || x >= size - sideW) side[colorId] += 1;
      if (x >= centerStart && x < centerEnd) center[colorId] += 1;
    }
  }
  const profiles: MainColorProfile[] = [];
  for (let colorId = 0; colorId < COLOR_LIMIT; colorId += 1) {
    if (counts[colorId] <= 0) continue;
    const bottomRatio = bottom[colorId] / counts[colorId];
    const sideRatio = side[colorId] / counts[colorId];
    const topRatio = top[colorId] / counts[colorId];
    const centerRatio = center[colorId] / counts[colorId];
    profiles.push({
      colorId,
      totalCount: counts[colorId],
      totalRatio: counts[colorId] / total,
      bottomRatio,
      sideRatio,
      topRatio,
      centerRatio,
      earlyExposureScore: bottomRatio * 0.6 + sideRatio * 0.4,
      lateExposureScore: topRatio * 0.6 + centerRatio * 0.4
    });
  }
  return profiles.sort((a, b) => b.totalCount - a.totalCount);
}

export interface UpperColorPlanOptions {
  colorCount: 2 | 3 | 4;
  primaryRatio: number;
  reserveRareColor: boolean;
  seed: number;
}

export interface UpperColorPlanResult {
  /** 每个逻辑行的颜色（行号从靠近主图案开始）。 */
  rowColors: number[];
  selectedColors: number[];
  ratios: number[];
  primaryColorId: number;
  reservedRareColorId: number | null;
}

function weightedRows(
  colorIds: number[],
  ratios: number[],
  rowCount: number,
  seed: number
): number[] {
  if (rowCount <= 0 || !colorIds.length) return [];
  const totalRatio = ratios.reduce((sum, ratio) => sum + ratio, 0) || 1;
  const buckets: number[] = [];
  colorIds.forEach((colorId, index) => {
    const count = Math.max(1, Math.round(rowCount * ratios[index] / totalRatio));
    for (let i = 0; i < count; i += 1) buckets.push(colorId);
  });
  let value = (seed >>> 0) || 1;
  const random = (): number => {
    value = (value * 1664525 + 1013904223) >>> 0;
    return value / 4294967296;
  };
  for (let i = buckets.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [buckets[i], buckets[j]] = [buckets[j], buckets[i]];
  }
  const rows: number[] = [];
  for (let i = 0; i < rowCount; i += 1) rows.push(buckets[i % buckets.length] ?? colorIds[0]);
  return rows;
}

/**
 * 生成隐藏区颜色计划：
 * 1. 从主图中选 2～4 色（总量多 + 底部/侧面早暴露优先）；
 * 2. 可选保留一个“顶部/中心晚暴露、总量少”的稀有色作为 Hard80 门闩（不进入隐藏池）；
 * 3. 按 3 个波次改变主导比例，颜色集合不变。
 */
export function generateUpperColorPlan(
  logicalRows: number,
  profiles: MainColorProfile[],
  options: UpperColorPlanOptions
): UpperColorPlanResult {
  const colorCount = clampInt(options.colorCount, 2, 4, 3) as 2 | 3 | 4;
  const primaryRatio = clampNumber(options.primaryRatio, 0.3, 0.6, 0.45);
  let pool = profiles.slice();
  let reservedRareColorId: number | null = null;
  if (options.reserveRareColor) {
    // 稀有色候选：顶部/中心晚暴露、总量少、早期供给少。
    const total = Math.max(1, pool.reduce((sum, profile) => sum + profile.totalCount, 0));
    let best: MainColorProfile | null = null;
    let bestScore = Number.NEGATIVE_INFINITY;
    for (const profile of pool) {
      const totalRatioNormalized = profile.totalRatio / Math.max(1e-6, 0.2);
      const lowEarlySupply = 1 - profile.earlyExposureScore;
      const score = profile.lateExposureScore * 0.55
        + (1 - Math.min(1, totalRatioNormalized)) * 0.30
        + lowEarlySupply * 0.15;
      if (score > bestScore) {
        bestScore = score;
        best = profile;
      }
    }
    if (best) {
      reservedRareColorId = best.colorId;
      pool = pool.filter(profile => profile.colorId !== best!.colorId);
    }
  }

  // 隐藏主色池：总量多 + 早暴露优先。
  const candidateScore = (profile: MainColorProfile): number => profile.totalRatio * 0.55 + profile.earlyExposureScore * 0.45;
  const selected = pool
    .slice()
    .sort((a, b) => candidateScore(b) - candidateScore(a))
    .slice(0, colorCount)
    .map(profile => profile.colorId);
  while (selected.length < colorCount && pool.length > selected.length) {
    const next = pool.find(profile => !selected.includes(profile.colorId));
    if (next) selected.push(next.colorId);
    else break;
  }
  const primaryColorId = selected[0] ?? profiles[0]?.colorId ?? 0;
  const rest = Math.max(1, colorCount - 1);
  const restRatios: number[] = [];
  if (rest === 1) restRatios.push(1);
  else {
    const base = (1 - primaryRatio) / rest;
    for (let i = 0; i < rest; i += 1) restRatios.push(base);
  }
  const baseRatios = [primaryRatio, ...restRatios].slice(0, colorCount);

  // 3 个波次改变主导比例。
  const waveSize = Math.max(1, Math.ceil(logicalRows / 3));
  const rows: number[] = [];
  const waveRatios: Array<number[]> = [];
  const wave2Primary = Math.max(0.2, primaryRatio - 0.15);
  const wave3Primary = Math.min(0.6, primaryRatio + 0.05);
  const makeWave = (p: number): number[] => {
    const second = Math.min(0.6, (1 - p) * (colorCount === 2 ? 1 : 0.6));
    const third = colorCount >= 3 ? 1 - p - second : 0;
    const fourth = colorCount >= 4 ? Math.max(0.05, (1 - p - second - third) / 1) : 0;
    const list = [p];
    if (colorCount >= 2) list.push(second);
    if (colorCount >= 3) list.push(Math.max(0.05, third));
    if (colorCount >= 4) list.push(Math.max(0.05, fourth));
    const sum = list.reduce((s, v) => s + v, 0) || 1;
    return list.map(v => v / sum);
  };
  waveRatios.push(makeWave(primaryRatio));
  waveRatios.push(makeWave(wave2Primary));
  waveRatios.push(makeWave(wave3Primary));
  for (let wave = 0; wave < 3; wave += 1) {
    const start = wave * waveSize;
    const count = Math.min(logicalRows, start + waveSize) - start;
    rows.push(...weightedRows(selected, waveRatios[wave], count, options.seed + wave * 7919));
  }
  return {
    rowColors: rows,
    selectedColors: selected,
    ratios: baseRatios,
    primaryColorId,
    reservedRareColorId
  };
}
