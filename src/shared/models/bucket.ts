import type { BottleneckMode, BucketPhase } from '../constants/gameplay';

export interface BucketConfig {
  row: number;
  col: number;
  colorId: number;
  num: number;
  mystery: boolean;
  phase: BucketPhase;
  order: number;
  note: string;
  /** 是否为首排贴合盒（v17 顺畅首排生成） */
  frontRow?: boolean;
  /** 渐进卡点：预热阶段预计先吸收的容量 */
  warmupFill?: number;
  /** 渐进卡点：预热后残留、等待后续同色人物的容量 */
  warmupResidual?: number;
}

export interface CapacityRules {
  maxCapacity: number;
  preferredCapacities: number[];
}

export interface BucketGeneratorConfig {
  safeProgressPercent: number;
  lateBlockerCount: number;
  bottleneckMode: BottleneckMode;
  capacityDelayRatio: number;
  /** 渐进卡点预热行数（1-4） */
  bottleneckWarmupRows: number;
}

export interface CapacitySettings {
  maxCapacity: number;
  preferredCapacities: number[];
}
