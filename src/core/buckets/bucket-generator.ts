import {
  ABSORPTION_ROWS,
  ABSORPTION_ROWS_MAX,
  ABSORPTION_ROWS_MIN,
  BUCKET_COLS_MAX,
  COLOR_LIMIT,
  ROAD_CAPACITY
} from '../../shared/constants/gameplay';
import { clampInt, clampNumber } from '../../shared/utils/clamp';
import type { BottleneckMode, BucketPhase } from '../../shared/constants/gameplay';
import type { BucketConfig, BucketGenerationProfile, CapacitySettings } from '../../shared/models/bucket';
import type { BucketGenerationResult, GenerationEstimate } from '../../shared/models/level';
import { choosePreferredBucketCapacity, getDefaultBucketCapacity, nextCapacityStep } from './bucket-capacity';
import { plannerCreateLateBottleneck } from './bottleneck-generator';
import { buildColumnColorProfiles, generateHardGateStructure } from './hard-gate-generator';

export interface BucketGeneratorOptions {
  profile?: BucketGenerationProfile;
  safeProgressPercent: number;
  lateBlockerCount: number;
  bottleneckMode: BottleneckMode;
  capacityDelayRatio: number;
  warmupRows: number;
  seed: number;
  rows: number;
  cols: number;
  capacitySettings: CapacitySettings;
  absorptionRows?: number;
  roadCapacity?: number;
  /** blocker 开始暴露的初始参考进度（0～1），默认 0.74。 */
  blockerWarmupProgress?: number;
  /** 目标主卡点进度（0～1），默认 0.80。 */
  targetBottleneckProgress?: number;
  /** 隐藏区颜色计划（由 upper-color-planner 提供）。 */
  hiddenColorIds?: number[];
  hiddenPrimaryColorId?: number;
  /** Hard80 保留的稀有色（不进入隐藏区）。 */
  reservedRareColorId?: number | null;
  /** Hard80 是否允许真正无自然解。 */
  allowForcedDeadlock?: boolean;
  /** Hard80 稀有桶容量缩放（调参用）。 */
  rareCapacityScale?: number;
  /** Hard80 双大桶容量缩放（调参用）。 */
  dualCapacityScale?: number;
}

/** 确定性伪随机数生成器（与原版一致）。 */
export function seededRandom(seed: number): () => number {
  let value = (seed >>> 0) || 1;
  return () => {
    value = (value * 1664525 + 1013904223) >>> 0;
    return value / 4294967296;
  };
}

export function plannerPeopleCount(columns: number[][]): number {
  return columns.reduce((sum, column) => sum + column.length, 0);
}

export function plannerVisibleCounts(columns: number[][], absorptionRows = ABSORPTION_ROWS): number[] {
  const counts = new Array(COLOR_LIMIT).fill(0);
  for (let depth = 0; depth < absorptionRows; depth += 1) {
    for (const column of columns) {
      const index = column.length - 1 - depth;
      if (index >= 0) counts[column[index]] += 1;
    }
  }
  return counts;
}

export function plannerTotalCounts(columns: number[][]): number[] {
  const counts = new Array(COLOR_LIMIT).fill(0);
  for (const column of columns) for (const colorId of column) counts[colorId] += 1;
  return counts;
}

export function clonePlannerColumns(columns: number[][]): number[][] {
  return columns.map(column => column.slice());
}

export function plannerRemoveVisibleColorOnce(
  columns: number[][],
  colorId: number,
  limit = Number.POSITIVE_INFINITY,
  absorptionRows = ABSORPTION_ROWS
): number {
  const candidates: Array<{ col: number; index: number }> = [];
  for (let depth = 0; depth < absorptionRows; depth += 1) {
    for (let col = 0; col < columns.length; col += 1) {
      const index = columns[col].length - 1 - depth;
      if (index >= 0 && columns[col][index] === colorId) candidates.push({ col, index });
    }
  }
  if (!candidates.length) return 0;
  const selected = candidates.slice(0, Math.max(0, Math.floor(limit)));
  const byColumn = new Map<number, number[]>();
  for (const item of selected) {
    if (!byColumn.has(item.col)) byColumn.set(item.col, []);
    byColumn.get(item.col)!.push(item.index);
  }
  for (const [col, indexes] of byColumn.entries()) {
    indexes.sort((a, b) => b - a);
    for (const index of indexes) columns[col].splice(index, 1);
  }
  return selected.length;
}

export function plannerDrainReachableColor(
  columns: number[][],
  colorId: number,
  limit = Number.POSITIVE_INFINITY,
  absorptionRows = ABSORPTION_ROWS
): number {
  let removed = 0;
  while (removed < limit) {
    const count = plannerRemoveVisibleColorOnce(columns, colorId, limit - removed, absorptionRows);
    if (count <= 0) break;
    removed += count;
  }
  return removed;
}

export function plannerBestSafeCandidate(
  columns: number[][],
  random: () => number,
  absorptionRows = ABSORPTION_ROWS
): { colorId: number; reachable: number; visible: number } | null {
  const visible = plannerVisibleCounts(columns, absorptionRows);
  const candidates: Array<{ colorId: number; reachable: number; visible: number; tie: number }> = [];
  for (let colorId = 0; colorId < visible.length; colorId += 1) {
    if (visible[colorId] <= 0) continue;
    const test = clonePlannerColumns(columns);
    const reachable = plannerDrainReachableColor(test, colorId, Number.POSITIVE_INFINITY, absorptionRows);
    if (reachable > 0) candidates.push({ colorId, reachable, visible: visible[colorId], tie: random() });
  }
  candidates.sort((a, b) => b.reachable - a.reachable || b.visible - a.visible || a.tie - b.tie || a.colorId - b.colorId);
  return candidates[0] || null;
}

/**
 * 首排贴合盒（v17 顺畅首排）：直接读取当前底部可见颜色与连续可接收数量，
 * 优先铺开不同颜色，并尽量按“当前可连续接收量”生成，不被优先容量强行放大。
 */
export function plannerBuildFrontRow(
  columns: number[][],
  maxBoxes: number,
  random: () => number,
  settings: CapacitySettings,
  absorptionRows = ABSORPTION_ROWS
): { sequence: Array<Pick<BucketConfig, 'colorId' | 'num' | 'phase' | 'note' | 'frontRow'>>; removed: number } {
  const sequence: Array<Pick<BucketConfig, 'colorId' | 'num' | 'phase' | 'note' | 'frontRow'>> = [];
  const usedColors = new Set<number>();
  let removed = 0;
  const limit = Math.max(0, Math.floor(maxBoxes));

  while (sequence.length < limit && plannerPeopleCount(columns) > 0) {
    const visible = plannerVisibleCounts(columns, absorptionRows);
    const candidates: Array<{ colorId: number; reachable: number; visible: number; fresh: number; tie: number }> = [];
    for (let colorId = 0; colorId < visible.length; colorId += 1) {
      if (visible[colorId] <= 0) continue;
      const test = clonePlannerColumns(columns);
      const reachable = plannerDrainReachableColor(test, colorId, Number.POSITIVE_INFINITY, absorptionRows);
      if (reachable <= 0) continue;
      candidates.push({
        colorId,
        reachable,
        visible: visible[colorId],
        fresh: usedColors.has(colorId) ? 0 : 1,
        tie: random()
      });
    }
    candidates.sort((a, b) => b.fresh - a.fresh || b.reachable - a.reachable || b.visible - a.visible || a.tie - b.tie || a.colorId - b.colorId);
    const candidate = candidates[0];
    if (!candidate) break;

    // 第一排优先使用“当前连续可接收量”的精确值；只有超过单盒上限时才取最大容量。
    const wanted = Math.max(1, Math.min(candidate.reachable, settings.maxCapacity));
    const actual = plannerDrainReachableColor(columns, candidate.colorId, wanted, absorptionRows);
    if (actual <= 0) break;
    sequence.push({
      colorId: candidate.colorId,
      num: actual,
      phase: 'safe',
      frontRow: true,
      note: `第一排贴合盒：当前颜色可连续接收 ${actual}，按实际数量生成`
    });
    usedColors.add(candidate.colorId);
    removed += actual;
  }
  return { sequence, removed };
}

export function plannerBuildSafeSequence(
  columns: number[][],
  targetRemoved: number,
  maxBoxes: number,
  random: () => number,
  phase: BucketPhase,
  settings: CapacitySettings,
  absorptionRows = ABSORPTION_ROWS
): { sequence: Array<Pick<BucketConfig, 'colorId' | 'num' | 'phase' | 'note'>>; removed: number } {
  const sequence: Array<Pick<BucketConfig, 'colorId' | 'num' | 'phase' | 'note'>> = [];
  let removed = 0;
  while (plannerPeopleCount(columns) > 0 && removed < targetRemoved && sequence.length < maxBoxes) {
    const candidate = plannerBestSafeCandidate(columns, random, absorptionRows);
    if (!candidate) break;
    const available = Math.max(1, Math.min(candidate.reachable, targetRemoved - removed));
    const wanted = choosePreferredBucketCapacity(available, targetRemoved - removed, settings);
    const actual = plannerDrainReachableColor(columns, candidate.colorId, wanted, absorptionRows);
    if (actual <= 0) break;
    sequence.push({
      colorId: candidate.colorId,
      num: actual,
      phase,
      note: phase === 'safe' ? '生成时当前可见且可连续吸收至离场' : '后期推进盒子'
    });
    removed += actual;
  }
  return { sequence, removed };
}

export function plannerSplitToFill(
  sequence: Array<Pick<BucketConfig, 'colorId' | 'num' | 'phase' | 'note'>>,
  targetLength: number
): Array<Pick<BucketConfig, 'colorId' | 'num' | 'phase' | 'note'>> {
  const result = sequence.map(item => ({ ...item }));
  let guard = 0;
  while (result.length < targetLength && guard < targetLength * 4) {
    guard += 1;
    let splitIndex = -1;
    let maxCapacity = 1;
    for (let index = 0; index < result.length; index += 1) {
      const item = result[index];
      if (item.phase !== 'recovery' || item.num <= maxCapacity) continue;
      maxCapacity = item.num;
      splitIndex = index;
    }
    if (splitIndex < 0) break;
    const source = result[splitIndex];
    const first = Math.max(1, Math.floor(source.num / 2));
    const second = source.num - first;
    if (second <= 0) break;
    result.splice(splitIndex, 1,
      { ...source, num: first, note: `${source.note}（拆分段1）` },
      { ...source, num: second, note: `${source.note}（拆分段2）` }
    );
  }
  return result;
}

/**
 * Easy 容量策略：优先在末尾新增同色小桶，而不是放大早期桶，
 * 避免“容量补偿”意外制造残留（规格 §15/§16）。
 */
export function plannerEnsureEasyCapacityCoverage(
  sequence: ArrangeBucketItem[],
  slotCount: number,
  peopleCounts: number[],
  settings: CapacitySettings
): { sequence: ArrangeBucketItem[]; warnings: string[] } {
  const items = sequence.map(item => ({ ...item, frontRow: Boolean(item.frontRow) }));
  const warnings: string[] = [];
  const capacityByColor = (): number[] => {
    const result = new Array(COLOR_LIMIT).fill(0);
    for (const item of items) result[item.colorId] += Math.max(0, Number(item.num) || 0);
    return result;
  };
  let guard = 0;
  while (guard < slotCount * 8 + 40) {
    guard += 1;
    const capacities = capacityByColor();
    const deficitColor = peopleCounts
      .map((count, colorId) => ({ colorId, deficit: count - capacities[colorId] }))
      .find(item => item.deficit > 0);
    if (!deficitColor) break;
    const colorId = deficitColor.colorId;
    const deficit = deficitColor.deficit;
    if (items.length < slotCount) {
      const num = Math.min(deficit, Math.min(settings.maxCapacity, 200));
      items.push({ colorId, num, phase: 'safe', note: 'Easy 末尾补位小桶（不放大早期桶）', frontRow: false });
    } else {
      // 槽位已满：只允许放大该色最后一个桶（后排），尽量不动前排。
      let targetIndex = -1;
      for (let index = items.length - 1; index >= 0; index -= 1) {
        if (items[index].colorId === colorId) {
          targetIndex = index;
          break;
        }
      }
      if (targetIndex < 0) {
        warnings.push(`Easy：颜色 ${colorId} 无同色桶可补，容量不足。`);
        break;
      }
      const add = Math.min(deficit, settings.maxCapacity - items[targetIndex].num);
      if (add <= 0) {
        warnings.push(`Easy：颜色 ${colorId} 已达单桶上限仍不足。`);
        break;
      }
      items[targetIndex] = {
        ...items[targetIndex],
        num: items[targetIndex].num + add,
        note: `${items[targetIndex].note || '盒子'}；槽位不足时后排补足 +${add}`
      };
    }
  }
  return { sequence: items, warnings };
}

/**
 * Easy 排布：同一行尽量颜色不同、同一列相邻尽量不同色（规格 §18）。
 * 按原顺序逐行贪心放置，保持队列部署顺序。
 */
export function plannerArrangeEasyBuckets(
  sequence: ArrangeBucketItem[],
  cols: number
): ArrangeBucketItem[] {
  const columnCount = Math.max(1, cols);
  const arranged: ArrangeBucketItem[] = [];
  for (let start = 0; start < sequence.length; start += columnCount) {
    const rowItems = sequence.slice(start, start + columnCount);
    const usedColors = new Set<number>();
    for (const item of rowItems) {
      let placed = false;
      // 在当前行中寻找未占用同色的列
      const rowIndex = Math.floor(arranged.length / columnCount);
      const rowStart = rowIndex * columnCount;
      for (let col = 0; col < columnCount && !placed; col += 1) {
        const index = rowStart + col;
        const occupied = arranged[index];
        if (occupied) continue;
        const above = arranged[index - columnCount];
        const sameAsAbove = above != null && above.colorId === item.colorId;
        if (usedColors.has(item.colorId) && sameAsAbove) continue;
        usedColors.add(item.colorId);
        arranged[index] = { ...item, frontRow: rowIndex === 0 };
        placed = true;
      }
      if (!placed) {
        // 兜底：放入行内第一个空位
        const rowIndex = Math.floor(arranged.length / columnCount);
        const rowStart = rowIndex * columnCount;
        for (let col = 0; col < columnCount; col += 1) {
          const index = rowStart + col;
          if (!arranged[index]) {
            arranged[index] = { ...item, frontRow: rowIndex === 0 };
            placed = true;
            break;
          }
        }
      }
    }
  }
  return arranged.filter((item): item is ArrangeBucketItem => Boolean(item));
}

/**
 * Easy 模式生成：首排贴合 + 顺畅到 100%，不生成 blocker，
 * 容量用“末尾补小桶”策略，排布防同色成列（规格 §17）。
 */
export function generateEasyBucketLayout(
  columns: number[][],
  options: BucketGeneratorOptions
): BucketGenerationResult {
  const originalColumns = clonePlannerColumns(columns);
  const peopleCounts = plannerTotalCounts(columns);
  const totalPeople = plannerPeopleCount(columns);
  const slotCount = options.rows * options.cols;
  const random = seededRandom(clampInt(options.seed, -2147483648, 2147483647, 390840));
  const settings = options.capacitySettings;
  const absorptionRows = clampInt(options.absorptionRows ?? ABSORPTION_ROWS, ABSORPTION_ROWS_MIN, ABSORPTION_ROWS_MAX, ABSORPTION_ROWS);
  const roadCapacity = clampInt(options.roadCapacity ?? ROAD_CAPACITY, 1, 20, ROAD_CAPACITY);

  const frontRowBudget = Math.min(options.cols, slotCount);
  const frontPlan = plannerBuildFrontRow(columns, frontRowBudget, random, settings, absorptionRows);
  const remainingTarget = Math.max(0, totalPeople - frontPlan.removed);
  const safeBudget = Math.max(0, slotCount - frontPlan.sequence.length);
  const safePlan = plannerBuildSafeSequence(columns, remainingTarget, safeBudget, random, 'safe', settings, absorptionRows);
  const sequence = [...frontPlan.sequence, ...safePlan.sequence];
  const coverage = plannerEnsureEasyCapacityCoverage(sequence, slotCount, peopleCounts, settings);
  const arranged = plannerArrangeEasyBuckets(coverage.sequence, options.cols).slice(0, slotCount);
  const buckets: BucketConfig[] = arranged.map((item, index) => ({
    row: Math.floor(index / options.cols),
    col: index % options.cols,
    colorId: clampInt(item.colorId, 0, COLOR_LIMIT - 1, 0),
    num: clampInt(item.num, 1, settings.maxCapacity, 1),
    mystery: false,
    phase: 'safe',
    order: index + 1,
    note: item.note || 'Easy 顺畅桶'
  }));
  const estimate = plannerEstimateLayout(buckets, originalColumns, roadCapacity, absorptionRows);
  const warnings = [
    ...coverage.warnings,
    ...(estimate.win ? [] : [`Easy 预估在 ${(estimate.progress * 100).toFixed(1)}% 无法清场。`])
  ];
  return {
    buckets,
    warnings,
    estimate,
    counts: {
      safe: buckets.length,
      blocker: 0,
      recovery: 0,
      addedCapacity: 0,
      replacedSlots: 0,
      unresolvedColors: [],
      actualSafeProgress: totalPeople > 0 ? 1 : 0,
      maxCapacity: settings.maxCapacity,
      preferredCapacities: [...settings.preferredCapacities]
    }
  };
}

/**
 * Hard80 基线布局：先用 Easy 生成全量顺畅桶（保证容量守恒），
 * 再把稀有色门闩、同列主色大桶、双色超大桶按目标进度换入对应槽位
 * （被换出的桶移到队列末尾，保证每种颜色总容量不变）。
 */
export function generateHard80BaselineLayout(
  columns: number[][],
  options: BucketGeneratorOptions
): BucketGenerationResult {
  const easy = generateEasyBucketLayout(columns.map(column => column.slice()), options);
  const slotCount = options.rows * options.cols;
  const cols = options.cols;
  const buckets = easy.buckets.map(bucket => ({ ...bucket }));
  // 补满固定槽位：拆分当前最大的桶（同色总量不变）。
  while (buckets.length < slotCount) {
    let splitIndex = -1;
    let maxNum = 1;
    for (let index = 0; index < buckets.length; index += 1) {
      if (buckets[index].num > maxNum) {
        maxNum = buckets[index].num;
        splitIndex = index;
      }
    }
    if (splitIndex < 0) break;
    const source = buckets[splitIndex];
    const first = Math.max(1, Math.floor(source.num / 2));
    const second = source.num - first;
    if (second <= 0) break;
    buckets.splice(splitIndex, 1,
      { ...source, num: first, note: `${source.note || '盒子'}；拆分补满槽位` },
      { ...source, num: second, note: `${source.note || '盒子'}；拆分补满槽位` }
    );
  }
  const absorptionRows = clampInt(options.absorptionRows ?? ABSORPTION_ROWS, ABSORPTION_ROWS_MIN, ABSORPTION_ROWS_MAX, ABSORPTION_ROWS);
  const hard = generateHardGateStructure({
    columns,
    gridSize: Math.max(1, columns.length),
    absorptionRows,
    capacitySettings: options.capacitySettings,
    colorProfiles: buildColumnColorProfiles(columns),
    hiddenColorIds: options.hiddenColorIds ?? [],
    hiddenPrimaryColorId: options.hiddenPrimaryColorId ?? -1,
    reservedRareColorId: options.reservedRareColorId ?? null,
    allowForcedDeadlock: options.allowForcedDeadlock ?? false,
    rareCapacityScale: options.rareCapacityScale,
    dualCapacityScale: options.dualCapacityScale
  });
  if (!hard.rareGate || !hard.mainFollowup || !hard.dualOversize) {
    return {
      ...easy,
      warnings: [...easy.warnings, ...hard.warnings, 'Hard80 结构无法构造，已降级为 Easy 布局（建议按 Soft80 调优）。']
    };
  }

  const swapToTail = (targetSlot: number): void => {
    const tailSlot = slotCount - 1;
    [buckets[targetSlot], buckets[tailSlot]] = [buckets[tailSlot], buckets[targetSlot]];
  };
  const place = (slot: number, bucket: BucketConfig): void => {
    if (slot < 0 || slot >= slotCount) return;
    swapToTail(slot);
    buckets[slot] = {
      ...bucket,
      row: Math.floor(slot / cols),
      col: slot % cols,
      order: slot + 1
    };
  };
  const rareSlot = Math.min(slotCount - 1, Math.max(0, Math.round(slotCount * 0.74)));
  const mainSlot = rareSlot + cols;
  const dualASlot = Math.min(slotCount - 1, Math.max(0, Math.round(slotCount * 0.80)));
  const dualBSlot = Math.min(slotCount - 1, Math.max(0, Math.round(slotCount * 0.82)));
  place(rareSlot, hard.rareGate);
  if (mainSlot < slotCount) place(mainSlot, hard.mainFollowup);
  place(dualASlot, hard.dualOversize[0]);
  place(dualBSlot, hard.dualOversize[1]);

  const bucketsFinal = buckets.map((bucket, index) => ({
    ...bucket,
    row: Math.floor(index / cols),
    col: index % cols,
    order: index + 1
  }));
  return {
    ...easy,
    buckets: bucketsFinal,
    warnings: [
      ...easy.warnings,
      `Hard80：稀有门闩色 ${hard.rareColorId}，隐藏主色 ${hard.hiddenPrimaryColorId}，双大桶 ${hard.dualColors?.join('/')}。`
    ]
  };
}

export interface FixedSlotCapacityResult {
  sequence: ArrangeBucketItem[];
  addedCapacity: number;
  changesByColor: number[];
  replacedSlots: number;
  splitSlots: number;
  unresolvedColors: number[];
  remainingDeficits: Array<{ colorId: number; deficit: number }>;
  minimumRequiredSlots: number;
  maxCapacity: number;
  preferredCapacities: number[];
  impossibleBecauseTooManyColors: boolean;
  impossibleBecauseCapacityLimit: boolean;
}

export function plannerEnsureFixedSlotCapacity(
  sequence: ArrangeBucketItem[],
  slotCount: number,
  peopleCounts: number[],
  settings: CapacitySettings
): FixedSlotCapacityResult {
  const items = sequence.slice(0, slotCount).map(item => ({
    ...item,
    colorId: clampInt(item.colorId, 0, COLOR_LIMIT - 1, 0),
    num: clampInt(item.num, 1, settings.maxCapacity, getDefaultBucketCapacity(settings))
  }));
  const activeColors = peopleCounts
    .map((count, colorId) => count > 0 ? colorId : -1)
    .filter(colorId => colorId >= 0);
  const requiredSlotsByColor = peopleCounts.map(count => count > 0 ? Math.ceil(count / settings.maxCapacity) : 0);
  const minimumRequiredSlots = requiredSlotsByColor.reduce((sum, value) => sum + value, 0);
  const unresolvedColors: number[] = [];
  const changesByColor = new Array(COLOR_LIMIT).fill(0);
  let replacedSlots = 0;
  let splitSlots = 0;

  const countByColor = () => {
    const result = new Array(COLOR_LIMIT).fill(0);
    for (const item of items) result[item.colorId] += 1;
    return result;
  };
  const capacityByColor = () => {
    const result = new Array(COLOR_LIMIT).fill(0);
    for (const item of items) result[item.colorId] += Math.max(0, Math.min(settings.maxCapacity, Number(item.num) || 0));
    return result;
  };
  const phaseRank = (phase: string) => phase === 'recovery' ? 0 : phase === 'blocker' ? 1 : phase === 'manual' ? 2 : 3;

  while (items.length < slotCount) {
    const counts = countByColor();
    const deficitColors = activeColors
      .map(colorId => ({ colorId, deficit: requiredSlotsByColor[colorId] - counts[colorId], people: peopleCounts[colorId] }))
      .filter(item => item.deficit > 0)
      .sort((a, b) => b.deficit - a.deficit || b.people - a.people || a.colorId - b.colorId);
    const fallbackColor = deficitColors[0]?.colorId
      ?? activeColors.slice().sort((a, b) => peopleCounts[b] - peopleCounts[a] || a - b)[0]
      ?? 0;
    items.push({
      colorId: fallbackColor,
      num: 1,
      phase: 'recovery',
      note: '固定槽位补齐；容量将按最大容量与优先容量规则自动分配'
    });
  }

  for (const colorId of activeColors) {
    let counts = countByColor();
    while (counts[colorId] < requiredSlotsByColor[colorId]) {
      let replaceIndex = -1;
      let bestRank = Number.POSITIVE_INFINITY;
      for (let index = items.length - 1; index >= 0; index -= 1) {
        const donor = items[index].colorId;
        if (donor === colorId || counts[donor] <= requiredSlotsByColor[donor]) continue;
        // 首排贴合盒优先保留，不参与槽位替换
        const rank = (items[index].frontRow ? 100 : 0) + phaseRank(items[index].phase);
        if (rank < bestRank) {
          bestRank = rank;
          replaceIndex = index;
        }
      }
      if (replaceIndex < 0) {
        if (!unresolvedColors.includes(colorId)) unresolvedColors.push(colorId);
        break;
      }
      items[replaceIndex] = {
        colorId,
        num: 1,
        phase: 'recovery',
        note: '固定槽位内替换重复颜色，以满足最大容量下的最小盒子数'
      };
      replacedSlots += 1;
      counts = countByColor();
    }
  }

  let capacities = capacityByColor();
  for (const colorId of activeColors) {
    let deficit = Math.max(0, peopleCounts[colorId] - capacities[colorId]);
    if (deficit <= 0) continue;
    const candidates = items
      .map((item, index) => ({ item, index }))
      .filter(entry => entry.item.colorId === colorId)
          .sort((a, b) =>
            ((a.item.frontRow ? 100 : 0) + phaseRank(a.item.phase))
            - ((b.item.frontRow ? 100 : 0) + phaseRank(b.item.phase))
            || a.item.num - b.item.num
            || b.index - a.index
          );

    let guard = 0;
    while (deficit > 0 && guard < candidates.length * 8 + 20) {
      guard += 1;
      let changed = false;
      for (const target of candidates) {
        if (deficit <= 0) break;
        const current = clampInt(target.item.num, 1, settings.maxCapacity, 1);
        if (current >= settings.maxCapacity) continue;
        const nextStep = nextCapacityStep(current, settings);
        const add = Math.min(deficit, Math.max(1, nextStep - current), settings.maxCapacity - current);
        if (add <= 0) continue;
        target.item.num = current + add;
        target.item.note = `${target.item.note || '盒子'}；按容量规则补足 +${add}`;
        changesByColor[colorId] += add;
        deficit -= add;
        changed = true;
      }
      if (!changed) break;
    }
    capacities = capacityByColor();
    if (peopleCounts[colorId] > capacities[colorId] && !unresolvedColors.includes(colorId)) unresolvedColors.push(colorId);
  }

  for (const item of items) item.num = clampInt(item.num, 1, settings.maxCapacity, getDefaultBucketCapacity(settings));
  const finalCapacities = capacityByColor();
  const remainingDeficits = activeColors
    .map(colorId => ({ colorId, deficit: Math.max(0, peopleCounts[colorId] - finalCapacities[colorId]) }))
    .filter(item => item.deficit > 0);
  for (const item of remainingDeficits) if (!unresolvedColors.includes(item.colorId)) unresolvedColors.push(item.colorId);

  return {
    sequence: items.slice(0, slotCount),
    addedCapacity: changesByColor.reduce((sum, value) => sum + value, 0),
    changesByColor,
    replacedSlots,
    splitSlots,
    unresolvedColors,
    remainingDeficits,
    minimumRequiredSlots,
    maxCapacity: settings.maxCapacity,
    preferredCapacities: settings.preferredCapacities,
    impossibleBecauseTooManyColors: activeColors.length > slotCount,
    impossibleBecauseCapacityLimit: minimumRequiredSlots > slotCount
  };
}

export type ArrangeBucketItem = Pick<BucketConfig, 'colorId' | 'num' | 'phase' | 'note' | 'frontRow'>;

/**
 * 渐进卡点布局（v17）：第一排优先保留“首排贴合盒”，其余顺畅盒按行排列，
 * 阻塞盒分散到顺畅尾段的若干行（预热行 warmupRows），逐行暴露形成渐进占位。
 */
export function plannerArrangeStagedBuckets(
  sequence: ArrangeBucketItem[],
  cols: number,
  warmupRows = 2
): ArrangeBucketItem[] {
  const columnCount = Math.max(1, clampInt(cols, 1, BUCKET_COLS_MAX, 5));
  const warmupSpan = clampInt(warmupRows, 1, 4, 2);
  const frontSafe = sequence.filter(item => item.phase === 'safe' && item.frontRow).map(item => ({ ...item }));
  const safe = sequence.filter(item => item.phase === 'safe' && !item.frontRow).map(item => ({ ...item }));
  let blockers = sequence.filter(item => item.phase === 'blocker').map(item => ({ ...item }));
  const recovery = sequence.filter(item => item.phase !== 'safe' && item.phase !== 'blocker').map(item => ({ ...item }));
  const staged: ArrangeBucketItem[] = [];

  // 第一排始终优先保留由当前图案直接规划出的贴合盒子。
  // 不足一整排时，先补其它顺畅盒；仍不足才用恢复盒补位，绝不把阻塞盒放进第一排。
  const firstRow: ArrangeBucketItem[] = [];
  while (firstRow.length < columnCount && frontSafe.length) firstRow.push(frontSafe.shift()!);
  while (firstRow.length < columnCount && safe.length) {
    const item = safe.shift()!;
    firstRow.push({ ...item, frontRow: true, note: `${item.note || '顺畅盒子'}；补入第一排保持开局颜色贴合` });
  }
  while (firstRow.length < columnCount && recovery.length) {
    const item = recovery.shift()!;
    firstRow.push({ ...item, phase: 'safe', frontRow: true, note: `${item.note || '推进盒子'}；第一排不足时作为开局推进盒` });
  }
  staged.push(...firstRow);

  // 先把其余顺畅盒整理成行。最后若不足一行，用恢复盒补齐，保证各列同步进入预热区。
  const rows: ArrangeBucketItem[][] = [];
  while (safe.length) {
    const row = safe.splice(0, columnCount);
    while (row.length < columnCount && recovery.length) {
      const support = recovery.shift()!;
      row.push({ ...support, note: `${support.note || '恢复盒子'}；用于顺畅尾段补齐行列` });
    }
    rows.push(row);
  }

  // 至少为每个阻塞盒准备一行，使其按行逐个暴露。
  while (rows.length < blockers.length && recovery.length) {
    const row: ArrangeBucketItem[] = [];
    while (row.length < columnCount && recovery.length) row.push(recovery.shift()!);
    if (!row.length) break;
    rows.push(row);
  }

  if (blockers.length && rows.length) {
    // 阻塞盒分散在顺畅尾段的若干行中：第一个更早露出，后续阻塞盒再逐行出现。
    const span = Math.min(rows.length, Math.max(blockers.length, warmupSpan));
    const startRow = Math.max(0, rows.length - span);
    const usedRows = new Set<number>();
    for (let blockerIndex = 0; blockerIndex < blockers.length; blockerIndex += 1) {
      let rowIndex: number;
      if (blockers.length === 1) rowIndex = startRow;
      else rowIndex = Math.round(startRow + blockerIndex * Math.max(0, span - 1) / Math.max(1, blockers.length - 1));
      while (usedRows.has(rowIndex) && rowIndex < rows.length - 1) rowIndex += 1;
      while (usedRows.has(rowIndex) && rowIndex > startRow) rowIndex -= 1;
      usedRows.add(rowIndex);

      const row = rows[rowIndex];
      const blockerColumn = blockerIndex % columnCount;
      while (row.length < columnCount && recovery.length) row.push(recovery.shift()!);
      const displaced = row[blockerColumn];
      if (displaced) recovery.unshift({
        ...displaced,
        phase: displaced.phase === 'safe' ? 'recovery' : displaced.phase,
        frontRow: false,
        note: `${displaced.note || '顺畅盒子'}；为渐进阻塞盒让位，后移至恢复阶段`
      });
      row[blockerColumn] = {
        ...blockers[blockerIndex],
        note: `${blockers[blockerIndex].note || '阻塞盒'}；预热第 ${blockerIndex + 1}/${blockers.length} 个，占位会随行推进逐步增加`
      };
    }
  } else if (blockers.length) {
    // 极小布局没有可用过渡行时，不允许阻塞盒直接进入第一排；自动降级到恢复阶段。
    recovery.push(...blockers.map(item => ({
      ...item,
      phase: 'recovery' as const,
      note: `${item.note || '阻塞盒'}；布局行数不足，自动降级以避免开局突发卡点`
    })));
    blockers = [];
  }

  for (const row of rows) staged.push(...row.filter(Boolean));
  staged.push(...recovery);
  return staged;
}

export function plannerEstimateLayout(
  sequence: Array<Pick<BucketConfig, 'colorId' | 'num'>>,
  initialColumns: number[][],
  roadCapacity = ROAD_CAPACITY,
  absorptionRows = ABSORPTION_ROWS
): GenerationEstimate {
  const columns = clonePlannerColumns(initialColumns);
  const totalPeople = plannerPeopleCount(columns);
  const queue = sequence.map((item, index) => ({
    id: index,
    colorId: item.colorId,
    capacity: item.num,
    filled: 0
  }));
  let road: Array<{ id: number; colorId: number; capacity: number; filled: number }> = [];
  let cursor = 0;
  let guard = 0;

  const absorbStep = () => {
    const candidates: Array<{ col: number; index: number; colorId: number; used: boolean }> = [];
    for (let depth = 0; depth < absorptionRows; depth += 1) {
      for (let col = 0; col < columns.length; col += 1) {
        const index = columns[col].length - 1 - depth;
        if (index >= 0) candidates.push({ col, index, colorId: columns[col][index], used: false });
      }
    }
    const removals: Array<{ col: number; index: number }> = [];
    let absorbed = 0;
    for (const bucket of road) {
      let remaining = bucket.capacity - bucket.filled;
      for (const candidate of candidates) {
        if (remaining <= 0) break;
        if (candidate.used || candidate.colorId !== bucket.colorId) continue;
        candidate.used = true;
        bucket.filled += 1;
        remaining -= 1;
        absorbed += 1;
        removals.push(candidate);
      }
    }
    const byColumn = new Map<number, number[]>();
    for (const item of removals) {
      if (!byColumn.has(item.col)) byColumn.set(item.col, []);
      byColumn.get(item.col)!.push(item.index);
    }
    for (const [col, indexes] of byColumn.entries()) {
      indexes.sort((a, b) => b - a);
      for (const index of indexes) columns[col].splice(index, 1);
    }
    road = road.filter(bucket => bucket.filled < bucket.capacity);
    return absorbed;
  };

  while (guard < 20000) {
    guard += 1;
    let progressed = false;
    while (absorbStep() > 0) progressed = true;
    let remaining = plannerPeopleCount(columns);
    if (remaining <= 0) return { win: true, progress: 1, cursor, roadCount: road.length };

    while (road.length < roadCapacity && cursor < queue.length) {
      road.push({ ...queue[cursor] });
      cursor += 1;
      const absorbed = absorbStep();
      if (absorbed > 0) progressed = true;
      else break;
    }
    while (absorbStep() > 0) progressed = true;
    remaining = plannerPeopleCount(columns);
    if (remaining <= 0) return { win: true, progress: 1, cursor, roadCount: road.length };

    const visible = plannerVisibleCounts(columns, absorptionRows);
    const canAbsorb = road.some(bucket => visible[bucket.colorId] > 0);
    if (road.length >= roadCapacity && !canAbsorb) {
      return { win: false, progress: totalPeople > 0 ? (totalPeople - remaining) / totalPeople : 0, cursor, roadCount: road.length };
    }
    if (!progressed && cursor >= queue.length) {
      return { win: false, progress: totalPeople > 0 ? (totalPeople - remaining) / totalPeople : 0, cursor, roadCount: road.length };
    }
  }
  return { win: false, progress: 0, cursor, roadCount: road.length, overflow: true };
}

/**
 * 自动排车入口：按“0%～顺畅阶段结束进度 + 后期卡点”生成固定槽位盒子布局。
 * 纯函数：不读写 DOM，UI 层负责把控件值转换为 options。
 */
export function generateBucketLayout(columns: number[][], options: BucketGeneratorOptions): BucketGenerationResult {
  // 排车规划会逐步消耗 columns 里的人物，必须先备份原始图案与人数，
  // 否则后续容量补足会拿被消耗后的错误人数做比较。
  const originalColumns = clonePlannerColumns(columns);
  const peopleCounts = plannerTotalCounts(columns);
  const totalPeople = plannerPeopleCount(columns);
  const safePercent = clampInt(options.safeProgressPercent, 50, 95, 74);
  const requestedBlockers = clampInt(options.lateBlockerCount, 1, 4, 2);
  const slotCount = options.rows * options.cols;
  const blockerCount = Math.min(4, requestedBlockers, Math.max(1, slotCount - 2));
  const mode = ['mixed', 'color', 'capacity'].includes(options.bottleneckMode) ? options.bottleneckMode : 'capacity';
  const delayRatio = clampInt(options.capacityDelayRatio, 10, 100, 25) / 100;
  const warmupRows = clampInt(options.warmupRows, 1, 4, 2);
  const random = seededRandom(clampInt(options.seed, -2147483648, 2147483647, 390840));
  const settings = options.capacitySettings;
  const absorptionRows = clampInt(options.absorptionRows ?? ABSORPTION_ROWS, ABSORPTION_ROWS_MIN, ABSORPTION_ROWS_MAX, ABSORPTION_ROWS);
  const roadCapacity = clampInt(options.roadCapacity ?? ROAD_CAPACITY, 1, 20, ROAD_CAPACITY);

  const safeTarget = Math.min(totalPeople, Math.ceil(totalPeople * safePercent / 100));
  // 第一排独立规划：直接读取当前底部可见颜色和连续可接收数量，优先填满第一排。
  const frontRowBudget = Math.min(options.cols, slotCount);
  const frontPlan = plannerBuildFrontRow(columns, frontRowBudget, random, settings, absorptionRows);
  const remainingSafeTarget = Math.max(0, safeTarget - frontPlan.removed);
  const safeBudget = Math.max(0, slotCount - frontPlan.sequence.length - blockerCount - 1);
  const safePlan = plannerBuildSafeSequence(columns, remainingSafeTarget, safeBudget, random, 'safe', settings, absorptionRows);
  const safeSequence = [...frontPlan.sequence, ...safePlan.sequence];
  const safeRemoved = frontPlan.removed + safePlan.removed;
  const actualSafeProgress = totalPeople > 0 ? safeRemoved / totalPeople : 0;
  const lateStartColumns = clonePlannerColumns(columns);

  const lateBudget = Math.max(0, slotCount - safeSequence.length);
  const latePlanResult = plannerBuildSafeSequence(columns, plannerPeopleCount(columns), lateBudget, random, 'recovery', settings, absorptionRows);
  const lateBase = latePlanResult.sequence;
  const targetDeployProgress = clampNumber(options.blockerWarmupProgress ?? 0.74, 0.5, 0.95, 0.74);
  const targetPressureProgress = clampNumber(options.targetBottleneckProgress ?? 0.80, 0.6, 0.98, 0.80);
  const bottleneck = plannerCreateLateBottleneck(
    lateBase,
    lateStartColumns,
    blockerCount,
    mode,
    delayRatio,
    settings,
    absorptionRows,
    targetDeployProgress,
    targetPressureProgress
  );
  let generated = [...safeSequence, ...bottleneck.blockers, ...bottleneck.recovery];

  if (generated.length < slotCount) generated = plannerSplitToFill(generated, slotCount);
  const capacityCoverage = plannerEnsureFixedSlotCapacity(generated, slotCount, peopleCounts, settings);
  generated = plannerArrangeStagedBuckets(capacityCoverage.sequence, options.cols, warmupRows).slice(0, slotCount);

  const buckets: BucketConfig[] = generated.map((item, index) => ({
    row: Math.floor(index / options.cols),
    col: index % options.cols,
    colorId: clampInt(item.colorId, 0, COLOR_LIMIT - 1, 0),
    num: clampInt(item.num, 1, settings.maxCapacity, 1),
    mystery: false,
    phase: (['safe', 'blocker', 'recovery', 'manual'].includes(item.phase) ? item.phase : 'manual') as BucketPhase,
    order: index + 1,
    note: item.note || ''
  }));

  const estimate = plannerEstimateLayout(buckets, originalColumns, roadCapacity, absorptionRows);
  const safeCount = buckets.filter(bucket => bucket.phase === 'safe').length;
  const blockerActual = buckets.filter(bucket => bucket.phase === 'blocker').length;
  const recoveryCount = buckets.filter(bucket => bucket.phase === 'recovery').length;
  const warnings: string[] = [];
  if (actualSafeProgress + 0.0001 < safePercent / 100) warnings.push(`受固定槽位和颜色层级限制，顺畅阶段仅规划到 ${(actualSafeProgress * 100).toFixed(1)}%`);
  if (capacityCoverage.addedCapacity > 0) warnings.push(`规划器未逐段覆盖的 ${capacityCoverage.addedCapacity} 人已在单盒上限 ${capacityCoverage.maxCapacity} 内并入现有同色盒子`);
  if (capacityCoverage.replacedSlots > 0) warnings.push(`为保证每种人物颜色都有对应盒子，已在固定槽位内替换 ${capacityCoverage.replacedSlots} 个重复颜色盒子`);
  if (capacityCoverage.unresolvedColors.length > 0) warnings.push(`颜色 ${capacityCoverage.unresolvedColors.join('、')} 在当前固定槽位与最大容量 ${capacityCoverage.maxCapacity} 下仍有容量缺口；编辑器未突破最大容量，请提高最大容量或增加行列`);
  if (blockerActual < requestedBlockers) warnings.push(`仅找到 ${blockerActual} 个有效卡点盒子，当前颜色层级不足以形成更多延迟错配`);
  if (!estimate.win && estimate.progress + 0.0001 < safePercent / 100) warnings.push(`推荐顺序预计在 ${(estimate.progress * 100).toFixed(1)}% 提前死锁，低于设定的 ${safePercent}%`);

  return {
    buckets,
    warnings,
    estimate,
    counts: {
      safe: safeCount,
      blocker: blockerActual,
      recovery: recoveryCount,
      addedCapacity: capacityCoverage.addedCapacity,
      replacedSlots: capacityCoverage.replacedSlots,
      unresolvedColors: capacityCoverage.unresolvedColors,
      actualSafeProgress,
      maxCapacity: capacityCoverage.maxCapacity,
      preferredCapacities: capacityCoverage.preferredCapacities
    }
  };
}

/** 单次确定性生成入口（保留现有逻辑，供自动调参器反复调用）。 */
export function generateBucketLayoutOnce(
  columns: number[][],
  options: BucketGeneratorOptions
): BucketGenerationResult {
  return generateBucketLayout(columns, options);
}
