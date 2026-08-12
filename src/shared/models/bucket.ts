import type { BottleneckMode, BucketPhase } from '../constants/gameplay';

/** 生成模式：轻松通关 / 标准80%软卡 / 80%强卡（准硬锁）。 */
export type BucketGenerationProfile = 'easy' | 'soft80' | 'hard80';

/** blocker 的具体强卡类型。 */
export type BottleneckType =
  | 'capacity'
  | 'color'
  | 'rare_gate'
  | 'main_gate_followup'
  | 'dual_oversize_a'
  | 'dual_oversize_b';

/** Hard80 强卡结构中的角色。 */
export type GateRole = 'rare_front' | 'main_behind' | 'dual_a' | 'dual_b';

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
  /** 卡点类型：容量残留 / 颜色延迟 / Hard80 强卡结构角色。 */
  bottleneckType?: BottleneckType;
  /** 同一套强卡结构的组 ID。 */
  gateGroupId?: string;
  /** Hard80 中的角色。 */
  gateRole?: GateRole;
  /** 预计短时间内能够吸收到的沙量。 */
  shortTermSupply?: number;
  /** 桶进入后预计残留量。 */
  predictedResidual?: number;
  /** 预计需要滞留多少决策步。 */
  predictedResidencySteps?: number;
  /** 希望该 blocker 被玩家点出的平均进度（0～1）。 */
  targetDeployProgress?: number;
  /** 希望该 blocker 参与形成主压力的进度（0～1）。 */
  targetPressureProgress?: number;
  /** 容量残留比例 = 残留容量 / 桶容量。 */
  residualRatio?: number;
}

export interface CapacityRules {
  maxCapacity: number;
  preferredCapacities: number[];
}

export interface BucketGeneratorConfig {
  profile: BucketGenerationProfile;
  safeProgressPercent: number;
  lateBlockerCount: number;
  bottleneckMode: BottleneckMode;
  capacityDelayRatio: number;
  /** 渐进卡点预热行数（1-4） */
  bottleneckWarmupRows: number;
  /** 隐藏区自动生成时使用的颜色数量（2～4）。 */
  hiddenColorCount: number;
  /** 隐藏区第一主色目标占比。 */
  hiddenPrimaryRatio: number;
  /** 是否保留一个不进入隐藏区的后期稀有色。 */
  reserveRareGateColor: boolean;
  /** Hard80 是否允许真正无自然解。默认 false。 */
  allowForcedDeadlock: boolean;
}

export interface CapacitySettings {
  maxCapacity: number;
  preferredCapacities: number[];
}
