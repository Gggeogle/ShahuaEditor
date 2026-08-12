/** 估算某颜色在接下来 horizon 步内会到达检测区的沙量（规格 §29）。 */
export function estimateShortTermColorSupply(
  columns: number[][],
  colorId: number,
  absorptionRows: number,
  horizon: number
): number {
  const window = Math.max(1, Math.floor(absorptionRows));
  const steps = Math.max(1, Math.floor(horizon));
  let supply = 0;
  for (const column of columns) {
    const depth = Math.min(column.length, steps * window);
    for (let index = column.length - depth; index < column.length; index += 1) {
      if (column[index] === colorId) supply += 1;
    }
  }
  return supply;
}

/** 检测区容量 = 列数 × 吸收行数。 */
export function detectionCapacityOf(gridSize: number, absorptionRows: number): number {
  return Math.max(1, gridSize * absorptionRows);
}

/** 预计残留量 = max(0, 桶容量 - 短期供给)。 */
export function predictedResidualOf(bucketCapacity: number, shortSupply: number): number {
  return Math.max(0, bucketCapacity - shortSupply);
}

/** 预计残留比例。 */
export function residualRatioOf(bucketCapacity: number, shortSupply: number): number {
  if (bucketCapacity <= 0) return 0;
  return Math.min(0.98, Math.max(0, 1 - shortSupply / bucketCapacity));
}
