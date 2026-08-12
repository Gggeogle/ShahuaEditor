import {
  ABSORPTION_ROWS,
  ABSORPTION_ROWS_MAX,
  ABSORPTION_ROWS_MIN,
  COLOR_LIMIT,
  MAIN_GRID_SIZE,
  MAIN_GRID_SIZE_MAX,
  MAIN_GRID_SIZE_MIN,
  PHYSICAL_ROWS_PER_LOGICAL_ROW,
  ROAD_CAPACITY,
  ROAD_CAPACITY_MAX,
  ROAD_CAPACITY_MIN,
  UPPER_LOGICAL_ROWS_MAX,
  UPPER_ROWS_MAX,
  UNDO_LIMIT
} from '../../shared/constants/gameplay';
import type { BucketConfig, BucketGeneratorConfig, CapacityRules } from '../../shared/models/bucket';
import type {
  AnalysisSettings,
  GameExportMeta,
  GameplayConfig,
  GenerationMeta,
  ImageSourceConfig
} from '../../shared/models/level';
import type { BatchAnalysisResult, GameplaySession, SimulationStepResult } from '../../shared/models/simulation';
import type { BucketGenerationResult } from '../../shared/models/level';
import type { LevelDocument } from '../../core/serialization/source-serializer';
import type { EditorTarget, GridSnapshot } from '../../core/grid/grid-editor';
import {
  createGridSnapshot,
  floodFillAt,
  interpolatePaint,
  paintCellAt,
  restoreGridSnapshot
} from '../../core/grid/grid-editor';
import { resampleSquareColorGrid, resizeUpperColumns, resizeUpperRows } from '../../core/grid/grid-resampler';
import { getBucketSlotCount, makeDefaultBucket, normalizeBuckets } from '../../core/buckets/bucket-capacity';
import { generateBucketLayout, plannerTotalCounts, seededRandom } from '../../core/buckets/bucket-generator';
import {
  generateEasyBucketLayout,
  generateHard80BaselineLayout
} from '../../core/buckets/bucket-generator';
import { buildSimulationColumns } from '../../core/simulation/gravity-engine';
import { autoUpperRowColors } from '../../core/grid/templates';
import {
  analyzeMainColorProfiles,
  generateUpperColorPlan,
  type UpperColorPlanResult
} from '../../core/grid/upper-color-planner';
import { clampInt } from '../../shared/utils/clamp';
import {
  advanceSimulationStep,
  createGameplaySession,
  deploySimulationBucket,
  gameplayPeopleCount,
  gameplayQueueCount,
  mergeSameColorRoadBuckets,
  resetGameplaySession,
  simulationProgressInfo
} from '../../core/simulation/gameplay-engine';
import { countGridColors } from '../../core/grid/grid-editor';
import { applyLevelSource } from '../../core/serialization/source-serializer';
import type { LevelSource } from '../../shared/models/level';

export interface EditorState {
  levelId: string;
  runtimeConfigId: string;
  displayName: string;
  gameExport: GameExportMeta;
  generationMeta: GenerationMeta | null;
  document: LevelDocument;
  selectedMainColor: number;
  selectedBucketIndex: number;
  simulation: GameplaySession;
  batchResults: BatchAnalysisResult | null;
  batchRunning: boolean;
  batchCancelRequested: boolean;
  batchStale: boolean;
  dirty: boolean;
  statusMessage: string;
}

function emptySession(): GameplaySession {
  return {
    gridSize: MAIN_GRID_SIZE,
    roadCapacity: ROAD_CAPACITY,
    absorptionRows: ABSORPTION_ROWS,
    grid: new Int16Array(0),
    hiddenQueues: [],
    hiddenOffsets: new Uint16Array(0),
    queues: [],
    road: [],
    completed: 0,
    stepCount: 0,
    initialPeople: 0,
    gravityStable: true,
    initialized: false,
    message: '模拟尚未初始化。'
  };
}

export class EditorStore {
  private undoStack: GridSnapshot[] = [];
  private redoStack: GridSnapshot[] = [];
  private listeners = new Set<() => void>();
  private upperPlan: UpperColorPlanResult | null = null;

  state: EditorState = {
    levelId: '',
    runtimeConfigId: '',
    displayName: '',
    gameExport: {},
    generationMeta: null,
    document: {
      grids: { size: MAIN_GRID_SIZE, upperRows: 0, sandGrid: new Uint8Array(MAIN_GRID_SIZE * MAIN_GRID_SIZE), upperGrid: new Uint8Array(0) },
      buckets: [],
      bucketRows: 10,
      bucketCols: 5,
      capacityRules: { maxCapacity: 200, preferredCapacities: [200, 100] },
      spacingX: 0.08,
      spacingY: 0.08,
      generator: {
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
      },
      imageSource: { fileName: '', gridSize: MAIN_GRID_SIZE, colorLimit: 19, seed: 390840, fitMode: 'cover', transparentColorId: 11, alphaThreshold: 16, nearestNeighbor: true, cleanIsolatedPixels: true },
      gameplay: {} as GameplayConfig,
      analysisSettings: {} as AnalysisSettings
    },
    selectedMainColor: 0,
    selectedBucketIndex: 0,
    simulation: emptySession(),
    batchResults: null,
    batchRunning: false,
    batchCancelRequested: false,
    batchStale: false,
    dirty: false,
    statusMessage: '编辑器已就绪。'
  };

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emit(): void {
    for (const listener of this.listeners) listener();
  }

  loadDocument(
    levelId: string,
    runtimeConfigId: string,
    displayName: string,
    document: LevelDocument,
    gameExport: GameExportMeta = {},
    generationMeta: GenerationMeta | null = null
  ): void {
    this.undoStack = [];
    this.redoStack = [];
    this.state.levelId = levelId;
    this.state.runtimeConfigId = runtimeConfigId;
    this.state.displayName = displayName;
    this.state.gameExport = { ...gameExport };
    this.state.generationMeta = generationMeta ? { ...generationMeta } : null;
    this.state.document = document;
    this.state.selectedMainColor = 0;
    this.state.selectedBucketIndex = 0;
    this.state.dirty = false;
    this.state.statusMessage = `已加载关卡 ${levelId}。`;
    this.state.simulation = createGameplaySession(
      document.grids,
      normalizeBuckets(document.buckets, document.bucketRows, document.bucketCols, document.capacityRules),
      document.bucketRows,
      document.bucketCols,
      document.gameplay?.roadCapacity ?? ROAD_CAPACITY,
      document.gameplay?.absorptionRows ?? ABSORPTION_ROWS
    );
    this.state.batchResults = null;
    this.state.batchStale = false;
    this.emit();
  }

  /** 从 LevelSource 加载关卡（导入 JSON / 切换关卡），默认标记为未保存修改。 */
  loadLevelSource(source: LevelSource, markAsDirty = true): void {
    const document = applyLevelSource(source);
    const editorMeta = source.gameExport?.editor && typeof source.gameExport.editor === 'object'
      ? source.gameExport.editor as Record<string, unknown>
      : {};
    const generationMeta = editorMeta.generationMeta && typeof editorMeta.generationMeta === 'object'
      ? editorMeta.generationMeta as GenerationMeta
      : null;
    this.loadDocument(
      source.levelId,
      source.runtimeConfigId,
      source.metadata.displayName || source.levelId,
      document,
      source.gameExport ?? {},
      generationMeta
    );
    if (markAsDirty) this.markDirty(`已导入 ${source.levelId}。`);
  }

  /** 修改关卡 ID（保存时源文件名会跟随变化）。 */
  setLevelId(levelId: string): void {
    const next = String(levelId).trim();
    if (next === this.state.levelId) return;
    this.state.levelId = next;
    this.markDirty(`关卡 ID 已改为 ${next}，保存后文件名将同步更新。`);
  }

  /** 修改运行配置 ID。 */
  setRuntimeConfigId(runtimeConfigId: string): void {
    const next = String(runtimeConfigId).trim();
    if (next === this.state.runtimeConfigId) return;
    this.state.runtimeConfigId = next;
    this.markDirty('运行配置 ID 已修改。');
  }

  /** 图片量化完成后写入主图案网格。 */
  setSandGridFromImage(grid: Uint8Array, fileName: string): void {
    this.state.document.grids.sandGrid = grid;
    this.state.document.imageSource.fileName = fileName;
    this.undoStack = [];
    this.redoStack = [];
    this.resetSimulation();
    this.markDirty(`已根据 ${fileName || '导入图片'} 重新生成 ${grid.length} 格图案。`);
  }

  markDirty(message?: string): void {
    this.state.dirty = true;
    if (message) this.state.statusMessage = message;
    if (this.state.batchResults && !this.state.batchRunning) this.state.batchStale = true;
    this.emit();
  }

  markSaved(message?: string): void {
    this.state.dirty = false;
    if (message) this.state.statusMessage = message;
    this.emit();
  }

  getGrids() {
    return this.state.document.grids;
  }

  getColorCounts(scope: 'main' | 'upper' | 'total' = 'total'): number[] {
    const grids = this.state.document.grids;
    const main = countGridColors(grids.sandGrid, COLOR_LIMIT);
    const upper = countGridColors(grids.upperGrid, COLOR_LIMIT);
    if (scope === 'main') return main;
    if (scope === 'upper') return upper;
    return main.map((count, id) => count + upper[id]);
  }

  setImageSource(patch: Partial<ImageSourceConfig>): void {
    Object.assign(this.state.document.imageSource, patch);
    this.markDirty('图片量化参数已修改。');
  }

  setCapacityRules(patch: Partial<CapacityRules>): void {
    const rules = this.state.document.capacityRules;
    if (patch.maxCapacity !== undefined) rules.maxCapacity = patch.maxCapacity;
    if (patch.preferredCapacities !== undefined) rules.preferredCapacities = patch.preferredCapacities;
    const next = normalizeBuckets(
      this.state.document.buckets,
      this.state.document.bucketRows,
      this.state.document.bucketCols,
      rules
    );
    this.state.document.buckets = next;
    this.state.selectedBucketIndex = Math.min(this.state.selectedBucketIndex, Math.max(0, next.length - 1));
    this.markDirty('盒子最大容量或优先容量已修改。');
  }

  setGenerator(patch: Partial<BucketGeneratorConfig>): void {
    Object.assign(this.state.document.generator, patch);
    this.markDirty('生成参数已修改。');
  }

  setSpacing(spacingX: number, spacingY: number): void {
    this.state.document.spacingX = spacingX;
    this.state.document.spacingY = spacingY;
    this.markDirty('盒子间距已修改。');
  }

  resizeUpperRows(newRows: number): void {
    const grids = this.state.document.grids;
    const oldRows = grids.upperRows;
    const rows = Math.max(0, Math.min(UPPER_ROWS_MAX, Math.floor(Number(newRows)) || 0));
    if (rows === oldRows) return;
    grids.upperGrid = resizeUpperRows(grids.upperGrid, oldRows, rows, grids.size);
    grids.upperRows = rows;
    this.undoStack = [];
    this.redoStack = [];
    this.resetSimulation();
    const logical = Math.max(0, Math.ceil(rows / PHYSICAL_ROWS_PER_LOGICAL_ROW));
    this.markDirty(`上方补充已调整为 ${logical} 个数字 × ${grids.size} 列（每个数字 ${grids.size * PHYSICAL_ROWS_PER_LOGICAL_ROW} 粒 = ${PHYSICAL_ROWS_PER_LOGICAL_ROW} 行）。`);
  }

  /** 按 sz_left 逻辑行调整补充行数：1 逻辑行 = 5 条物理行（400 粒 @80 列）。*/
  resizeUpperLogicalRows(newLogicalRows: number): void {
    const grids = this.state.document.grids;
    const currentLogical = Math.max(0, Math.ceil(grids.upperRows / PHYSICAL_ROWS_PER_LOGICAL_ROW));
    const logical = clampInt(newLogicalRows, 0, UPPER_LOGICAL_ROWS_MAX, currentLogical);
    if (logical === currentLogical && grids.upperRows % PHYSICAL_ROWS_PER_LOGICAL_ROW === 0) return;
    this.resizeUpperRows(logical * PHYSICAL_ROWS_PER_LOGICAL_ROW);
  }

  /** 调整主图案网格尺寸（同时按列重采样上方补充网格，更新 imageSource.gridSize）。*/
  resizeMainGrid(newSize: number): void {
    const grids = this.state.document.grids;
    const size = clampInt(newSize, MAIN_GRID_SIZE_MIN, MAIN_GRID_SIZE_MAX, grids.size);
    if (size === grids.size) return;
    grids.sandGrid = resampleSquareColorGrid(grids.sandGrid, grids.size, size);
    grids.upperGrid = resizeUpperColumns(grids.upperRows, grids.size, size, grids.upperGrid);
    grids.size = size;
    this.state.document.imageSource.gridSize = size;
    this.undoStack = [];
    this.redoStack = [];
    this.resetSimulation();
    this.markDirty(`主图案网格已调整为 ${size}×${size}。`);
  }

  /** 修改上方补充某一行的整行颜色。*/
  setUpperRowColor(row: number, colorId: number): void {
    const grids = this.state.document.grids;
    if (row < 0 || row >= grids.upperRows) return;
    const color = clampInt(colorId, 0, COLOR_LIMIT - 1, 0);
    const offset = row * grids.size;
    let changed = false;
    for (let x = 0; x < grids.size; x += 1) {
      if (grids.upperGrid[offset + x] !== color) {
        grids.upperGrid[offset + x] = color;
        changed = true;
      }
    }
    if (changed) {
      this.resetSimulation();
      this.markDirty(`上方补充第 ${row + 1} 行颜色已修改。`);
    }
  }

  /** 移动上方补充的某一整行到新位置（用于拖拽排序）。*/
  moveUpperRow(fromRow: number, toRow: number): void {
    const grids = this.state.document.grids;
    const rows = grids.upperRows;
    if (rows <= 0) return;
    const from = Math.max(0, Math.min(rows - 1, Math.floor(Number(fromRow)) || 0));
    const to = Math.max(0, Math.min(rows - 1, Math.floor(Number(toRow)) || 0));
    if (from === to) return;
    const cols = grids.size;
    const rowsData: Uint8Array[] = [];
    for (let y = 0; y < rows; y += 1) {
      rowsData.push(grids.upperGrid.slice(y * cols, (y + 1) * cols));
    }
    const moved = rowsData.splice(from, 1)[0];
    if (!moved) return;
    rowsData.splice(to, 0, moved);
    const next = new Uint8Array(rows * cols);
    rowsData.forEach((rowData, y) => next.set(rowData, y * cols));
    grids.upperGrid = next;
    this.resetSimulation();
    this.markDirty(`上方补充第 ${from + 1} 行已移动到第 ${to + 1} 行。`);
  }

  /** 修改补充区某一逻辑行（sz_left 1 行 = 5 条物理行）的整行颜色。*/
  setUpperLogicalRowColor(row: number, colorId: number): void {
    const grids = this.state.document.grids;
    const start = row * PHYSICAL_ROWS_PER_LOGICAL_ROW;
    const end = Math.min(grids.upperRows, start + PHYSICAL_ROWS_PER_LOGICAL_ROW);
    if (row < 0 || start >= grids.upperRows) return;
    const color = clampInt(colorId, 0, COLOR_LIMIT - 1, 0);
    let changed = false;
    for (let y = start; y < end; y += 1) {
      const offset = y * grids.size;
      for (let x = 0; x < grids.size; x += 1) {
        if (grids.upperGrid[offset + x] !== color) {
          grids.upperGrid[offset + x] = color;
          changed = true;
        }
      }
    }
    if (changed) {
      this.resetSimulation();
      this.markDirty(`数字 ${row + 1} 颜色已修改（${(end - start) * grids.size} 粒 = ${PHYSICAL_ROWS_PER_LOGICAL_ROW} 行）。`);
    }
  }

  /** 移动补充区某一逻辑行（5 条物理行为一块）到新位置，用于拖拽排序。*/
  moveUpperLogicalRow(fromRow: number, toRow: number): void {
    const grids = this.state.document.grids;
    const per = PHYSICAL_ROWS_PER_LOGICAL_ROW;
    const logicalCount = Math.max(0, Math.ceil(grids.upperRows / per));
    if (logicalCount <= 1) return;
    const from = Math.max(0, Math.min(logicalCount - 1, Math.floor(Number(fromRow)) || 0));
    const to = Math.max(0, Math.min(logicalCount - 1, Math.floor(Number(toRow)) || 0));
    if (from === to) return;
    const cols = grids.size;
    const blocks: Uint8Array[] = [];
    for (let l = 0; l < logicalCount; l += 1) {
      const start = l * per;
      const end = Math.min(grids.upperRows, start + per);
      blocks.push(grids.upperGrid.slice(start * cols, end * cols));
    }
    const moved = blocks.splice(from, 1)[0];
    if (!moved) return;
    blocks.splice(to, 0, moved);
    const next = new Uint8Array(grids.upperGrid.length);
    let offset = 0;
    for (const block of blocks) {
      next.set(block, offset);
      offset += block.length;
    }
    grids.upperGrid = next;
    this.resetSimulation();
    this.markDirty(`数字 ${from + 1} 已移动到第 ${to + 1} 位。`);
  }

  /** 自动生成上方补充颜色：每行一个颜色，优先使用主图案中出现过的颜色。*/
  autoGenerateUpperColors(): void {
    const grids = this.state.document.grids;
    if (grids.upperRows <= 0) {
      this.state.statusMessage = '请先设置上方补充颜色行数（大于 0）。';
      this.emit();
      return;
    }
    const counts = this.getColorCounts('main');
    const active = counts.map((count, id) => count > 0 ? id : -1).filter(id => id >= 0);
    const logicalCount = Math.max(0, Math.ceil(grids.upperRows / PHYSICAL_ROWS_PER_LOGICAL_ROW));
    const profiles = analyzeMainColorProfiles(grids.sandGrid, grids.size);
    const generator = this.state.document.generator;
    const plan = generateUpperColorPlan(
      logicalCount,
      profiles.length ? profiles : active.map(colorId => ({
        colorId,
        totalCount: 1,
        totalRatio: 1 / Math.max(1, active.length),
        bottomRatio: 1,
        sideRatio: 0,
        topRatio: 0,
        centerRatio: 0,
        earlyExposureScore: 1,
        lateExposureScore: 0
      })),
      {
        colorCount: (generator.hiddenColorCount as 2 | 3 | 4) || 3,
        primaryRatio: generator.hiddenPrimaryRatio || 0.45,
        reserveRareColor: generator.reserveRareGateColor,
        seed: this.state.document.imageSource.seed
      }
    );
    this.upperPlan = plan;
    for (let l = 0; l < logicalCount; l += 1) {
      const colorId = plan.rowColors[l] ?? 0;
      const start = l * PHYSICAL_ROWS_PER_LOGICAL_ROW;
      const end = Math.min(grids.upperRows, start + PHYSICAL_ROWS_PER_LOGICAL_ROW);
      for (let y = start; y < end; y += 1) {
        for (let x = 0; x < grids.size; x += 1) grids.upperGrid[y * grids.size + x] = colorId;
      }
    }
    this.resetSimulation();
    this.markDirty(`已按 ${plan.selectedColors.length} 色隐藏区计划生成上方补充颜色（主色 ${plan.primaryColorId}${plan.reservedRareColorId != null ? `，保留稀有色 ${plan.reservedRareColorId}` : ''}）。`);
  }

  /** 最近一次隐藏区颜色计划（供 Hard80 门闩/主色大桶使用）。 */
  getUpperColorPlan(): UpperColorPlanResult | null {
    return this.upperPlan;
  }

  /** 设置传送带容量（1～20）。*/
  setRoadCapacity(value: number): void {
    const capacity = clampInt(value, ROAD_CAPACITY_MIN, ROAD_CAPACITY_MAX, ROAD_CAPACITY);
    const doc = this.state.document;
    if (!doc.gameplay) doc.gameplay = {} as GameplayConfig;
    doc.gameplay.roadCapacity = capacity;
    this.resetSimulation();
    this.markDirty(`传送带容量已设为 ${capacity} 个盒子。`);
  }

  /** 设置底部检测（吸收）区域行数（1～10）。*/
  setAbsorptionRows(value: number): void {
    const rows = clampInt(value, ABSORPTION_ROWS_MIN, ABSORPTION_ROWS_MAX, ABSORPTION_ROWS);
    const doc = this.state.document;
    if (!doc.gameplay) doc.gameplay = {} as GameplayConfig;
    doc.gameplay.absorptionRows = rows;
    this.resetSimulation();
    this.markDirty(`底部检测（吸收）区域已设为 ${rows} 排。`);
  }

  pushUndoSnapshot(): void {
    this.undoStack.push(createGridSnapshot(this.state.document.grids));
    if (this.undoStack.length > UNDO_LIMIT) this.undoStack.shift();
    this.redoStack.length = 0;
  }

  paint(target: EditorTarget, cell: { x: number; y: number }, colorId: number, brushSize: number): boolean {
    const changed = paintCellAt(this.state.document.grids, target, cell, colorId, brushSize);
    if (changed) this.markDirty('沙画网格已修改。');
    return changed;
  }

  paintStroke(
    target: EditorTarget,
    from: { x: number; y: number },
    to: { x: number; y: number },
    colorId: number,
    brushSize: number
  ): boolean {
    const changed = interpolatePaint(this.state.document.grids, target, from, to, colorId, brushSize);
    if (changed) this.markDirty('沙画网格已修改。');
    return changed;
  }

  floodFill(target: EditorTarget, cell: { x: number; y: number }, colorId: number, replaceAll: boolean): boolean {
    const before = createGridSnapshot(this.state.document.grids);
    const changed = floodFillAt(this.state.document.grids, target, cell, colorId, replaceAll);
    if (changed) {
      this.undoStack.push(before);
      if (this.undoStack.length > UNDO_LIMIT) this.undoStack.shift();
      this.redoStack.length = 0;
      this.markDirty('已使用油漆桶修改图案。');
    }
    return changed;
  }

  undo(): void {
    const snapshot = this.undoStack.pop();
    if (!snapshot) return;
    this.redoStack.push(createGridSnapshot(this.state.document.grids));
    restoreGridSnapshot(this.state.document.grids, snapshot);
    this.resetSimulation();
    this.markDirty('已撤销一次网格编辑。');
  }

  redo(): void {
    const snapshot = this.redoStack.pop();
    if (!snapshot) return;
    this.undoStack.push(createGridSnapshot(this.state.document.grids));
    restoreGridSnapshot(this.state.document.grids, snapshot);
    this.resetSimulation();
    this.markDirty('已重做一次网格编辑。');
  }

  get undoCount(): number { return this.undoStack.length; }
  get redoCount(): number { return this.redoStack.length; }

  resizeBuckets(rows: number, cols: number): void {
    const doc = this.state.document;
    const oldRows = doc.bucketRows;
    const oldCols = doc.bucketCols;
    const oldBuckets = doc.buckets;
    const next: BucketConfig[] = [];
    const settings = doc.capacityRules;
    for (let row = 0; row < rows; row += 1) {
      for (let col = 0; col < cols; col += 1) {
        if (row < oldRows && col < oldCols) {
          const source = oldBuckets[row * oldCols + col];
          next.push({ ...source, row, col });
        } else {
          next.push(makeDefaultBucket(row, col, settings));
        }
      }
    }
    doc.bucketRows = rows;
    doc.bucketCols = cols;
    doc.buckets = normalizeBuckets(next, rows, cols, settings);
    this.state.selectedBucketIndex = Math.min(this.state.selectedBucketIndex, Math.max(0, next.length - 1));
    this.resetSimulation();
    this.markDirty(`盒子布局已调整为 ${rows} 行 × ${cols} 列。`);
  }

  getSelectedBucket(): BucketConfig | null {
    return this.state.document.buckets[this.state.selectedBucketIndex] ?? null;
  }

  selectBucket(index: number): void {
    if (index < 0 || index >= this.state.document.buckets.length) return;
    this.state.selectedBucketIndex = index;
    this.emit();
  }

  updateSelectedBucket(patch: Partial<BucketConfig>): void {
    const bucket = this.getSelectedBucket();
    if (!bucket) return;
    Object.assign(bucket, patch);
    if (Object.prototype.hasOwnProperty.call(patch, 'colorId') || Object.prototype.hasOwnProperty.call(patch, 'num')) {
      bucket.phase = 'manual';
      bucket.note = '手动修改';
    }
    this.resetSimulation();
    this.markDirty(`已修改盒子 [${bucket.row}, ${bucket.col}]。`);
  }

  autoDistribute(): BucketGenerationResult {
    const doc = this.state.document;
    if (!doc.buckets.length || this.state.document.grids.sandGrid.length === 0) {
      return {
        buckets: doc.buckets,
        warnings: ['当前图案没有人物数据。'],
        estimate: { win: false, progress: 0, cursor: 0, roadCount: 0 },
        counts: {
          safe: 0, blocker: 0, recovery: 0, addedCapacity: 0, replacedSlots: 0,
          unresolvedColors: [], actualSafeProgress: 0,
          maxCapacity: doc.capacityRules.maxCapacity,
          preferredCapacities: doc.capacityRules.preferredCapacities
        }
      };
    }
    const columns = buildSimulationColumns(doc.grids);
    const plan = this.upperPlan;
    const profile = doc.generator.profile ?? 'soft80';
    const commonOptions = {
      safeProgressPercent: doc.generator.safeProgressPercent,
      lateBlockerCount: doc.generator.lateBlockerCount,
      bottleneckMode: doc.generator.bottleneckMode,
      capacityDelayRatio: doc.generator.capacityDelayRatio,
      warmupRows: doc.generator.bottleneckWarmupRows,
      seed: doc.imageSource.seed,
      rows: doc.bucketRows,
      cols: doc.bucketCols,
      capacitySettings: doc.capacityRules,
      absorptionRows: doc.gameplay?.absorptionRows ?? ABSORPTION_ROWS,
      roadCapacity: doc.gameplay?.roadCapacity ?? ROAD_CAPACITY,
      profile,
      hiddenColorIds: plan?.selectedColors ?? [],
      hiddenPrimaryColorId: plan?.primaryColorId ?? -1,
      reservedRareColorId: plan?.reservedRareColorId ?? null,
      allowForcedDeadlock: doc.generator.allowForcedDeadlock
    };
    const result = profile === 'easy'
      ? generateEasyBucketLayout(columns, commonOptions)
      : profile === 'hard80'
        ? generateHard80BaselineLayout(columns, commonOptions)
        : generateBucketLayout(columns, commonOptions);
    doc.buckets = result.buckets;
    this.state.selectedBucketIndex = 0;
    this.resetSimulation();
    const profileName = profile === 'easy' ? '轻松通关' : profile === 'hard80' ? '80%强卡' : '80%软卡';
    this.markDirty(`已按「${profileName}」模式生成盒子布局。`);
    return result;
  }

  /** 应用自动校准后的桶布局，并保存调参元数据。 */
  applyGeneratedLayout(buckets: BucketConfig[], meta: GenerationMeta | null): void {
    const doc = this.state.document;
    doc.buckets = normalizeBuckets(buckets, doc.bucketRows, doc.bucketCols, doc.capacityRules);
    this.state.selectedBucketIndex = 0;
    this.state.generationMeta = meta ? { ...meta } : null;
    this.resetSimulation();
    this.markDirty('已应用自动校准后的桶布局。');
  }

  randomizeBucketColors(): void {
    const doc = this.state.document;
    const counts = this.getColorCounts();
    const activeIds = counts.map((count, id) => count > 0 ? id : -1).filter(id => id >= 0);
    const ids = activeIds.length ? activeIds : Array.from({ length: COLOR_LIMIT }, (_, id) => id);
    const random = seededRandom(doc.imageSource.seed);
    doc.buckets.forEach((bucket, index) => {
      bucket.colorId = ids[Math.floor(random() * ids.length)] ?? 0;
      bucket.phase = 'manual';
      bucket.order = index + 1;
      bucket.note = '随机颜色';
    });
    this.resetSimulation();
    this.markDirty('已随机调整盒子颜色。');
  }

  resetBuckets(): void {
    const doc = this.state.document;
    doc.buckets = [];
    for (let row = 0; row < doc.bucketRows; row += 1) {
      for (let col = 0; col < doc.bucketCols; col += 1) {
        doc.buckets.push(makeDefaultBucket(row, col, doc.capacityRules));
      }
    }
    this.state.selectedBucketIndex = 0;
    this.resetSimulation();
    this.markDirty('盒子布局已重置。');
  }

  resetSimulation(): void {
    const doc = this.state.document;
    this.state.simulation = resetGameplaySession(
      this.state.simulation,
      doc.grids,
      normalizeBuckets(doc.buckets, doc.bucketRows, doc.bucketCols, doc.capacityRules),
      doc.bucketRows,
      doc.bucketCols,
      doc.gameplay?.roadCapacity ?? ROAD_CAPACITY,
      doc.gameplay?.absorptionRows ?? ABSORPTION_ROWS
    );
    this.emit();
  }

  deployBucket(col: number): boolean {
    const result = deploySimulationBucket(this.state.simulation, col);
    this.emit();
    return result.ok;
  }

  advanceStep(): SimulationStepResult {
    const config = {
      enabled: this.state.document.gameplay?.gravity?.enabled !== false,
      subSteps: this.state.document.gameplay?.gravity?.subSteps ?? 12
    };
    const result = advanceSimulationStep(this.state.simulation, config);
    this.emit();
    return result;
  }

  /** 玩法模拟：合成传送带上 ≥3 个同色桶（容量与已吸收 = 各组之和）。 */
  mergeRoadBuckets(): { merged: number; freedSlots: number } {
    const result = mergeSameColorRoadBuckets(this.state.simulation);
    if (result.merged > 0) {
      this.state.simulation.message = `合成：${result.merged} 组同色桶已合成大桶（容量 = 各组容量之和），释放 ${result.freedSlots} 个传送带槽位。`;
    }
    this.emit();
    return result;
  }

  get simPeopleCount(): number { return gameplayPeopleCount(this.state.simulation); }
  get simQueueCount(): number { return gameplayQueueCount(this.state.simulation); }
  get simProgress() { return simulationProgressInfo(this.state.simulation); }

  setBatchRunning(running: boolean, cancelRequested = false): void {
    this.state.batchRunning = running;
    this.state.batchCancelRequested = cancelRequested;
    this.emit();
  }

  setBatchResults(results: BatchAnalysisResult | null): void {
    this.state.batchResults = results;
    this.state.batchStale = false;
    this.emit();
  }

  get slotsCount(): number {
    return getBucketSlotCount(this.state.document.bucketRows, this.state.document.bucketCols);
  }

  get totalPeople(): number {
    const grids = this.state.document.grids;
    return grids.sandGrid.length + grids.upperGrid.length;
  }

  peopleCounts(): number[] {
    return plannerTotalCounts(buildSimulationColumns(this.state.document.grids));
  }
}
