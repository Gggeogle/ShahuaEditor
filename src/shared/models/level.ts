import type { BottleneckMode } from '../constants/gameplay';
import type { BucketConfig, BucketGeneratorConfig, CapacityRules } from './bucket';

export type FitMode = 'cover' | 'contain' | 'stretch';

export interface ImageSourceConfig {
  fileName: string;
  gridSize: number;
  colorLimit: number;
  seed: number;
  fitMode: FitMode;
  transparentColorId: number;
  alphaThreshold: number;
  nearestNeighbor: boolean;
  cleanIsolatedPixels: boolean;
  /** 可选：图片相对源文件路径（编辑器项目规范）。 */
  relativePath?: string;
  /** 可选：图片内容哈希。 */
  fileHash?: string;
}

export interface SandGridData {
  width: number;
  height: number;
  colorIds: number[];
}

export interface UpperGridData {
  rows: number;
  cols: number;
  colorIds: number[];
}

export interface GameplayGravity {
  enabled: boolean;
  mode: string;
  preferOutwardSlide: boolean;
  allowOppositeSideFallback: boolean;
  allowDiagonalSlideAcrossAllRows: boolean;
  subSteps: number;
  emptyCellValue: number;
  updateMode: string;
  upperGridFeedOrder: string;
}

export interface GameplayConfig {
  type: string;
  roadCapacity: number;
  absorptionRows: number;
  gravity: GameplayGravity;
  progressCalculation: string;
  conveyorDirection: string;
  bucketMovement: string;
  bucketBehavior: string;
  layoutRule: string;
  winCondition: string;
  loseCondition: string;
}

export interface BucketGridData {
  rows: number;
  cols: number;
  fixedBucketCount: number;
  countRule: string;
  capacityRules: CapacityRules;
  spacingX: number;
  spacingY: number;
  generator: BucketGeneratorConfig;
  buckets: BucketConfig[];
}

export interface LevelMetadata {
  displayName: string;
  difficulty: string;
  tags: string[];
  enabled: boolean;
}

export interface AnalysisSettings {
  runsPerStrategy: number;
  seed: number;
  roadThreshold: number;
  choiceThreshold: number;
  maxSteps: number;
  bottleneckConfirmSteps: number;
  gravitySubSteps: number;
}

/**
 * 沙画运行时 JSON 的顶层附加字段（bg/id/init/line/list/max/random/reward 等）。
 * 导入时原样保留，导出时合并回运行时文件，保证往返不丢数据。
 */
export interface GameExportMeta {
  [key: string]: unknown;
}

/** 80% 卡点自动校准的调参元数据（保存在编辑器元数据 editor.generationMeta 中，游戏运行时忽略）。 */
export interface GenerationMeta {
  profile?: string;
  targetBottleneckProgress?: number;
  actualBottleneckP10?: number;
  actualBottleneckP50?: number;
  actualBottleneckP90?: number;
  bottleneckRate?: number;
  normalDeadlockRate?: number;
  optimalWinRate?: number;
  safeProgressPercent?: number;
  blockerWarmupProgress?: number;
  blockerCount?: number;
  capacityDelayRatio?: number;
  tuneScore?: number;
  tuneCandidates?: number;
  accepted?: boolean;
  /** Hard80 强卡分析结果。 */
  rareGateColorId?: number;
  hiddenPrimaryColorId?: number;
  dualOversizeColors?: [number, number];
  rareGateDeployProgress?: number;
  dualOversizeOverlapProgress?: number;
  maxConcurrentBlockedBuckets?: number;
  minEffectiveRoadSlots?: number;
  naturalPassRate?: number;
  requiresRescue?: boolean;
  hiddenColorIds?: number[];
  hiddenColorRatios?: number[];
  [key: string]: unknown;
}

/** 编辑源文件：编辑器唯一可信数据，保存完整、可回读。 */
export interface LevelSource {
  schemaVersion: number;
  levelId: string;
  runtimeConfigId: string;
  metadata: LevelMetadata;
  imageSource: ImageSourceConfig;
  sandGrid: SandGridData;
  upperGrid: UpperGridData;
  bucketGrid: BucketGridData;
  gameplay: GameplayConfig;
  analysisSettings: AnalysisSettings;
  /** 可选：沙画运行时 JSON 的顶层附加字段（往返保留）。 */
  gameExport?: GameExportMeta;
}

/** 游戏运行配置：由源文件自动生成，供游戏读取。 */
export interface RuntimeLevel {
  levelName: string;
  runtimeConfigId: string;
  imageSource: ImageSourceConfig;
  sandGrid: number[];
  upperGrid: number[];
  buckets: Array<Omit<BucketConfig, 'note'>>;
  sourceHash: string;
}

export interface GenerationEstimate {
  win: boolean;
  progress: number;
  cursor: number;
  roadCount: number;
  overflow?: boolean;
}

export interface BucketGenerationResult {
  buckets: BucketConfig[];
  warnings: string[];
  estimate: GenerationEstimate;
  counts: {
    safe: number;
    blocker: number;
    recovery: number;
    addedCapacity: number;
    replacedSlots: number;
    unresolvedColors: number[];
    actualSafeProgress: number;
    maxCapacity: number;
    preferredCapacities: number[];
  };
}
