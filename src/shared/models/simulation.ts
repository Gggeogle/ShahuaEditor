import type { BucketPhase } from '../constants/gameplay';
import type { AnalysisSettings } from './level';

export interface GravityState {
  width: number;
  height: number;
  grid: Int16Array;
  hiddenQueues: number[][];
  hiddenOffsets: Uint16Array;
}

export interface GravityConfig {
  enabled: boolean;
  subSteps: number;
}

export interface GravityResult {
  moved: number;
  injected: number;
  stable: boolean;
}

export interface RoadBucket {
  id: string;
  sourceRow: number;
  sourceCol: number;
  colorId: number;
  capacity: number;
  filled: number;
  position: number;
  lastPosition: number;
  justWrapped: boolean;
  mystery: boolean;
  phase: BucketPhase;
  order: number;
  note: string;
}

/** 精确玩法模拟会话（纯数据，不含 DOM 与计时器）。 */
export interface GameplaySession {
  gridSize: number;
  roadCapacity: number;
  absorptionRows: number;
  grid: Int16Array;
  hiddenQueues: number[][];
  hiddenOffsets: Uint16Array;
  queues: RoadBucket[][];
  road: RoadBucket[];
  completed: number;
  stepCount: number;
  initialPeople: number;
  gravityStable: boolean;
  initialized: boolean;
  message: string;
}

export interface SimulationStepResult {
  absorbed: number;
  completed: number;
  gravity: GravityResult;
  message: string;
  status: 'win' | 'deadlock' | 'running' | 'empty';
}

export interface BatchRunState {
  roadCapacity: number;
  absorptionRows: number;
  columns: number[][];
  queues: Array<Array<{
    bucketIndex: number;
    sourceRow: number;
    sourceCol: number;
    colorId: number;
    capacity: number;
    filled: number;
    position: number;
    bottleneckType?: string;
    gateGroupId?: string;
    gateRole?: string;
  }>>;
  road: Array<{
    bucketIndex: number;
    colorId: number;
    capacity: number;
    filled: number;
    position: number;
    bottleneckType?: string;
    gateGroupId?: string;
    gateRole?: string;
  }>;
  completed: number;
  initialPeople: number;
  removed: number;
  decisionSteps: number;
  physicsSteps: number;
  gravityStable: boolean;
  firstBottleneckProgress: number | null;
  deadlockProgress: number | null;
  bottleneckSamples: number;
  bottleneckRoadSum: number;
  bottleneckChoiceSum: number;
  firstRecoverySteps: number | null;
  bottleneckActiveSince: number | null;
  deploymentProgress: Map<number, number>;
  stagnantSteps: number;
  stagnationStartProgress: number | null;
  bottleneckCandidateStreak: number;
  bottleneckCandidateStartProgress: number | null;
  /** Hard80：峰值阻塞桶数。 */
  peakBlockedBuckets: number;
  /** Hard80：最低有效槽位（可吸收桶 + 空槽）。 */
  minEffectiveRoadSlots: number | null;
  /** Hard80：稀有门闩首次上阵进度。 */
  rareGateDeployProgress: number | null;
  /** Hard80：稀有门闩最长连续驻留决策步。 */
  rareGateMaxResidencySteps: number;
  rareGateResidencySteps: number;
  /** Hard80：双大桶同时滞留的首次进度与累计步数。 */
  dualOversizeOverlapProgress: number | null;
  dualOversizeOverlapSteps: number;
  /** Hard80：同时在场强卡桶峰值。 */
  maxConcurrentHardBlockers: number;
}

export interface BatchRunResult {
  strategyId: string;
  outcome: 'win' | 'deadlock' | 'timeout';
  win: boolean;
  hardDeadlock: boolean;
  timeout: boolean;
  finalProgress: number;
  firstBottleneckProgress: number | null;
  deadlockProgress: number | null;
  averageBottleneckRoad: number | null;
  averageBottleneckChoices: number | null;
  firstRecoverySteps: number | null;
  deploymentProgress: Map<number, number>;
  decisionSteps: number;
  peakBlockedBuckets: number;
  minEffectiveRoadSlots: number | null;
  rareGateDeployProgress: number | null;
  rareGateMaxResidencySteps: number;
  dualOversizeOverlapProgress: number | null;
  dualOversizeOverlapSteps: number;
  maxConcurrentHardBlockers: number;
}

export interface StrategyStats {
  id: string;
  name: string;
  description: string;
  runs: number;
  wins: number;
  deadlocks: number;
  timeouts: number;
  bottleneckProgresses: number[];
  deadlockProgresses: number[];
  finalProgressSum: number;
  bottleneckRoadSum: number;
  bottleneckRoadCount: number;
  bottleneckChoiceSum: number;
  bottleneckChoiceCount: number;
}

export interface BucketRange {
  count: number;
  sum: number;
  min: number;
  max: number;
}

/** 每个桶位置在多条玩家路径下的上阵进度区间。 */
export interface BucketDeploymentRange {
  bucketIndex: number;
  count: number;
  minProgress: number | null;
  averageProgress: number | null;
  maxProgress: number | null;
  span: number | null;
}

/** 统一的卡点分析结果摘要（供自动调参器使用）。 */
export interface BottleneckAnalysisSummary {
  totalRuns: number;
  winRate: number;
  normalDeadlockRate: number;
  allDeadlockRate: number;
  bottleneckRate: number;
  bottleneckP10: number | null;
  bottleneckP50: number | null;
  bottleneckP90: number | null;
  deadlockP50: number | null;
  optimalWinRate: number;
  bucketRanges: BucketDeploymentRange[];
  /** Hard80：稀有门闩平均首次上阵进度。 */
  rareGateDeployProgress: number | null;
  /** Hard80：双大桶同时滞留的平均首次进度。 */
  dualOversizeOverlapProgress: number | null;
  /** Hard80：平均峰值阻塞桶数。 */
  maxConcurrentBlockedBuckets: number;
  /** Hard80：平均最低有效槽位。 */
  minEffectiveRoadSlots: number | null;
  /** 自然通过率（= 最优策略通关率）。 */
  naturalPassRate: number;
  /** Hard80：是否需要广告救援（双大桶重叠且有效槽位≤2）。 */
  requiresRescue: boolean;
}

export interface BatchAnalysisResult {
  totalRuns: number;
  totalWins: number;
  totalDeadlocks: number;
  totalTimeouts: number;
  bottleneckProgresses: number[];
  deadlockProgresses: number[];
  strategyStats: Record<string, StrategyStats>;
  bucketRanges: BucketRange[];
  hard: {
    peakBlockedBuckets: number;
    minEffectiveRoadSlots: number | null;
    rareGateDeployProgress: number | null;
    rareGateMaxResidencySteps: number;
    dualOversizeOverlapProgress: number | null;
    dualOversizeOverlapSteps: number;
    maxConcurrentHardBlockers: number;
    rareGateDeploySamples: number;
    dualOverlapSamples: number;
  };
  settings: AnalysisSettings;
}

export interface BatchAnalysisSettings {
  runsPerStrategy: number;
  seed: number;
  roadThreshold: number;
  choiceThreshold: number;
  maxSteps: number;
  bottleneckConfirmSteps: number;
  gravitySubSteps: number;
}
