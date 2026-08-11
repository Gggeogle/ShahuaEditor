/**
 * 临时验证：批量分析主线程降级路径（analyzeLevel 直接运行）。
 */
import fs from 'node:fs';
import { migrateLevelSource } from '../src/core/serialization/migrations';
import { analyzeLevel } from '../src/core/simulation/batch-analyzer';

const raw = JSON.parse(fs.readFileSync('sample-project/Level_1.json', 'utf8')) as unknown;
const source = migrateLevelSource(raw);
const input = {
  grids: {
    size: source.sandGrid.width,
    upperRows: source.upperGrid.rows,
    sandGrid: Array.from(source.sandGrid.colorIds),
    upperGrid: Array.from(source.upperGrid.colorIds)
  },
  buckets: source.bucketGrid.buckets.map(bucket => ({ ...bucket })),
  rows: source.bucketGrid.rows,
  cols: source.bucketGrid.cols,
  bucketCount: source.bucketGrid.buckets.length
};
const settings = {
  runsPerStrategy: 5,
  seed: 92731,
  roadThreshold: 3,
  choiceThreshold: 2,
  maxSteps: 100,
  bottleneckConfirmSteps: 3,
  gravitySubSteps: 12
};

const results = analyzeLevel(input, settings);
console.log('主线程分析完成: totalRuns =', results.totalRuns, ', wins =', results.totalWins);
if (results.totalRuns !== 5 * Object.keys(results.strategyStats).length) {
  throw new Error('运行次数异常');
}
console.log('✓ 主线程降级路径可用');
