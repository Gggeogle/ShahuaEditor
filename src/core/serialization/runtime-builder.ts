import { ABSORPTION_ROWS, ROAD_CAPACITY } from '../../shared/constants/gameplay';
import type { LevelSource, RuntimeLevel } from '../../shared/models/level';

/** 游戏直接读取的关卡文件（用户的模板格式，无 sourceHash）。 */
export interface SandRuntimeLevel {
  bg: string;
  id: number;
  init: number;
  level_prompt: number;
  line: number;
  list: number;
  max: number;
  next: number;
  prompt: number;
  random: number[];
  reward: number;
  buckets: Array<{ row: number; col: number; colorId: number; num: number; type: number }>;
  sz_left: number[];
  extraHiddenColors: unknown[];
  szLeftRules: Record<string, unknown>;
  times: number;
  ui: string;
  gridSize: number;
  sandGrid: number[];
  editor: Record<string, unknown>;
}

/**
 * 由源文件生成游戏运行配置。
 * 保持与原版 exportJson 输出兼容：
 * sandGrid / upperGrid 精简为纯数字数组，保留顶层 buckets（剔除 note）。
 * sourceHash 用于确认运行配置与源文件一致。
 */
export function buildRuntimeLevel(source: LevelSource, sourceHash = ''): RuntimeLevel {
  return {
    levelName: source.levelId,
    runtimeConfigId: source.runtimeConfigId,
    imageSource: { ...source.imageSource },
    sandGrid: Array.from(source.sandGrid.colorIds),
    upperGrid: Array.from(source.upperGrid.colorIds),
    buckets: source.bucketGrid.buckets.map(({ note: _note, ...rest }) => ({ ...rest })),
    sourceHash
  };
}

export function runtimeGridSize(source: LevelSource): number {
  return source.sandGrid.width;
}

/**
 * 将编辑器内部状态导出为沙画运行时格式（与用户上传的 level_x_runtime.json 一致）：
 * upperGrid 输出为 sz_left；buckets 仅保留 row/col/colorId/num/type；
 * 顶层附加字段（bg/id/line/list/random 等）保留自导入或使用默认值。
 */
function levelIdNumber(source: LevelSource): number | null {
  const runtime = Number(source.runtimeConfigId);
  if (Number.isInteger(runtime) && runtime > 0) return runtime;
  const match = String(source.levelId).match(/(\d+)\s*$/);
  if (match) return Number(match[1]);
  const idNum = Number(source.gameExport?.id);
  if (Number.isInteger(idNum) && idNum > 0) return idNum;
  return null;
}

/** 把补充网格（1 粒/格）压缩为游戏 sz_left：每 50 粒连续同色 = 1 个数字，不足 50 向上取整。 */
function compressToSzLeft(cells: ArrayLike<number>): number[] {
  const result: number[] = [];
  let runColor = -1;
  let runCount = 0;
  const flush = (): void => {
    if (runCount <= 0) return;
    const count = Math.max(1, Math.ceil(runCount / 50));
    for (let k = 0; k < count; k += 1) result.push(runColor);
  };
  for (let i = 0; i < cells.length; i += 1) {
    const color = cells[i];
    if (color !== runColor) {
      flush();
      runColor = color;
      runCount = 1;
    } else {
      runCount += 1;
    }
  }
  flush();
  return result;
}

export function buildGameLevel(source: LevelSource): SandRuntimeLevel {
  const gridSize = source.sandGrid.width;
  const roadCapacity = source.gameplay?.roadCapacity ?? ROAD_CAPACITY;
  const meta = source.gameExport ?? {};
  const num = (key: string, fallback: number): number => {
    const raw = meta[key];
    return Number.isFinite(Number(raw)) ? Number(raw) : fallback;
  };
  const str = (key: string, fallback: string): string =>
    typeof meta[key] === 'string' ? String(meta[key]) : fallback;
  const szLeftRules = meta.szLeftRules && typeof meta.szLeftRules === 'object'
    ? { extraColorPercents: {}, maxRunRows: 8, maxSwitches: 8, wholeRows: true, ...(meta.szLeftRules as Record<string, unknown>) }
    : { extraColorPercents: {}, maxRunRows: 8, maxSwitches: 8, wholeRows: true };
  const editorMeta = meta.editor && typeof meta.editor === 'object'
    ? { ...(meta.editor as Record<string, unknown>) }
    : {};

  return {
    bg: str('bg', '1'),
    id: levelIdNumber(source) ?? num('id', 0),
    init: num('init', roadCapacity),
    level_prompt: num('level_prompt', 1),
    line: num('line', roadCapacity),
    list: num('list', source.bucketGrid.cols),
    max: num('max', 8),
    next: num('next', roadCapacity),
    prompt: num('prompt', 1),
    random: Array.isArray(meta.random) ? meta.random as number[] : [1, 20, 20],
    reward: num('reward', 1),
    buckets: source.bucketGrid.buckets.map(bucket => ({
      row: bucket.row,
      col: bucket.col,
      colorId: bucket.colorId + 1,
      num: bucket.num,
      type: bucket.mystery ? 1 : 0
    })),
    sz_left: compressToSzLeft(source.upperGrid.colorIds),
    extraHiddenColors: Array.isArray(meta.extraHiddenColors) ? meta.extraHiddenColors : [],
    szLeftRules,
    times: num('times', 1),
    ui: str('ui', '1'),
    gridSize,
    sandGrid: Array.from(source.sandGrid.colorIds),
    editor: {
      hasSandGrid: true,
      colorMode: 'colorSHCfg_0_18',
      note: 'sandGrid is for editor preview/edit; sandGrid and sz_left use color ids 0-18, BucketDef.colorId is 1-based.',
      ...editorMeta,
      absorptionRows: source.gameplay?.absorptionRows ?? ABSORPTION_ROWS,
      roadCapacity
    }
  };
}
