import {
  ABSORPTION_ROWS_MAX,
  ABSORPTION_ROWS_MIN,
  DEFAULT_MAX_CAPACITY,
  GAMEPLAY_DEFAULTS,
  MAIN_GRID_SIZE,
  UPPER_ROWS_MAX
} from '../../shared/constants/gameplay';
import { clampInt, clampNumber } from '../../shared/utils/clamp';
import type { BucketConfig, BucketGeneratorConfig, CapacityRules } from '../../shared/models/bucket';
import type {
  AnalysisSettings,
  BucketGridData,
  GameExportMeta,
  GameplayConfig,
  ImageSourceConfig,
  LevelSource
} from '../../shared/models/level';
import { resampleGridColumns, resampleSquareColorGrid } from '../grid/grid-resampler';

export const CURRENT_SCHEMA_VERSION = 1;

/** 游戏旧版 sz_left：每个数字 = 50 粒沙子，旧方案 80 粒/行（8 个数字 = 5 行）。
 *  展开为 1 粒/格的补充网格，列数对齐主图案宽度，末行不足补 0。 */
function expandLegacySzLeft(values: ArrayLike<number>, cols: number): number[] {
  const total = values.length * 50;
  const rows = Math.ceil(total / cols);
  const grid = new Array<number>(rows * cols).fill(0);
  let cell = 0;
  for (let i = 0; i < values.length; i += 1) {
    const color = clampInt(values[i], 0, 18, 0);
    for (let n = 0; n < 50 && cell < grid.length; n += 1) {
      grid[cell] = color;
      cell += 1;
    }
  }
  return grid;
}

export function defaultGameplayConfig(): GameplayConfig {
  return {
    type: '颜色匹配＋队列选择＋空间管理',
    roadCapacity: GAMEPLAY_DEFAULTS.roadCapacity,
    absorptionRows: GAMEPLAY_DEFAULTS.absorptionRows,
    gravity: {
      enabled: GAMEPLAY_DEFAULTS.gravityEnabled,
      mode: 'vertical_fall_with_full_canvas_bidirectional_diagonal_spread',
      preferOutwardSlide: GAMEPLAY_DEFAULTS.preferOutwardSlide,
      allowOppositeSideFallback: GAMEPLAY_DEFAULTS.allowOppositeSideFallback,
      allowDiagonalSlideAcrossAllRows: true,
      subSteps: GAMEPLAY_DEFAULTS.gravitySubSteps,
      emptyCellValue: -1,
      updateMode: 'snapshot_and_reserved_targets',
      upperGridFeedOrder: '每列由靠近主图案的补充行开始，依次从顶部补入'
    },
    progressCalculation: '已消除人物数量 / 初始人物总数，包含主图案与上方补充颜色',
    conveyorDirection: 'left_to_right_loop',
    bucketMovement: '盒子从传送带左端上阵，持续从左向右移动，到达右端后回到左端循环',
    bucketBehavior: '盒子每移动一格会吸收当时图案最下方2排内的同色人物；吸收后整张画布的人物优先垂直下落，受阻时同时检查左下与右下；两侧都可落时优先向画布外侧分流，外侧受阻时允许向另一侧滑落，避免形成细长竖塔；上方补充颜色从顶部补入；容量满足后离场，未满足则继续循环并占用传送带位置',
    layoutRule: '0%-80%优先生成可顺利吸收并离场的盒子；80%后提前插入暂不可见颜色或容量暂时不足的盒子制造传送带占位卡点；盒子容量严格服从可配置最大容量，并优先使用配置的两个容量值；固定槽位不足时不突破最大容量、不新增盒子或调整行列',
    winCondition: '图案中的所有人物全部上车离开',
    loseCondition: '马路车辆达到上限，且场上不存在任何可继续上车或离场的车辆'
  };
}

export function defaultAnalysisSettings(): AnalysisSettings {
  return {
    runsPerStrategy: 50,
    seed: 92731,
    roadThreshold: 3,
    choiceThreshold: 2,
    maxSteps: 4000,
    bottleneckConfirmSteps: 3,
    gravitySubSteps: GAMEPLAY_DEFAULTS.gravitySubSteps
  };
}

export function defaultImageSource(): ImageSourceConfig {
  return {
    fileName: '',
    gridSize: MAIN_GRID_SIZE,
    colorLimit: 19,
    seed: 390840,
    fitMode: 'cover',
    transparentColorId: 11,
    alphaThreshold: 16,
    nearestNeighbor: true,
    cleanIsolatedPixels: true
  };
}

export function defaultCapacityRules(): CapacityRules {
  return { maxCapacity: DEFAULT_MAX_CAPACITY, preferredCapacities: [DEFAULT_MAX_CAPACITY, 100] };
}

export function defaultGenerator(): BucketGeneratorConfig {
  return {
    profile: 'soft80',
    safeProgressPercent: 74,
    lateBlockerCount: 2,
    bottleneckMode: 'capacity',
    capacityDelayRatio: 25,
    bottleneckWarmupRows: 2,
    hiddenColorCount: 3,
    hiddenPrimaryRatio: 0.45,
    reserveRareGateColor: true,
    allowForcedDeadlock: false
  };
}

function normalizeBuckets(
  rawBuckets: unknown,
  rows: number,
  cols: number,
  capacityRules: CapacityRules,
  colorOffset = 0
): BucketConfig[] {
  const buckets: BucketConfig[] = [];
  const sourceList = Array.isArray(rawBuckets) ? rawBuckets : [];
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const index = row * cols + col;
      const source = sourceList[index] && typeof sourceList[index] === 'object'
        ? sourceList[index] as Record<string, unknown>
        : {};
      buckets.push({
        row,
        col,
        // 游戏 JSON 中 BucketDef.colorId 为 1 基（编辑器色号 +1），导入时减 1 还原为 0～18。
        colorId: clampInt(source.colorId, colorOffset, 18 + colorOffset, colorOffset) - colorOffset,
        num: clampInt(source.num, 1, capacityRules.maxCapacity, Math.min(200, capacityRules.maxCapacity)),
        mystery: Boolean(source.mystery),
        phase: ['safe', 'blocker', 'recovery', 'manual'].includes(String(source.phase)) ? String(source.phase) as BucketConfig['phase'] : 'manual',
        order: Number.isFinite(Number(source.order)) ? Number(source.order) : index + 1,
        note: typeof source.note === 'string' ? source.note : ''
      });
    }
  }
  return buckets;
}

/**
 * 版本迁移：将任意历史格式（编辑器完整草稿 version 6、精简运行格式、
 * 顶层 buckets、数组或对象网格、旧尺寸主图案）统一迁移为当前 LevelSource。
 */
export function migrateLevelSource(raw: unknown): LevelSource {
  if (!raw || typeof raw !== 'object') throw new Error('JSON 根节点必须是对象。');
  const data = raw as Record<string, unknown>;

  const imageSourceRaw = (data.imageSource && typeof data.imageSource === 'object')
    ? data.imageSource as Record<string, unknown>
    : {};
  const declaredGridSize = clampInt(data.gridSize ?? imageSourceRaw.gridSize, 1, 512, MAIN_GRID_SIZE);
  const imageSource: ImageSourceConfig = {
    fileName: typeof imageSourceRaw.fileName === 'string' ? imageSourceRaw.fileName : '',
    gridSize: declaredGridSize,
    colorLimit: clampInt(imageSourceRaw.colorLimit, 2, 19, 19),
    seed: clampInt(imageSourceRaw.seed, -2147483648, 2147483647, 390840),
    fitMode: ['cover', 'contain', 'stretch'].includes(String(imageSourceRaw.fitMode)) ? String(imageSourceRaw.fitMode) as ImageSourceConfig['fitMode'] : 'cover',
    transparentColorId: clampInt(imageSourceRaw.transparentColorId, 0, 18, 11),
    alphaThreshold: clampInt(imageSourceRaw.alphaThreshold, 0, 254, 16),
    nearestNeighbor: imageSourceRaw.nearestNeighbor !== false,
    cleanIsolatedPixels: imageSourceRaw.cleanIsolatedPixels !== false
  };

  // ---- sandGrid（数组或对象，支持旧尺寸重采样） ----
  const sandSource = data.sandGrid;
  let sourceWidth = MAIN_GRID_SIZE;
  let sourceHeight = MAIN_GRID_SIZE;
  let gridSize = declaredGridSize;
  let sandColors: number[] = [];
  if (Array.isArray(sandSource)) {
    sourceWidth = sourceHeight = gridSize;
    sandColors = sandSource.map(value => clampInt(value, 0, 18, 0));
    if (sandColors.length !== sourceWidth * sourceHeight) {
      throw new Error(`sandGrid 长度应为 ${sourceWidth * sourceHeight}（${gridSize}×${gridSize}），当前 ${sandColors.length}。`);
    }
  } else if (sandSource && typeof sandSource === 'object') {
    const sand = sandSource as Record<string, unknown>;
    sourceWidth = clampInt(sand.width ?? imageSourceRaw.gridSize, 1, 512, declaredGridSize);
    sourceHeight = clampInt(sand.height ?? sourceWidth, 1, 512, sourceWidth);
    gridSize = sourceWidth;
    sandColors = Array.isArray(sand.colorIds) ? sand.colorIds.map(value => clampInt(value, 0, 18, 0)) : [];
    if (sourceWidth !== sourceHeight) throw new Error('当前编辑器只支持正方形 sandGrid。');
    if (sandColors.length !== sourceWidth * sourceHeight) {
      throw new Error(`sandGrid.colorIds 长度应为 ${sourceWidth * sourceHeight}。`);
    }
  } else {
    throw new Error('缺少 sandGrid 数据。');
  }
  imageSource.gridSize = gridSize;
  const normalizedSand = resampleSquareColorGrid(sandColors, sourceWidth, sourceWidth);

  // ---- upperGrid（数组或对象） ----
  const upperSource = data.sz_left ?? data.upperGrid;
  const isSandLeft = Array.isArray(data.sz_left);
  let upperRows = 0;
  let upperCols = sourceWidth;
  let upperColors: number[] = [];
  if (Array.isArray(upperSource)) {
    const length = upperSource.length;
    if (length === 0) {
      upperRows = 0;
      upperCols = gridSize;
      upperColors = [];
    } else if (isSandLeft) {
      // 游戏 sz_left：每个数字 = 50 粒沙子，旧方案 80 粒/行（8 个数字 = 5 行）。
      // 展开为 1 粒/格、主图案宽度的补充网格，使补充区列数对齐图案区域。
      upperCols = gridSize;
      upperRows = Math.ceil((length * 50) / gridSize);
      upperColors = expandLegacySzLeft(upperSource, gridSize);
    } else {
      // 编辑器自身补充网格：列数 = 主图案宽度；非整行时末行补 0。
      upperCols = gridSize;
      upperRows = Math.ceil(length / gridSize);
      upperColors = upperSource.map(value => clampInt(value, 0, 18, 0));
    }
    if (upperRows > UPPER_ROWS_MAX) throw new Error(`upperGrid 推算行数不能超过 ${UPPER_ROWS_MAX}。`);
  } else if (upperSource && typeof upperSource === 'object') {
    const upper = upperSource as Record<string, unknown>;
    upperRows = clampInt(upper.rows, 0, UPPER_ROWS_MAX, 0);
    upperCols = clampInt(upper.cols, 1, 512, sourceWidth);
    if (upperRows > 0 && upperCols !== sourceWidth) throw new Error('upperGrid.cols 必须与导入主图案列数一致。');
    upperColors = Array.isArray(upper.colorIds) ? upper.colorIds.map(value => clampInt(value, 0, 18, 0)) : [];
    if (upperRows > 0 && upperColors.length !== upperRows * upperCols) {
      throw new Error(`upperGrid.colorIds 长度应为 ${upperRows * upperCols}。`);
    }
  } else {
    upperRows = 0;
    upperCols = gridSize;
    upperColors = [];
  }
  const normalizedUpper = upperRows > 0
    ? resampleGridColumns(upperColors, upperRows, upperCols, gridSize)
    : new Uint8Array(0);

  // ---- bucketGrid / buckets ----
  const bucketGridRaw = (data.bucketGrid && typeof data.bucketGrid === 'object')
    ? data.bucketGrid as Record<string, unknown>
    : {};
  const topLevelBuckets = Array.isArray(data.buckets) ? data.buckets : [];
  const capacityRulesRaw = (bucketGridRaw.capacityRules && typeof bucketGridRaw.capacityRules === 'object')
    ? bucketGridRaw.capacityRules as Record<string, unknown>
    : (bucketGridRaw.generator && typeof bucketGridRaw.generator === 'object'
      ? (bucketGridRaw.generator as Record<string, unknown>).capacityRules as Record<string, unknown> | undefined
      : undefined) ?? {};
  const importedPreferred = Array.isArray(capacityRulesRaw.preferredCapacities)
    ? capacityRulesRaw.preferredCapacities.map(value => clampInt(value, 1, 99999, 200))
    : [200, 100];
  const topLevelMaxNum = topLevelBuckets.reduce((max, item) => {
    const num = Number((item as Record<string, unknown> | null)?.num);
    return Number.isFinite(num) && num > max ? num : max;
  }, 0);
  const maxCapacity = capacityRulesRaw.maxCapacity !== undefined
    ? clampInt(capacityRulesRaw.maxCapacity, 1, 99999, DEFAULT_MAX_CAPACITY)
    : Math.max(DEFAULT_MAX_CAPACITY, topLevelMaxNum);
  const capacityRules: CapacityRules = {
    maxCapacity,
    preferredCapacities: importedPreferred.length
      ? [...new Set(importedPreferred.filter(value => value <= maxCapacity))].slice(0, 4)
      : [Math.min(200, maxCapacity), Math.min(100, maxCapacity)]
  };

  const rawBucketsForRows = Array.isArray(bucketGridRaw.buckets) ? bucketGridRaw.buckets : topLevelBuckets;
  const inferredRows = rawBucketsForRows.length
    ? Math.max(0, ...rawBucketsForRows.map((bucket: unknown) => {
        const item = bucket as Record<string, unknown> | null;
        return clampInt(item?.row, 0, 49, 0);
      })) + 1
    : 10;
  const inferredCols = rawBucketsForRows.length
    ? Math.max(0, ...rawBucketsForRows.map((bucket: unknown) => {
        const item = bucket as Record<string, unknown> | null;
        return clampInt(item?.col, 0, 19, 0);
      })) + 1
    : 5;
  const bucketRows = clampInt(bucketGridRaw.rows, 1, 50, inferredRows);
  const bucketCols = clampInt(bucketGridRaw.cols, 1, 20, inferredCols);
  const generatorRaw = (bucketGridRaw.generator && typeof bucketGridRaw.generator === 'object')
    ? bucketGridRaw.generator as Record<string, unknown>
    : {};
  const generator: BucketGeneratorConfig = {
    profile: ['easy', 'soft80', 'hard80'].includes(String(generatorRaw.profile))
      ? String(generatorRaw.profile) as BucketGeneratorConfig['profile']
      : 'soft80',
    safeProgressPercent: clampInt(generatorRaw.safeProgressPercent, 50, 95, 74),
    lateBlockerCount: clampInt(generatorRaw.lateBlockerCount, 0, 4, 2),
    bottleneckMode: ['mixed', 'color', 'capacity'].includes(String(generatorRaw.bottleneckMode))
      ? String(generatorRaw.bottleneckMode) as BucketGeneratorConfig['bottleneckMode']
      : 'capacity',
    capacityDelayRatio: clampInt(generatorRaw.capacityDelayRatio, 10, 100, 25),
    bottleneckWarmupRows: clampInt(generatorRaw.bottleneckWarmupRows, 1, 4, 2),
    hiddenColorCount: clampInt(generatorRaw.hiddenColorCount, 2, 4, 3),
    hiddenPrimaryRatio: clampNumber(generatorRaw.hiddenPrimaryRatio, 0.3, 0.6, 0.45),
    reserveRareGateColor: generatorRaw.reserveRareGateColor !== false,
    allowForcedDeadlock: generatorRaw.allowForcedDeadlock === true
  };
  const buckets = normalizeBuckets(
    rawBucketsForRows,
    bucketRows,
    bucketCols,
    capacityRules,
    isSandLeft ? 1 : 0
  );
  const bucketGrid: BucketGridData = {
    rows: bucketRows,
    cols: bucketCols,
    fixedBucketCount: bucketRows * bucketCols,
    countRule: '盒子总数严格等于 rows × cols；所有盒子容量不得超过 capacityRules.maxCapacity；容量不足时只在固定槽位内重新分配，不新增盒子，不修改 rows 或 cols',
    capacityRules,
    spacingX: Number(clampNumber(bucketGridRaw.spacingX, -999, 999, 0.08).toFixed(4)),
    spacingY: Number(clampNumber(bucketGridRaw.spacingY, -999, 999, 0.08).toFixed(4)),
    generator,
    buckets
  };

  // ---- gameplay / analysisSettings ----
  const gameplayRaw = (data.gameplay && typeof data.gameplay === 'object')
    ? data.gameplay as Record<string, unknown>
    : {};
  const gravityRaw = (gameplayRaw.gravity && typeof gameplayRaw.gravity === 'object')
    ? gameplayRaw.gravity as Record<string, unknown>
    : {};
  const gameplay = defaultGameplayConfig();
  gameplay.gravity.enabled = gravityRaw.enabled !== false;
  gameplay.gravity.subSteps = clampInt(gravityRaw.subSteps, 1, 64, gameplay.gravity.subSteps);
  gameplay.roadCapacity = clampInt(gameplayRaw.roadCapacity ?? data.line, 1, 20, gameplay.roadCapacity);
  const editorRaw = (data.editor && typeof data.editor === 'object')
    ? data.editor as Record<string, unknown>
    : {};
  gameplay.absorptionRows = clampInt(
    gameplayRaw.absorptionRows ?? editorRaw.absorptionRows,
    ABSORPTION_ROWS_MIN,
    ABSORPTION_ROWS_MAX,
    gameplay.absorptionRows
  );

  const analysisRaw = (data.analysisSettings && typeof data.analysisSettings === 'object')
    ? data.analysisSettings as Record<string, unknown>
    : {};
  const analysisSettings: AnalysisSettings = {
    ...defaultAnalysisSettings(),
    runsPerStrategy: clampInt(analysisRaw.runsPerStrategy, 5, 500, 50),
    seed: clampInt(analysisRaw.seed, -2147483648, 2147483647, 92731),
    roadThreshold: clampInt(analysisRaw.roadThreshold, 2, 5, 3),
    choiceThreshold: clampInt(analysisRaw.choiceThreshold, 0, 5, 2),
    maxSteps: clampInt(analysisRaw.maxSteps, 100, 20000, 4000),
    bottleneckConfirmSteps: clampInt(analysisRaw.bottleneckConfirmSteps, 1, 10, 3),
    gravitySubSteps: clampInt(analysisRaw.gravitySubSteps, 1, 64, gameplay.gravity.subSteps)
  };

  const gameExport: GameExportMeta = {};
  const exportKeys = [
    'bg', 'id', 'init', 'level_prompt', 'line', 'list', 'max', 'next',
    'prompt', 'random', 'reward', 'times', 'ui', 'extraHiddenColors', 'szLeftRules', 'editor'
  ] as const;
  for (const key of exportKeys) {
    if (data[key] !== undefined) gameExport[key] = data[key];
  }

  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    levelId: String(data.levelId ?? data.levelName ?? (data.id !== undefined ? `Level_${data.id}` : '')).trim(),
    runtimeConfigId: String(data.runtimeConfigId ?? (data.id !== undefined ? String(data.id) : '')).trim(),
    metadata: {
      displayName: typeof data.metadata === 'object' && data.metadata && 'displayName' in data.metadata
        ? String((data.metadata as Record<string, unknown>).displayName ?? '')
        : '',
      difficulty: typeof data.metadata === 'object' && data.metadata && 'difficulty' in data.metadata
        ? String((data.metadata as Record<string, unknown>).difficulty ?? 'normal')
        : 'normal',
      tags: typeof data.metadata === 'object' && data.metadata && Array.isArray((data.metadata as Record<string, unknown>).tags)
        ? ((data.metadata as Record<string, unknown>).tags as unknown[]).map(String)
        : [],
      enabled: typeof data.metadata === 'object' && data.metadata && 'enabled' in data.metadata
        ? Boolean((data.metadata as Record<string, unknown>).enabled)
        : true
    },
    imageSource,
    sandGrid: {
      width: sourceWidth,
      height: sourceHeight,
      colorIds: Array.from(normalizedSand)
    },
    upperGrid: {
      rows: upperRows,
      cols: gridSize,
      colorIds: Array.from(normalizedUpper)
    },
    bucketGrid,
    gameplay,
    analysisSettings,
    gameExport
  };
}
