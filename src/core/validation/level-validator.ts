import { COLOR_LIMIT, UPPER_ROWS_MAX } from '../../shared/constants/gameplay';
import type { LevelSource, RuntimeLevel } from '../../shared/models/level';
import type { ValidationIssue, ValidationReport } from '../../shared/models/project';
import { validateCapacityCoverage } from './capacity-validator';

function colorIdsValid(colors: ArrayLike<number>): boolean {
  for (let i = 0; i < colors.length; i += 1) {
    const id = colors[i];
    if (id < 0 || id >= COLOR_LIMIT) return false;
  }
  return true;
}

/** 校验编辑源文件（结构 + 业务规则）。 */
export function validateLevelSource(source: LevelSource): ValidationReport {
  const issues: ValidationIssue[] = [];
  const add = (severity: 'error' | 'warning', code: string, message: string, path?: string) => {
    issues.push({ severity, code, message, path });
  };

  if (!source.levelId || !String(source.levelId).trim()) add('error', 'missing_level_id', 'levelId 不能为空。', 'levelId');
  if (!source.runtimeConfigId || !String(source.runtimeConfigId).trim()) add('error', 'missing_runtime_id', 'runtimeConfigId 不能为空。', 'runtimeConfigId');
  if (source.schemaVersion !== 1) add('error', 'unsupported_schema', `不支持的 schemaVersion：${source.schemaVersion}。`, 'schemaVersion');

  const sand = source.sandGrid;
  if (!sand || sand.width < 1 || sand.width > 512 || sand.width !== sand.height) {
    add('error', 'sand_size', '主图案必须是 1～512 的正方形网格（width 与 height 一致）。', 'sandGrid');
  }
  if (!sand || sand.colorIds.length !== sand.width * sand.height) {
    add('error', 'sand_length', `sandGrid.colorIds 长度必须为 ${sand.width}×${sand.height} = ${sand.width * sand.height}。`, 'sandGrid.colorIds');
  } else if (sand && !colorIdsValid(sand.colorIds)) {
    add('error', 'sand_color_range', `sandGrid 颜色编号必须为 0～${COLOR_LIMIT - 1}。`, 'sandGrid.colorIds');
  }

  const upper = source.upperGrid;
  if (!upper || upper.cols !== sand.width) {
    add('error', 'upper_cols', `upperGrid 列数必须与主图案一致（${sand.width}）。`, 'upperGrid.cols');
  }
  if (upper) {
    if (upper.rows < 0 || upper.rows > UPPER_ROWS_MAX) add('error', 'upper_rows', `upperGrid 行数必须为 0～${UPPER_ROWS_MAX}。`, 'upperGrid.rows');
    if (upper.rows > 0 && upper.colorIds.length !== upper.rows * upper.cols) {
      add('error', 'upper_length', `upperGrid.colorIds 长度必须等于 rows × cols（${upper.rows}×${upper.cols}）。`, 'upperGrid.colorIds');
    } else if (!colorIdsValid(upper.colorIds)) {
      add('error', 'upper_color_range', `upperGrid 颜色编号必须为 0～${COLOR_LIMIT - 1}。`, 'upperGrid.colorIds');
    }
  }

  const bucketGrid = source.bucketGrid;
  if (!bucketGrid) {
    add('error', 'missing_bucket_grid', '缺少 bucketGrid。');
  } else {
    const { rows, cols, buckets } = bucketGrid;
    if (rows < 1 || rows > 50) add('error', 'bucket_rows', `bucketGrid.rows 必须为 1～50，当前 ${rows}。`, 'bucketGrid.rows');
    if (cols < 1 || cols > 20) add('error', 'bucket_cols', `bucketGrid.cols 必须为 1～20，当前 ${cols}。`, 'bucketGrid.cols');
    const slotCount = rows * cols;
    if (buckets.length !== slotCount) {
      add('error', 'bucket_count', `桶数量必须等于 rows × cols（${slotCount}），当前 ${buckets.length}。`, 'bucketGrid.buckets');
    }
    const seen = new Set<string>();
    const maxCapacity = bucketGrid.capacityRules?.maxCapacity ?? 200;
    buckets.forEach((bucket, index) => {
      const key = `${bucket.row},${bucket.col}`;
      if (seen.has(key)) add('error', 'bucket_duplicate_position', `桶坐标 [${bucket.row}, ${bucket.col}] 重复。`, `bucketGrid.buckets[${index}]`);
      seen.add(key);
      if (bucket.row < 0 || bucket.row >= rows || bucket.col < 0 || bucket.col >= cols) {
        add('error', 'bucket_out_of_range', `桶 [${bucket.row}, ${bucket.col}] 超出布局范围。`, `bucketGrid.buckets[${index}]`);
      }
      if (bucket.colorId < 0 || bucket.colorId >= COLOR_LIMIT) {
        add('error', 'bucket_color_range', `桶颜色编号必须为 0～${COLOR_LIMIT - 1}。`, `bucketGrid.buckets[${index}].colorId`);
      }
      if (!Number.isInteger(bucket.num) || bucket.num < 1) {
        add('error', 'bucket_num_positive', `桶容量必须为正整数，当前 ${bucket.num}。`, `bucketGrid.buckets[${index}].num`);
      } else if (bucket.num > maxCapacity) {
        add('error', 'bucket_num_over_max', `桶容量 ${bucket.num} 超过最大容量 ${maxCapacity}。`, `bucketGrid.buckets[${index}].num`);
      }
    });
  }

  if (sand && upper && bucketGrid) {
    const coverage = validateCapacityCoverage(sand.colorIds, upper.colorIds, bucketGrid.buckets, false);
    issues.push(...coverage.issues);
  }

  return { valid: issues.every(issue => issue.severity !== 'error'), issues };
}

/** 校验游戏运行配置（供批量构建前检查）。 */
export function validateRuntimeLevel(runtime: RuntimeLevel): ValidationReport {
  const issues: ValidationIssue[] = [];
  const add = (severity: 'error' | 'warning', code: string, message: string, path?: string) => {
    issues.push({ severity, code, message, path });
  };

  if (!runtime.levelName || !runtime.runtimeConfigId) {
    add('error', 'missing_runtime_ids', '运行配置缺少 levelName 或 runtimeConfigId。');
  }
  const runtimeSize = Math.round(Math.sqrt(runtime.sandGrid.length));
  if (runtimeSize * runtimeSize !== runtime.sandGrid.length) {
    add('error', 'runtime_sand_length', 'sandGrid 长度必须是平方数（正方形网格）。', 'sandGrid');
  } else if (!colorIdsValid(runtime.sandGrid)) {
    add('error', 'runtime_sand_color_range', `sandGrid 颜色编号必须为 0～${COLOR_LIMIT - 1}。`, 'sandGrid');
  }
  if (runtime.upperGrid.length % runtimeSize !== 0) {
    add('error', 'runtime_upper_length', `upperGrid 长度必须为 ${runtimeSize} 的整数倍。`, 'upperGrid');
  } else if (!colorIdsValid(runtime.upperGrid)) {
    add('error', 'runtime_upper_color_range', `upperGrid 颜色编号必须为 0～${COLOR_LIMIT - 1}。`, 'upperGrid');
  }
  const seen = new Set<string>();
  runtime.buckets.forEach((bucket, index) => {
    const key = `${bucket.row},${bucket.col}`;
    if (seen.has(key)) add('error', 'runtime_bucket_duplicate', `运行配置桶坐标 [${bucket.row}, ${bucket.col}] 重复。`, `buckets[${index}]`);
    seen.add(key);
    if (!Number.isInteger(bucket.num) || bucket.num < 1) {
      add('error', 'runtime_bucket_num', `桶容量必须为正整数，当前 ${bucket.num}。`, `buckets[${index}].num`);
    }
    if (bucket.colorId < 0 || bucket.colorId >= COLOR_LIMIT) {
      add('error', 'runtime_bucket_color', `桶颜色编号必须为 0～${COLOR_LIMIT - 1}。`, `buckets[${index}].colorId`);
    }
  });
  return { valid: issues.every(issue => issue.severity !== 'error'), issues };
}
