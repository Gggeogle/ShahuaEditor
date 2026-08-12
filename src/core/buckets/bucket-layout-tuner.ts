import { clampInt, clampNumber } from '../../shared/utils/clamp';
import type { BottleneckMode } from '../../shared/constants/gameplay';
import type { BucketConfig, CapacitySettings } from '../../shared/models/bucket';
import type { BottleneckAnalysisSummary, BucketDeploymentRange } from '../../shared/models/simulation';
import type { GridInput } from '../simulation/gravity-engine';
import { analyzeLevel, summarizeBottleneckAnalysis } from '../simulation/batch-analyzer';
import { generateBucketLayoutOnce, type BucketGeneratorOptions } from './bucket-generator';

/** 目标卡点调参配置（对应规格 §4）。 */
export interface BottleneckTargetOptions {
  /** 真正希望玩家首次形成持续卡点的目标进度，默认 0.80。 */
  targetBottleneckProgress: number;
  /** 目标卡点容差，默认 0.05（75%～85%）。 */
  bottleneckTolerance: number;
  /** blocker 开始暴露的初始参考进度，默认 0.74。 */
  blockerWarmupProgress: number;
  /** blocker 数量。 */
  blockerCount: number;
  /** 容量残留比例（0～1），默认 0.25。 */
  capacityDelayRatio: number;
  /** 多策略模拟次数（完整验证时使用）。 */
  simulationRunsPerStrategy: number;
  /** 自动调参最大候选次数。 */
  maxTuneCandidates: number;
  /** 是否开启目标进度自动调优。 */
  autoTuneBottleneck: boolean;
  /** 快速搜索每策略次数，默认 6。 */
  quickRunsPerStrategy?: number;
  /** 完整验证每策略次数，默认 40。 */
  finalRunsPerStrategy?: number;
  /** 满足该分数且通过硬约束时提前结束，默认 250。 */
  earlyAcceptScore?: number;
}

export const DEFAULT_BOTTLENECK_TARGET: BottleneckTargetOptions = {
  targetBottleneckProgress: 0.80,
  bottleneckTolerance: 0.05,
  blockerWarmupProgress: 0.74,
  blockerCount: 2,
  capacityDelayRatio: 0.25,
  simulationRunsPerStrategy: 20,
  maxTuneCandidates: 80,
  autoTuneBottleneck: true,
  quickRunsPerStrategy: 6,
  finalRunsPerStrategy: 40,
  earlyAcceptScore: 250
};

export interface BucketGenerationContext {
  grids: GridInput;
  /** 预构建的每列沙流（主图案 + 补充区），供单次生成使用。 */
  columns: number[][];
  rows: number;
  cols: number;
  capacitySettings: CapacitySettings;
  roadCapacity: number;
  absorptionRows: number;
}

export interface TunedBucketLayoutResult {
  layout: BucketConfig[];
  score: number;
  parameters: {
    safeProgressPercent: number;
    blockerWarmupProgress: number;
    blockerCount: number;
    capacityDelayRatio: number;
    bottleneckMode: string;
  };
  analysis: BottleneckAnalysisSummary | null;
  triedCandidates: number;
  accepted: boolean;
  warnings: string[];
}

interface EvaluatedCandidate {
  opts: BucketGeneratorOptions;
  layout: BucketConfig[];
  analysis: BottleneckAnalysisSummary;
  score: number;
  meetsHard: boolean;
  meetsTargets: boolean;
}

/** 评分函数：分数越低越好（对应规格 §12）。 */
export function scoreBottleneckCandidate(
  analysis: BottleneckAnalysisSummary,
  target: BottleneckTargetOptions
): number {
  const p10 = analysis.bottleneckP10;
  const p50 = analysis.bottleneckP50;
  const p90 = analysis.bottleneckP90;
  if (p50 == null) return 5000;

  let score = 0;
  score += Math.abs(p50 - target.targetBottleneckProgress) * 1000;
  if (p10 != null && p10 < 0.72) score += (0.72 - p10) * 800;
  if (p90 != null && p90 > 0.88) score += (p90 - 0.88) * 800;
  score += analysis.normalDeadlockRate * 3000;
  if (analysis.optimalWinRate < 1) {
    score += (1 - analysis.optimalWinRate) * 10000 + 2000;
  }
  if (analysis.bottleneckRate < 0.75) score += (0.75 - analysis.bottleneckRate) * 1000;
  if (p10 != null && p90 != null && p90 - p10 > 0.18) score += (p90 - p10 - 0.18) * 500;
  return score;
}

/** 硬性淘汰条件（对应规格 §13）。 */
export function candidateMeetsHardConstraints(analysis: BottleneckAnalysisSummary): boolean {
  if (analysis.optimalWinRate < 1) return false;
  if (analysis.normalDeadlockRate > 0.05) return false;
  if (analysis.bottleneckP50 == null) return false;
  return true;
}

/** 提前停止条件（对应规格 §28）。 */
export function candidateMeetsTargets(
  analysis: BottleneckAnalysisSummary,
  target: BottleneckTargetOptions
): boolean {
  const p50 = analysis.bottleneckP50;
  const p10 = analysis.bottleneckP10;
  const p90 = analysis.bottleneckP90;
  return analysis.optimalWinRate >= 1
    && analysis.normalDeadlockRate <= 0.05
    && analysis.bottleneckRate >= 0.75
    && p50 != null && p50 >= 0.78 && p50 <= 0.82
    && (p10 == null || p10 >= 0.72)
    && (p90 == null || p90 <= 0.88);
}

function baseToOptions(
  base: BucketGeneratorOptions,
  patch: Partial<BucketGeneratorOptions>
): BucketGeneratorOptions {
  return { ...base, ...patch };
}

/** 第一阶段候选：固定强度，只搜索时间（safeProgressPercent × blockerWarmupProgress）。 */
export function buildPhase1Candidates(
  base: BucketGeneratorOptions,
  target: BottleneckTargetOptions
): BucketGeneratorOptions[] {
  const safeProgressCandidates = [68, 72, 74, 76, 78];
  const warmupCandidates = [0.70, 0.73, 0.75, 0.77];
  const blockerCount = clampInt(target.blockerCount, 1, 4, 2);
  const delayPercent = Math.round(clampNumber(target.capacityDelayRatio, 0.05, 0.6, 0.25) * 100);
  const list: BucketGeneratorOptions[] = [];
  for (const safe of safeProgressCandidates) {
    for (const warmup of warmupCandidates) {
      list.push(baseToOptions(base, {
        safeProgressPercent: safe,
        lateBlockerCount: blockerCount,
        capacityDelayRatio: delayPercent,
        bottleneckMode: 'capacity',
        blockerWarmupProgress: warmup,
        targetBottleneckProgress: target.targetBottleneckProgress
      }));
    }
  }
  return list;
}

/** 第二阶段候选：在时间最优候选上微调强度（残留比例、blocker 数量、模式）。 */
export function buildPhase2Candidates(
  base: BucketGeneratorOptions,
  target: BottleneckTargetOptions,
  top: Array<{ opts: BucketGeneratorOptions }>
): BucketGeneratorOptions[] {
  const list: BucketGeneratorOptions[] = [];
  const anchor = top[0]?.opts ?? base;
  const delayCandidates = [0.15, 0.20, 0.25, 0.30, 0.35];
  const modeCandidates: BottleneckMode[] = ['capacity', 'mixed'];
  for (const delay of delayCandidates) {
    list.push(baseToOptions(anchor, { capacityDelayRatio: Math.round(delay * 100) }));
  }
  for (const blockerCount of [1, 2]) {
    list.push(baseToOptions(anchor, { lateBlockerCount: blockerCount }));
  }
  for (const mode of modeCandidates) {
    list.push(baseToOptions(anchor, { bottleneckMode: mode }));
  }
  return list;
}

function buildSettings(runsPerStrategy: number, seed: number) {
  return {
    runsPerStrategy,
    seed,
    roadThreshold: 3,
    choiceThreshold: 2,
    maxSteps: 4000,
    bottleneckConfirmSteps: 3,
    gravitySubSteps: 12
  };
}

function evaluateLayout(
  layout: BucketConfig[],
  context: BucketGenerationContext,
  opts: BucketGeneratorOptions,
  runsPerStrategy: number,
  seed: number,
  target: BottleneckTargetOptions
): EvaluatedCandidate {
  const batchResult = analyzeLevel(
    {
      grids: context.grids,
      buckets: layout,
      rows: context.rows,
      cols: context.cols,
      bucketCount: layout.length,
      roadCapacity: context.roadCapacity,
      absorptionRows: context.absorptionRows
    },
    buildSettings(runsPerStrategy, seed)
  );
  const analysis = summarizeBottleneckAnalysis(batchResult);
  const score = scoreBottleneckCandidate(analysis, target);
  return {
    opts,
    layout,
    analysis,
    score,
    meetsHard: candidateMeetsHardConstraints(analysis),
    meetsTargets: candidateMeetsTargets(analysis, target)
  };
}

function evaluateCandidate(
  context: BucketGenerationContext,
  opts: BucketGeneratorOptions,
  runsPerStrategy: number,
  seed: number,
  target: BottleneckTargetOptions
): EvaluatedCandidate {
  const layout = generateBucketLayoutOnce(context.columns, opts).buckets;
  return evaluateLayout(layout, context, opts, runsPerStrategy, seed, target);
}

/**
 * 根据历史模拟的桶上阵进度区间（bucketRanges），把 blocker 摆到
 * “平均上阵时间接近 targetDeployProgress 且跨度较小”的槽位（对应规格 §18/§20）。
 */
export function placeBlockersByTiming(
  layout: BucketConfig[],
  bucketRanges: BucketDeploymentRange[],
  cols: number,
  targetDeployProgress: number
): BucketConfig[] {
  const columnCount = Math.max(1, cols);
  const next = layout.map((bucket, index) => ({
    ...bucket,
    row: Math.floor(index / columnCount),
    col: index % columnCount
  }));
  const blockerIndexes = next
    .map((bucket, index) => bucket.phase === 'blocker' ? index : -1)
    .filter(index => index >= 0);
  if (!blockerIndexes.length) return next;
  const used = new Set(blockerIndexes);
  for (const blockerIndex of blockerIndexes) {
    const blocker = next[blockerIndex];
    const target = blocker.targetDeployProgress ?? targetDeployProgress;
    let bestSlot = -1;
    let bestScore = Number.POSITIVE_INFINITY;
    for (let index = 0; index < next.length; index += 1) {
      if (used.has(index)) continue;
      const range = bucketRanges[index];
      const average = range?.averageProgress ?? null;
      if (average == null) continue;
      const centerError = Math.abs(average - target);
      const spanPenalty = Math.max(0, (range?.span ?? 1) - 0.18);
      const score = centerError * 100 + spanPenalty * 50;
      if (score < bestScore) {
        bestScore = score;
        bestSlot = index;
      }
    }
    if (bestSlot < 0) continue;
    const swap = next[bestSlot];
    next[bestSlot] = {
      ...blocker,
      row: Math.floor(bestSlot / columnCount),
      col: bestSlot % columnCount,
      note: `${blocker.note || 'blocker'}；已按上阵进度排布`
    };
    next[blockerIndex] = {
      ...swap,
      row: Math.floor(blockerIndex / columnCount),
      col: blockerIndex % columnCount
    };
    used.add(bestSlot);
  }
  return next;
}

/**
 * 自动调参主入口：生成 → 快速多策略模拟 → 评分 → 两阶段搜索 → 完整验证。
 * 纯函数：不修改输入数据，不写 UI 状态。
 */
export function tuneBucketLayoutForTargetProgress(
  context: BucketGenerationContext,
  baseOptions: BucketGeneratorOptions,
  target: BottleneckTargetOptions
): TunedBucketLayoutResult {
  const warnings: string[] = [];
  const seed = 92731;
  const quickRuns = clampInt(target.quickRunsPerStrategy ?? 6, 3, 20, 6);
  const finalRuns = clampInt(target.finalRunsPerStrategy ?? 40, 20, 80, 40);
  const maxCandidates = clampInt(target.maxTuneCandidates, 10, 200, 80);

  if (!target.autoTuneBottleneck) {
    const layout = generateBucketLayoutOnce(context.columns, baseOptions).buckets;
    return {
      layout,
      score: 0,
      parameters: {
        safeProgressPercent: baseOptions.safeProgressPercent,
        blockerWarmupProgress: baseOptions.blockerWarmupProgress ?? target.blockerWarmupProgress,
        blockerCount: baseOptions.lateBlockerCount,
        capacityDelayRatio: baseOptions.capacityDelayRatio / 100,
        bottleneckMode: baseOptions.bottleneckMode
      },
      analysis: null,
      triedCandidates: 1,
      accepted: true,
      warnings: []
    };
  }

  let tried = 0;
  const quickResults: EvaluatedCandidate[] = [];
  const tryCandidate = (opts: BucketGeneratorOptions): EvaluatedCandidate | null => {
    if (tried >= maxCandidates) return null;
    tried += 1;
    const evaluated = evaluateCandidate(context, opts, quickRuns, seed, target);
    quickResults.push(evaluated);
    return evaluated;
  };

  // 第一阶段：时间搜索
  for (const opts of buildPhase1Candidates(baseOptions, target)) {
    const evaluated = tryCandidate(opts);
    if (!evaluated) break;
    if (evaluated.meetsTargets && evaluated.meetsHard && evaluated.score <= (target.earlyAcceptScore ?? 250)) break;
  }

  // 第二阶段：强度微调（基于当前时间最优候选）
  const ranked = quickResults.slice().sort((a, b) => a.score - b.score);
  const top = ranked.slice(0, 5);
  for (const opts of buildPhase2Candidates(baseOptions, target, top)) {
    const evaluated = tryCandidate(opts);
    if (!evaluated) break;
    if (evaluated.meetsTargets && evaluated.meetsHard && evaluated.score <= (target.earlyAcceptScore ?? 250)) break;
  }

  // 完整验证：前 5 名候选用更多次数复核
  const finalRanked = quickResults.slice().sort((a, b) => a.score - b.score);
  let best: EvaluatedCandidate | null = null;
  for (const candidate of finalRanked.slice(0, 5)) {
    const verified = evaluateCandidate(context, candidate.opts, finalRuns, seed, target);
    if (!best || verified.score < best.score) best = verified;
    if (verified.meetsTargets && verified.meetsHard) break;
  }

  // 用桶上阵进度区间把 blocker 摆到“平均上阵时间接近目标”的槽位，再复核一次（对应规格 Step 6）。
  if (best && best.analysis && best.analysis.bucketRanges.length === best.layout.length) {
    const rearranged = placeBlockersByTiming(
      best.layout,
      best.analysis.bucketRanges,
      context.cols,
      best.opts.blockerWarmupProgress ?? target.blockerWarmupProgress
    );
    const rearrangedEval = evaluateLayout(rearranged, context, best.opts, finalRuns, seed + 999, target);
    if (rearrangedEval.score < best.score) best = rearrangedEval;
  }

  if (!best) {
    best = finalRanked[0] ?? null;
  }
  if (!best) {
    return {
      layout: [],
      score: Number.POSITIVE_INFINITY,
      parameters: {
        safeProgressPercent: baseOptions.safeProgressPercent,
        blockerWarmupProgress: baseOptions.blockerWarmupProgress ?? target.blockerWarmupProgress,
        blockerCount: baseOptions.lateBlockerCount,
        capacityDelayRatio: baseOptions.capacityDelayRatio / 100,
        bottleneckMode: baseOptions.bottleneckMode
      },
      analysis: null,
      triedCandidates: tried,
      accepted: false,
      warnings: ['无法生成任何候选布局。']
    };
  }

  const accepted = Boolean(best.meetsTargets && best.meetsHard);
  if (!accepted) {
    warnings.push('无法完全满足80%目标，已返回评分最优布局。');
    warnings.push(`实际预测P50：${best.analysis?.bottleneckP50 != null ? (best.analysis.bottleneckP50 * 100).toFixed(1) + '%' : '无'}`);
  }

  return {
    layout: best.layout,
    score: best.score,
    parameters: {
      safeProgressPercent: best.opts.safeProgressPercent,
      blockerWarmupProgress: best.opts.blockerWarmupProgress ?? target.blockerWarmupProgress,
      blockerCount: best.opts.lateBlockerCount,
      capacityDelayRatio: best.opts.capacityDelayRatio / 100,
      bottleneckMode: best.opts.bottleneckMode
    },
    analysis: best.analysis,
    triedCandidates: tried,
    accepted,
    warnings
  };
}

/** 供 UI 使用的入口：关闭自动调优时只做单次生成。 */
export function generateTunedBucketLayout(
  context: BucketGenerationContext,
  options: BucketGeneratorOptions,
  target: BottleneckTargetOptions
): TunedBucketLayoutResult {
  return tuneBucketLayoutForTargetProgress(context, options, target);
}
