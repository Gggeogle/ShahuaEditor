import { clampInt, clampNumber } from '../../shared/utils/clamp';
import type { BucketConfig, CapacitySettings, GateRole } from '../../shared/models/bucket';
import type { MainColorProfile } from '../grid/upper-color-planner';
import {
  detectionCapacityOf,
  estimateShortTermColorSupply,
  predictedResidualOf,
  residualRatioOf
} from './supply-estimator';

export interface HardGateContext {
  columns: number[][];
  gridSize: number;
  absorptionRows: number;
  capacitySettings: CapacitySettings;
  colorProfiles?: MainColorProfile[];
  hiddenColorIds: number[];
  hiddenPrimaryColorId: number;
  reservedRareColorId: number | null;
  allowForcedDeadlock: boolean;
  /** 稀有桶容量缩放（调参用，默认 1.0）。 */
  rareCapacityScale?: number;
  /** 双大桶容量缩放（调参用，默认 1.0）。 */
  dualCapacityScale?: number;
  /** 双大桶目标残留比例（0.25～0.45，默认 0.30）。 */
  dualResidualTarget?: number;
}

export interface HardGateResult {
  rareGate: BucketConfig | null;
  mainFollowup: BucketConfig | null;
  dualOversize: [BucketConfig, BucketConfig] | null;
  rareColorId: number | null;
  hiddenPrimaryColorId: number | null;
  dualColors: [number, number] | null;
  warnings: string[];
}

function colorTotal(columns: number[][], colorId: number): number {
  let total = 0;
  for (const column of columns) for (const value of column) if (value === colorId) total += 1;
  return total;
}

/** 从列栈构建颜色画像（生成器内部使用；编辑器侧可用主图精确画像覆盖）。 */
export function buildColumnColorProfiles(columns: number[][]): MainColorProfile[] {
  const profiles: MainColorProfile[] = [];
  const totals = new Map<number, number>();
  const bottoms = new Map<number, number>();
  const tops = new Map<number, number>();
  let grandTotal = 0;
  for (const column of columns) {
    const bottomLimit = Math.floor(column.length * 0.25);
    const topLimit = Math.floor(column.length * 0.35);
    for (let index = 0; index < column.length; index += 1) {
      const colorId = column[index];
      const fromBottom = column.length - 1 - index;
      totals.set(colorId, (totals.get(colorId) ?? 0) + 1);
      if (fromBottom < bottomLimit) bottoms.set(colorId, (bottoms.get(colorId) ?? 0) + 1);
      if (fromBottom >= column.length - topLimit) tops.set(colorId, (tops.get(colorId) ?? 0) + 1);
      grandTotal += 1;
    }
  }
  for (const [colorId, totalCount] of totals) {
    const bottomRatio = (bottoms.get(colorId) ?? 0) / totalCount;
    const topRatio = (tops.get(colorId) ?? 0) / totalCount;
    profiles.push({
      colorId,
      totalCount,
      totalRatio: grandTotal > 0 ? totalCount / grandTotal : 0,
      bottomRatio,
      sideRatio: 0,
      topRatio,
      centerRatio: 1 - bottomRatio - topRatio,
      earlyExposureScore: bottomRatio * 0.6,
      lateExposureScore: topRatio * 0.6 + (1 - bottomRatio - topRatio) * 0.4
    });
  }
  return profiles.sort((a, b) => b.totalCount - a.totalCount);
}

function gateBucket(
  colorId: number,
  num: number,
  role: GateRole,
  bottleneckType: BucketConfig['bottleneckType'],
  targetDeployProgress: number,
  columns: number[][],
  absorptionRows: number,
  groupId: string,
  shortHorizon: number
): BucketConfig {
  const shortSupply = estimateShortTermColorSupply(columns, colorId, absorptionRows, shortHorizon);
  const residual = predictedResidualOf(num, shortSupply);
  return {
    row: -1,
    col: -1,
    colorId,
    num,
    mystery: false,
    phase: 'blocker',
    order: 0,
    gateGroupId: groupId,
    gateRole: role,
    bottleneckType,
    shortTermSupply: shortSupply,
    predictedResidual: residual,
    residualRatio: residualRatioOf(num, shortSupply),
    targetDeployProgress,
    targetPressureProgress: Math.min(0.98, targetDeployProgress + 0.05),
    predictedResidencySteps: Math.max(1, Math.round(residual / Math.max(1, shortSupply))),
    note: `${role} 强卡桶：容量 ${num}，短期供给 ${shortSupply}，预计残留 ${residual}`
  };
}

/**
 * Hard80 强卡结构（规格 §23～§33）：
 * 1. 顶部/中部稀有色门闩桶（rare gate）；
 * 2. 同列后方隐藏区第一主色大桶（main follow-up）；
 * 3. 后期两个不同颜色的超大容量桶（dual oversize A/B）。
 */
export function generateHardGateStructure(context: HardGateContext): HardGateResult {
  const warnings: string[] = [];
  const settings = context.capacitySettings;
  const colorProfiles = context.colorProfiles ?? buildColumnColorProfiles(context.columns);
  const detection = detectionCapacityOf(context.gridSize, context.absorptionRows);
  const groupId = 'hard80-1';

  // 1. 稀有色选择：顶部/中心晚暴露、总量少、早期供给少，且不进入隐藏池。
  let rareProfile: MainColorProfile | null = null;
  if (context.reservedRareColorId != null) {
    rareProfile = colorProfiles.find(profile => profile.colorId === context.reservedRareColorId) ?? null;
  }
  if (!rareProfile) {
    const total = Math.max(1, colorProfiles.reduce((sum, profile) => sum + profile.totalCount, 0));
    let bestScore = Number.NEGATIVE_INFINITY;
    for (const profile of colorProfiles) {
      if (context.hiddenColorIds.includes(profile.colorId)) continue;
      const totalRatio = profile.totalCount / total;
      if (totalRatio < 0.005 || totalRatio > 0.12) continue;
      const score = profile.lateExposureScore * 0.55
        + (1 - Math.min(1, totalRatio / 0.12)) * 0.30
        + (1 - profile.earlyExposureScore) * 0.15;
      if (score > bestScore) {
        bestScore = score;
        rareProfile = profile;
      }
    }
  }
  if (!rareProfile) {
    warnings.push('当前图案缺少适合“稀有色门闩”的颜色（总量少且顶部/中部晚暴露），Hard80 将降级为 Soft80。');
    return {
      rareGate: null,
      mainFollowup: null,
      dualOversize: null,
      rareColorId: null,
      hiddenPrimaryColorId: context.hiddenPrimaryColorId,
      dualColors: null,
      warnings
    };
  }
  const rareColorId = rareProfile.colorId;
  const rareTotal = colorTotal(context.columns, rareColorId);
  const preferredSecondary = settings.preferredCapacities[1] ?? 200;
  const rareScale = clampNumber(context.rareCapacityScale ?? 1, 0.5, 1.5, 1);
  const rareCapacity = Math.max(
    1,
    Math.min(
      settings.maxCapacity,
      Math.round(rareTotal * (context.allowForcedDeadlock ? 1.15 : 0.9) * rareScale)
    )
  );
  const rareGate = gateBucket(
    rareColorId,
    Math.max(preferredSecondary, rareCapacity),
    'rare_front',
    'rare_gate',
    0.74,
    context.columns,
    context.absorptionRows,
    groupId,
    4
  );
  if (rareGate.num > rareTotal && !context.allowForcedDeadlock) {
    rareGate.num = Math.max(1, rareTotal);
  }
  rareGate.note = `稀有色门闩：总量 ${rareTotal}，容量 ${rareGate.num}（取总量的 ${Math.round(rareGate.num / Math.max(1, rareTotal) * 100)}%），顶部/中部晚暴露，长期占位`;

  // 2. 隐藏区第一主色大桶（同列后方，诱导价值桶）。
  const primaryColorId = context.hiddenPrimaryColorId;
  const primaryTotal = colorTotal(context.columns, primaryColorId);
  const primaryPreferred = settings.preferredCapacities[0] ?? 400;
  const mainCapacity = Math.max(
    1,
    Math.min(
      settings.maxCapacity,
      Math.round(Math.max(primaryPreferred, detection * 1.05)),
      Math.max(1, primaryTotal)
    )
  );
  const mainFollowup = gateBucket(
    primaryColorId,
    mainCapacity,
    'main_behind',
    'main_gate_followup',
    0.78,
    context.columns,
    context.absorptionRows,
    groupId,
    4
  );

  // 3. 双色超大桶：两种不同颜色，容量优先 > detectionCapacity。
  const candidates = colorProfiles
    .filter(profile => profile.colorId !== rareColorId && profile.colorId !== primaryColorId)
    .sort((a, b) => b.totalCount - a.totalCount);
  let dualA: MainColorProfile | null = null;
  let dualB: MainColorProfile | null = null;
  for (const profile of candidates) {
    const total = colorTotal(context.columns, profile.colorId);
    const minOversize = Math.ceil(detection * 1.10);
    const shortSupply = estimateShortTermColorSupply(context.columns, profile.colorId, context.absorptionRows, 4);
    const dualResidual = clampNumber(context.dualResidualTarget ?? 0.30, 0.15, 0.45, 0.30);
    const capacity = Math.min(settings.maxCapacity, Math.max(minOversize, Math.round(shortSupply / Math.max(0.05, 1 - dualResidual))), total);
    if (capacity < minOversize && capacity <= shortSupply) continue;
    if (!dualA) dualA = profile;
    else if (!dualB) { dualB = profile; break; }
  }
  let dualOversize: [BucketConfig, BucketConfig] | null = null;
  let dualColors: [number, number] | null = null;
  if (dualA && dualB) {
    const dualScale = clampNumber(context.dualCapacityScale ?? 1, 0.5, 1.5, 1);
    const dualResidual = clampNumber(context.dualResidualTarget ?? 0.30, 0.15, 0.45, 0.30);
    const capacityA = Math.max(1, Math.min(
      settings.maxCapacity,
      Math.round(Math.max(Math.ceil(detection * 1.10), Math.round(estimateShortTermColorSupply(context.columns, dualA.colorId, context.absorptionRows, 4) / Math.max(0.05, 1 - dualResidual))) * dualScale),
      colorTotal(context.columns, dualA.colorId)
    ));
    const capacityB = Math.max(1, Math.min(
      settings.maxCapacity,
      Math.round(Math.max(Math.ceil(detection * 1.10), Math.round(estimateShortTermColorSupply(context.columns, dualB.colorId, context.absorptionRows, 4) / Math.max(0.05, 1 - dualResidual))) * dualScale),
      colorTotal(context.columns, dualB.colorId)
    ));
    dualOversize = [
      gateBucket(dualA.colorId, capacityA, 'dual_a', 'dual_oversize_a', 0.80, context.columns, context.absorptionRows, groupId, 3),
      gateBucket(dualB.colorId, capacityB, 'dual_b', 'dual_oversize_b', 0.82, context.columns, context.absorptionRows, groupId, 3)
    ];
    dualColors = [dualA.colorId, dualB.colorId];
  } else {
    warnings.push('未找到两个可构造超大桶的不同颜色，Hard80 双大桶结构不完整。');
  }

  return {
    rareGate,
    mainFollowup,
    dualOversize,
    rareColorId,
    hiddenPrimaryColorId: primaryColorId,
    dualColors,
    warnings
  };
}
