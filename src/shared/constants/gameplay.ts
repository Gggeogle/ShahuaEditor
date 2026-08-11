/**
 * 玩法固定规则常量。修改游戏规则时优先改动这里，
 * 再检查 core 层中引用这些常量的算法。
 */
export const EMPTY_CELL = -1;
export const MAIN_GRID_SIZE = 40;
export const MAIN_GRID_SIZE_MIN = 20;
export const MAIN_GRID_SIZE_MAX = 160;
export const COLOR_LIMIT = 19;
export const ROAD_CAPACITY = 6;
export const ROAD_CAPACITY_MIN = 1;
export const ROAD_CAPACITY_MAX = 20;
export const ABSORPTION_ROWS = 2;
export const ABSORPTION_ROWS_MIN = 1;
export const ABSORPTION_ROWS_MAX = 20;
export const UPPER_ROWS_MAX = 512;
/** 补充区 1 个逻辑行（sz_left 的 1 行）对应的物理行数：1 行 = 8 数字 = 400 粒 = 5 条主图案宽度的物理行。 */
export const PHYSICAL_ROWS_PER_LOGICAL_ROW = 5;
/** 补充区逻辑行数上限（物理行 = 逻辑行 × 5，最大 500 ≤ UPPER_ROWS_MAX）。 */
export const UPPER_LOGICAL_ROWS_MAX = 100;
export const BUCKET_ROWS_MAX = 50;
export const BUCKET_COLS_MAX = 20;
export const DEFAULT_MAX_CAPACITY = 200;
export const UNDO_LIMIT = 50;
export const GRAVITY_SUBSTEPS_DEFAULT = 12;
export const BATCH_RUNS_DEFAULT = 50;
export const BATCH_SEED_DEFAULT = 92731;

export type BottleneckMode = 'mixed' | 'color' | 'capacity';
export type BucketPhase = 'safe' | 'blocker' | 'recovery' | 'manual';

export const BUCKET_PHASE_NAMES: Record<BucketPhase, string> = {
  safe: '顺畅',
  blocker: '卡点',
  recovery: '解锁',
  manual: '手动'
};

export interface BatchStrategyDef {
  id: 'optimal' | 'visible' | 'small' | 'risk';
  name: string;
  description: string;
}

export const BATCH_STRATEGIES: readonly BatchStrategyDef[] = [
  { id: 'optimal', name: '最优离场', description: '使用前瞻评分，优先保证可解性、释放槽位并避免同色容量过度占用' },
  { id: 'visible', name: '可见贪心', description: '优先选择底部2排当前出现数量最多的颜色' },
  { id: 'small', name: '小容量优先', description: '优先上阵容量较小且当前有匹配人物的盒子' },
  { id: 'risk', name: '风险混合', description: '多数时候选择有效颜色，少量提前上阵暂不可见颜色' }
];

export const NORMAL_STRATEGY_IDS = ['optimal', 'visible', 'small'] as const;

export interface GameplayDefaults {
  roadCapacity: number;
  absorptionRows: number;
  gravityEnabled: boolean;
  gravitySubSteps: number;
  preferOutwardSlide: boolean;
  allowOppositeSideFallback: boolean;
}

export const GAMEPLAY_DEFAULTS: GameplayDefaults = {
  roadCapacity: ROAD_CAPACITY,
  absorptionRows: ABSORPTION_ROWS,
  gravityEnabled: true,
  gravitySubSteps: GRAVITY_SUBSTEPS_DEFAULT,
  preferOutwardSlide: true,
  allowOppositeSideFallback: true
};
