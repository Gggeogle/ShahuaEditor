import { ABSORPTION_ROWS, type BottleneckMode } from '../../shared/constants/gameplay';
import type { BucketConfig, CapacitySettings } from '../../shared/models/bucket';
import { plannerVisibleCounts, plannerTotalCounts } from './bucket-generator';

export interface LateBottleneckResult {
  blockers: BucketConfig[];
  recovery: BucketConfig[];
}

/**
 * 后期卡点生成（原 plannerCreateLateBottleneck 纯函数版）。
 * 进入后期后，按“每一层最多 1 个阻塞盒＋其余恢复盒”分层排布，阻塞列轮换出现。
 */
export function plannerCreateLateBottleneck(
  baseLate: Array<Pick<BucketConfig, 'colorId' | 'num' | 'phase' | 'note'>>,
  lateStartColumns: number[][],
  blockerCount: number,
  mode: BottleneckMode,
  delayRatio: number,
  settings: CapacitySettings,
  absorptionRows = ABSORPTION_ROWS,
  targetDeployProgress = 0.74,
  targetPressureProgress = 0.80
): LateBottleneckResult {
  const visibleAtStart = plannerVisibleCounts(lateStartColumns, absorptionRows);
  const totalAtStart = plannerTotalCounts(lateStartColumns);
  const working = baseLate.map((item, index) => ({ ...item, originalIndex: index, phase: 'recovery' as const }));
  const blockers: BucketConfig[] = [];
  const picked = new Set<number>();

  const pickColorMismatch = () => {
    let bestIndex = -1;
    for (let index = working.length - 1; index >= 1; index -= 1) {
      if (picked.has(index)) continue;
      const item = working[index];
      const nearDistance = (() => {
        let distance = Number.POSITIVE_INFINITY;
        for (const column of lateStartColumns) {
          for (let depth = 0; depth < Math.min(6, column.length); depth += 1) {
            if (column[column.length - 1 - depth] === item.colorId) { distance = Math.min(distance, depth); break; }
          }
        }
        return distance;
      })();
      if (visibleAtStart[item.colorId] === 0 && totalAtStart[item.colorId] >= item.num && nearDistance <= 5) {
        bestIndex = index;
        break;
      }
    }
    if (bestIndex < 0) return false;
    const item = working[bestIndex];
    picked.add(bestIndex);
    blockers.push({
      row: -1,
      col: -1,
      colorId: item.colorId,
      num: item.num,
      mystery: false,
      phase: 'blocker',
      order: 0,
      bottleneckType: 'color',
      targetDeployProgress,
      targetPressureProgress,
      note: '颜色延迟：预热阶段提前暴露，等待较近层级的同色人物出现；仅在无法构造容量残留时使用'
    });
    return true;
  };

  const pickCapacityMismatch = () => {
    for (let index = 0; index < working.length; index += 1) {
      if (picked.has(index)) continue;
      const item = working[index];
      const futureSameIndex = working.findIndex((other, otherIndex) => otherIndex > index && !picked.has(otherIndex) && other.colorId === item.colorId);
      if (futureSameIndex >= 0) {
        const future = working[futureSameIndex];
        const targetResidualRatio = Math.min(.45, Math.max(.10, delayRatio));
        const extra = Math.max(1, Math.round(item.num * targetResidualRatio / Math.max(.05, 1 - targetResidualRatio)));
        const availableRoom = Math.max(0, settings.maxCapacity - item.num);
        const moved = Math.min(future.num, extra, availableRoom);
        if (moved <= 0) continue;
        if (moved >= future.num) picked.add(futureSameIndex);
        else working[futureSameIndex] = { ...future, num: future.num - moved };
        picked.add(index);
        blockers.push({
          row: -1,
          col: -1,
          colorId: item.colorId,
          num: item.num + moved,
          mystery: false,
          phase: 'blocker',
          order: 0,
          warmupFill: item.num,
          warmupResidual: moved,
          bottleneckType: 'capacity',
          targetDeployProgress,
          targetPressureProgress,
          residualRatio: Math.min(0.95, Math.max(0.01, moved / (item.num + moved))),
          note: `渐进占位：预计先吸收约 ${item.num}，再残留约 ${moved} 容量等待后续同色人物，提前站位但不立即形成硬卡点`
        });
        return true;
      }
    }
    return false;
  };

  for (let i = 0; i < blockerCount; i += 1) {
    let success = false;
    if (mode === 'color') success = pickColorMismatch() || pickCapacityMismatch();
    else if (mode === 'capacity') success = pickCapacityMismatch() || pickColorMismatch();
    else success = (i % 2 === 0 ? pickColorMismatch() || pickCapacityMismatch() : pickCapacityMismatch() || pickColorMismatch());
    if (!success) break;
  }

  if (blockers.length < blockerCount) {
    for (let index = working.length - 1; index >= 0 && blockers.length < blockerCount; index -= 1) {
      if (picked.has(index)) continue;
      const item = working[index];
      picked.add(index);
      blockers.push({
        row: -1,
        col: -1,
        colorId: item.colorId,
        num: item.num,
        mystery: false,
        phase: 'blocker',
        order: 0,
        bottleneckType: visibleAtStart[item.colorId] > 0 ? 'capacity' : 'color',
        targetDeployProgress,
        targetPressureProgress,
        residualRatio: visibleAtStart[item.colorId] > 0 ? 0.2 : undefined,
        note: visibleAtStart[item.colorId] > 0
          ? '延后容量：当前可能吸收部分，但生成容量保证其暂时不会立即离场'
          : '延后颜色：当前不可见，提前上阵后暂时占位'
      });
    }
  }

  const recovery = working.filter((item, index) => !picked.has(index) && item.num > 0).map(item => ({
    row: -1,
    col: -1,
    colorId: item.colorId,
    num: item.num,
    mystery: false,
    phase: 'recovery' as const,
    order: 0,
    targetDeployProgress: Math.min(0.98, targetPressureProgress + 0.04),
    targetPressureProgress,
    note: '后期解锁盒子：用于清除阻挡颜色并逐步释放卡点盒子'
  }));
  return { blockers, recovery };
}
