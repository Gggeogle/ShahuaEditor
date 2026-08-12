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
  }>>;
  road: Array<{
    bucketIndex: number;
    colorId: number;
    capacity: number;
    filled: number;
    position: number;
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
