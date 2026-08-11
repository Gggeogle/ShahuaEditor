import type { BucketConfig, BucketGeneratorConfig, CapacityRules } from '../../shared/models/bucket';
import type {
  AnalysisSettings,
  GameExportMeta,
  GameplayConfig,
  ImageSourceConfig,
  LevelSource
} from '../../shared/models/level';
import { CURRENT_SCHEMA_VERSION, migrateLevelSource } from './migrations';
import type { EditorGrids } from '../grid/grid-editor';

export interface LevelDocument {
  grids: EditorGrids;
  buckets: BucketConfig[];
  bucketRows: number;
  bucketCols: number;
  capacityRules: CapacityRules;
  spacingX: number;
  spacingY: number;
  generator: BucketGeneratorConfig;
  imageSource: ImageSourceConfig;
  gameplay: GameplayConfig;
  analysisSettings: AnalysisSettings;
}

export interface LevelDocumentInput {
  levelId: string;
  runtimeConfigId: string;
  displayName: string;
  difficulty?: string;
  tags?: string[];
  enabled?: boolean;
  gameExport?: GameExportMeta;
  document: LevelDocument;
}

export function parseLevelSource(raw: unknown): LevelSource {
  const migrated = migrateLevelSource(raw);
  if (!migrated.levelId) migrated.levelId = 'Level_New';
  if (!migrated.metadata.displayName) migrated.metadata.displayName = migrated.levelId;
  return migrated;
}

/** 将编辑器内存文档构建为 LevelSource（保存时唯一可信源）。 */
export function buildLevelSource(input: LevelDocumentInput): LevelSource {
  const { levelId, runtimeConfigId, displayName, difficulty = 'normal', tags = [], enabled = true } = input;
  const { document } = input;
  const { grids, buckets, bucketRows, bucketCols } = document;
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    levelId,
    runtimeConfigId,
    metadata: { displayName: displayName || levelId, difficulty, tags, enabled },
    imageSource: { ...document.imageSource, gridSize: grids.size },
    sandGrid: {
      width: grids.size,
      height: grids.size,
      colorIds: Array.from(grids.sandGrid)
    },
    upperGrid: {
      rows: grids.upperRows,
      cols: grids.size,
      colorIds: Array.from(grids.upperGrid)
    },
    bucketGrid: {
      rows: bucketRows,
      cols: bucketCols,
      fixedBucketCount: bucketRows * bucketCols,
      countRule: '盒子总数严格等于 rows × cols；所有盒子容量不得超过 capacityRules.maxCapacity；容量不足时只在固定槽位内重新分配，不新增盒子，不修改 rows 或 cols',
      capacityRules: { ...document.capacityRules, preferredCapacities: [...document.capacityRules.preferredCapacities] },
      spacingX: document.spacingX,
      spacingY: document.spacingY,
      generator: { ...document.generator },
      buckets: buckets.map(bucket => ({
        row: bucket.row,
        col: bucket.col,
        colorId: bucket.colorId,
        num: bucket.num,
        mystery: bucket.mystery,
        phase: bucket.phase,
        order: bucket.order,
        note: bucket.note
      }))
    },
    gameplay: structuredClone(document.gameplay),
    analysisSettings: { ...document.analysisSettings },
    gameExport: input.gameExport ? { ...input.gameExport } : undefined
  };
}

/** 将 LevelSource 还原为编辑器内存文档。 */
export function applyLevelSource(source: LevelSource): LevelDocument {
  const { bucketGrid, sandGrid, upperGrid, imageSource, gameplay, analysisSettings } = source;
  return {
    grids: {
      size: sandGrid.width,
      upperRows: upperGrid.rows,
      sandGrid: new Uint8Array(sandGrid.colorIds),
      upperGrid: new Uint8Array(upperGrid.colorIds)
    },
    buckets: bucketGrid.buckets.map(bucket => ({ ...bucket })),
    bucketRows: bucketGrid.rows,
    bucketCols: bucketGrid.cols,
    capacityRules: {
      maxCapacity: bucketGrid.capacityRules.maxCapacity,
      preferredCapacities: [...bucketGrid.capacityRules.preferredCapacities]
    },
    spacingX: bucketGrid.spacingX,
    spacingY: bucketGrid.spacingY,
    generator: { ...bucketGrid.generator },
    imageSource: { ...imageSource },
    gameplay: structuredClone(gameplay),
    analysisSettings: { ...analysisSettings }
  };
}
