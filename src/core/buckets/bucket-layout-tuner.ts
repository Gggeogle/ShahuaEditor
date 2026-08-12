import { clampInt, clampNumber } from '../../shared/utils/clamp';
import type { BottleneckMode } from '../../shared/constants/gameplay';
import type { BucketConfig, BucketGenerationProfile, CapacitySettings } from '../../shared/models/bucket';
import type { BottleneckAnalysisSummary, BucketDeploymentRange } from '../../shared/models/simulation';
import type { GridInput } from '../simulation/gravity-engine';
import { analyzeLevel, summarizeBottleneckAnalysis } from '../simulation/batch-analyzer';
import {
  generateBucketLayoutOnce,
  generateEasyBucketLayout,
  generateHard80BaselineLayout,
  type BucketGeneratorOptions
} from './bucket-generator';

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

/** 统一的三模式生成目标（对应规格 §43）。 */
export interface GenerationTargetOptions {
  profile: BucketGenerationProfile;
  targetBottleneckProgress: number;
  bottleneckTolerance: number;
  allowForcedDeadlock: boolean;
  quickRunsPerStrategy: number;
  finalRunsPerStrategy: number;
}

export const DEFAULT_GENERATION_TARGET: GenerationTargetOptions = {
  profile: 'soft80',
  targetBottleneckProgress: 0.80,
  bottleneckTolerance: 0.05,
  allowForcedDeadlock: false,
  quickRunsPerStrategy: 6,
  finalRunsPerStrategy: 40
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

/** Soft80 评分函数：分数越低越好（对应规格 §12）。 */
export function scoreSoft80Candidate(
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

/** Soft80 硬性淘汰条件（对应规格 §13）。 */
export function candidateMeetsSoft80HardConstraints(analysis: BottleneckAnalysisSummary): boolean {
  if (analysis.optimalWinRate < 1) return false;
  if (analysis.normalDeadlockRate > 0.05) return false;
  if (analysis.bottleneckP50 == null) return false;
  return true;
}

/** Soft80 提前停止条件（对应规格 §28）。 */
export function candidateMeetsSoft80Targets(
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

/** Easy 评分函数（规格 §20）：通关率越高、死局与卡点越低越好。 */
export function scoreEasyCandidate(analysis: BottleneckAnalysisSummary): number {
  let score = 0;
  score += analysis.normalDeadlockRate * 10000;
  score += (1 - analysis.optimalWinRate) * 20000;
  score += analysis.bottleneckRate * 2000;
  score += (1 - analysis.winRate) * 5000;
  return score;
}

/** Easy 硬约束（规格 §21）：不要求存在持续卡点。 */
export function candidateMeetsEasyTargets(analysis: BottleneckAnalysisSummary): boolean {
  return analysis.optimalWinRate >= 1
    && analysis.normalDeadlockRate <= 0.01
    && analysis.winRate >= 0.98
    && analysis.bottleneckRate <= 0.10;
}

/** Hard80 评分函数（规格 §38）。 */
export function scoreHard80Candidate(
  analysis: BottleneckAnalysisSummary,
  allowForcedDeadlock: boolean
): number {
  const p50 = analysis.bottleneckP50;
  if (p50 == null) return 5000;
  let score = Math.abs(p50 - 0.80) * 1000;
  if (analysis.bottleneckRate < 0.90) score += (0.90 - analysis.bottleneckRate) * 1500;
  if (analysis.normalDeadlockRate < 0.45) score += (0.45 - analysis.normalDeadlockRate) * 1800;
  if (!allowForcedDeadlock && analysis.normalDeadlockRate > 0.85) {
    score += (analysis.normalDeadlockRate - 0.85) * 2500;
  }
  if (!allowForcedDeadlock && analysis.optimalWinRate < 0.05) score += 3000;
  if (analysis.dualOversizeOverlapProgress == null) score += 1500;
  if (analysis.minEffectiveRoadSlots != null && analysis.minEffectiveRoadSlots > 2) score += 800;
  return score;
}

/** Hard80 硬约束（规格 §39）：默认保留少量自然窄解。 */
export function candidateMeetsHard80Targets(
  analysis: BottleneckAnalysisSummary,
  allowForcedDeadlock: boolean
): boolean {
  const p50 = analysis.bottleneckP50;
  const inTime = p50 != null && p50 >= 0.76 && p50 <= 0.84;
  const rateOk = analysis.bottleneckRate >= 0.90;
  const deadlockOk = allowForcedDeadlock
    ? analysis.normalDeadlockRate >= 0.45
    : analysis.normalDeadlockRate >= 0.45
      && analysis.normalDeadlockRate <= 0.85
      && analysis.optimalWinRate >= 0.05;
  const structureOk = analysis.rareGateDeployProgress != null
    && analysis.dualOversizeOverlapProgress != null;
  const slotsOk = analysis.minEffectiveRoadSlots == null || analysis.minEffectiveRoadSlots <= 2;
  return inTime && rateOk && deadlockOk && structureOk && slotsOk;
}

/** 兼容旧名（deprecated wrapper）。 */
export function scoreBottleneckCandidate(
  analysis: BottleneckAnalysisSummary,
  target: BottleneckTargetOptions
): number {
  return scoreSoft80Candidate(analysis, target);
}

/** 兼容旧名（deprecated wrapper）。 */
export function candidateMeetsHardConstraints(analysis: BottleneckAnalysisSummary): boolean {
  return candidateMeetsSoft80HardConstraints(analysis);
}

/** 兼容旧名（deprecated wrapper）。 */
export function candidateMeetsTargets(
  analysis: BottleneckAnalysisSummary,
  target: BottleneckTargetOptions
): boolean {
  return candidateMeetsSoft80Targets(analysis, target);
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

interface EvalOptions {
  scorer?: (analysis: BottleneckAnalysisSummary, target: BottleneckTargetOptions) => number;
  meetsHard?: (analysis: BottleneckAnalysisSummary) => boolean;
  meetsTargets?: (analysis: BottleneckAnalysisSummary, target: BottleneckTargetOptions) => boolean;
}

function evaluateLayout(
  layout: BucketConfig[],
  context: BucketGenerationContext,
  opts: BucketGeneratorOptions,
  runsPerStrategy: number,
  seed: number,
  target: BottleneckTargetOptions,
  evalOpts: EvalOptions = {}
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
  const score = (evalOpts.scorer ?? scoreSoft80Candidate)(analysis, target);
  return {
    opts,
    layout,
    analysis,
    score,
    meetsHard: (evalOpts.meetsHard ?? candidateMeetsSoft80HardConstraints)(analysis),
    meetsTargets: (evalOpts.meetsTargets ?? candidateMeetsSoft80Targets)(analysis, target)
  };
}

function evaluateCandidate(
  context: BucketGenerationContext,
  opts: BucketGeneratorOptions,
  runsPerStrategy: number,
  seed: number,
  target: BottleneckTargetOptions,
  evalOpts: EvalOptions = {}
): EvaluatedCandidate {
  const profile = opts.profile ?? 'soft80';
  const result = profile === 'easy'
    ? generateEasyBucketLayout(context.columns, opts)
    : profile === 'hard80'
      ? generateHard80BaselineLayout(context.columns, opts)
      : generateBucketLayoutOnce(context.columns, opts);
  return evaluateLayout(result.buckets, context, opts, runsPerStrategy, seed, target, evalOpts);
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

function emptyTunedResult(
  baseOptions: BucketGeneratorOptions,
  layout: BucketConfig[],
  analysis: BottleneckAnalysisSummary | null,
  score: number,
  accepted: boolean,
  tried: number,
  warnings: string[],
  profile: BucketGenerationProfile
): TunedBucketLayoutResult {
  return {
    layout,
    score,
    parameters: {
      safeProgressPercent: baseOptions.safeProgressPercent,
      blockerWarmupProgress: baseOptions.blockerWarmupProgress ?? 0.74,
      blockerCount: baseOptions.lateBlockerCount,
      capacityDelayRatio: baseOptions.capacityDelayRatio / 100,
      bottleneckMode: profile === 'easy' ? 'capacity' : baseOptions.bottleneckMode
    },
    analysis,
    triedCandidates: tried,
    accepted,
    warnings
  };
}

/** Easy 模式自动验证（规格 §44/§45）：多策略验证，选通关率最高、死局最低的布局。 */
export function tuneEasyLayout(
  context: BucketGenerationContext,
  baseOptions: BucketGeneratorOptions,
  target: BottleneckTargetOptions
): TunedBucketLayoutResult {
  const seeds = [baseOptions.seed, baseOptions.seed + 7919, baseOptions.seed + 15937];
  const evalOpts: EvalOptions = {
    scorer: scoreEasyCandidate,
    meetsHard: () => true,
    meetsTargets: candidateMeetsEasyTargets
  };
  const quick = seeds.map((seed, index) => evaluateCandidate(
    context,
    { ...baseOptions, profile: 'easy', lateBlockerCount: 0, seed },
    target.quickRunsPerStrategy ?? 6,
    92731 + index,
    target,
    evalOpts
  )).sort((a, b) => scoreEasyCandidate(a.analysis) - scoreEasyCandidate(b.analysis));
  const best = quick[0] ?? null;
  if (!best) {
    return emptyTunedResult(baseOptions, [], null, Number.POSITIVE_INFINITY, false, 0, ['Easy 生成失败。'], 'easy');
  }
  const verified = evaluateCandidate(
    context,
    { ...best.opts, profile: 'easy' },
    target.finalRunsPerStrategy ?? 40,
    92731,
    target,
    evalOpts
  );
  const accepted = candidateMeetsEasyTargets(verified.analysis);
  const warnings: string[] = [];
  if (!accepted) {
    warnings.push('Easy 未完全达标（目标：通关率≥98%、常规死局≤1%、卡点率≤10%）。');
  }
  return emptyTunedResult(
    baseOptions,
    verified.layout,
    verified.analysis,
    scoreEasyCandidate(verified.analysis),
    accepted,
    quick.length,
    warnings,
    'easy'
  );
}

/** Hard80 模式自动验证（规格 §41/§42/§47）：结构生成 + 容量缩放搜索 + 强卡评分。 */
export function tuneHard80Layout(
  context: BucketGenerationContext,
  baseOptions: BucketGeneratorOptions,
  target: BottleneckTargetOptions,
  allowForcedDeadlock: boolean
): TunedBucketLayoutResult {
  const evalOpts: EvalOptions = {
    scorer: (analysis) => scoreHard80Candidate(analysis, allowForcedDeadlock),
    meetsHard: (analysis) => candidateMeetsHard80Targets(analysis, allowForcedDeadlock),
    meetsTargets: (analysis) => candidateMeetsHard80Targets(analysis, allowForcedDeadlock)
  };
  const scales: Array<{ rare: number; dual: number }> = [
    { rare: 1, dual: 1 },
    { rare: 0.8, dual: 1 },
    { rare: 1.2, dual: 1 },
    { rare: 1, dual: 0.8 },
    { rare: 1, dual: 1.2 }
  ];
  const quick = scales.map((scale, index) => evaluateCandidate(
    context,
    {
      ...baseOptions,
      profile: 'hard80',
      allowForcedDeadlock,
      rareCapacityScale: scale.rare,
      dualCapacityScale: scale.dual
    },
    target.quickRunsPerStrategy ?? 6,
    92731 + index,
    target,
    evalOpts
  )).sort((a, b) => scoreHard80Candidate(a.analysis, allowForcedDeadlock) - scoreHard80Candidate(b.analysis, allowForcedDeadlock));

  const downgraded = quick.some(candidate => candidate.layout.length === 0
    || candidate.opts.profile === 'hard80' && candidate.layout.every(bucket => bucket.gateRole == null));
  if (downgraded) {
    const soft = tuneBucketLayoutForTargetProgress(context, { ...baseOptions, profile: 'soft80' }, target);
    return {
      ...soft,
      warnings: ['Hard80 结构无法构造（缺少适合的稀有色或槽位），已降级为标准 80% 软卡。', ...soft.warnings]
    };
  }

  const best = quick[0] ?? null;
  if (!best) {
    return emptyTunedResult(baseOptions, [], null, Number.POSITIVE_INFINITY, false, 0, ['Hard80 生成失败。'], 'hard80');
  }
  const verified = evaluateCandidate(
    context,
    { ...best.opts, profile: 'hard80' },
    target.finalRunsPerStrategy ?? 40,
    92731,
    target,
    evalOpts
  );
  const accepted = candidateMeetsHard80Targets(verified.analysis, allowForcedDeadlock);
  const warnings: string[] = [];
  if (!accepted) {
    warnings.push('Hard80 未完全达标（目标：P50 76%～84%、卡点率≥90%、常规死局 45%～85%、保留少量自然窄解）。');
  }
  return emptyTunedResult(
    baseOptions,
    verified.layout,
    verified.analysis,
    scoreHard80Candidate(verified.analysis, allowForcedDeadlock),
    accepted,
    quick.length,
    warnings,
    'hard80'
  );
}

/** 统一入口：按 profile 分派 Easy / Soft80 / Hard80 生成与自动验证（规格 §43）。 */
export function generateAndTuneBucketLayout(
  context: BucketGenerationContext,
  baseOptions: BucketGeneratorOptions,
  target: GenerationTargetOptions
): TunedBucketLayoutResult {
  const profileTarget: BottleneckTargetOptions = {
    ...DEFAULT_BOTTLENECK_TARGET,
    targetBottleneckProgress: target.targetBottleneckProgress,
    bottleneckTolerance: target.bottleneckTolerance,
    quickRunsPerStrategy: target.quickRunsPerStrategy,
    finalRunsPerStrategy: target.finalRunsPerStrategy
  };
  switch (target.profile) {
    case 'easy':
      return tuneEasyLayout(context, { ...baseOptions, profile: 'easy', lateBlockerCount: 0 }, profileTarget);
    case 'hard80':
      return tuneHard80Layout(context, { ...baseOptions, profile: 'hard80' }, profileTarget, target.allowForcedDeadlock);
    case 'soft80':
    default:
      return tuneBucketLayoutForTargetProgress(context, { ...baseOptions, profile: 'soft80' }, profileTarget);
  }
}
