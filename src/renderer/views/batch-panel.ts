import { ABSORPTION_ROWS, BATCH_STRATEGIES, NORMAL_STRATEGY_IDS, ROAD_CAPACITY } from '../../shared/constants/gameplay';
import { clampInt } from '../../shared/utils/clamp';
import { batchPercentile } from '../../core/simulation/strategy-engine';
import { analyzeLevel } from '../../core/simulation/batch-analyzer';
import type { BatchAnalysisResult, BatchAnalysisSettings } from '../../shared/models/simulation';
import type { LevelSource } from '../../shared/models/level';
import { byId, showToast } from '../dom';
import type { EditorStore } from '../store/editor-store';

interface WorkerRequestPayload {
  id: number;
  input: {
    grids: { size: number; upperRows: number; sandGrid: number[]; upperGrid: number[] };
    buckets: LevelSource['bucketGrid']['buckets'];
    rows: number;
    cols: number;
    bucketCount: number;
    roadCapacity: number;
    absorptionRows: number;
  };
  settings: BatchAnalysisSettings;
}

interface WorkerResponsePayload {
  id: number;
  results: BatchAnalysisResult;
}

export class BatchPanel {
  private worker: Worker | null = null;
  private requestId = 0;

  constructor(private store: EditorStore) {
    this.bindEvents();
    this.store.subscribe(() => this.render());
  }

  private bindEvents(): void {
    byId('runBatchAnalysisBtn').addEventListener('click', () => void this.run());
    byId('cancelBatchAnalysisBtn').addEventListener('click', () => this.cancel());
    byId('stabilizeLayoutBtn').addEventListener('click', () => void this.stabilizeAndRetest());
  }

  private createWorker(): Worker {
    return new Worker(new URL('../workers/batch-analysis.worker.ts', import.meta.url), { type: 'module' });
  }

  /** 从 Worker 错误事件中提取可读信息，避免显示 “undefined”。 */
  private workerErrorMessage(error: unknown): string {
    if (error && typeof error === 'object') {
      const record = error as { message?: unknown; filename?: unknown; lineno?: unknown };
      if (typeof record.message === 'string' && record.message.trim()) return record.message.trim();
      if (typeof record.filename === 'string' && record.filename) {
        return `Worker 脚本加载失败（${record.filename}${typeof record.lineno === 'number' ? `:${record.lineno}` : ''}）`;
      }
    }
    return 'Worker 加载或运行失败';
  }

  /** Worker 不可用时降级到主线程运行（analyzeLevel 为纯函数，可脱离 Worker 执行）。 */
  private async runOnMainThread(
    input: WorkerRequestPayload['input'],
    settings: BatchAnalysisSettings,
    note: string
  ): Promise<void> {
    byId('batchProgressLabel').textContent = note;
    byId('batchAnalysisStatus').className = 'batch-analysis-status warning';
    byId('batchAnalysisStatus').textContent = `${note}（分析期间界面可能短暂无响应）。`;
    await new Promise(resolve => setTimeout(resolve, 30));
    try {
      const results = analyzeLevel(input, settings);
      this.store.setBatchRunning(false);
      this.store.setBatchResults(results);
    } catch (error) {
      this.store.setBatchRunning(false);
      byId('batchAnalysisStatus').className = 'batch-analysis-status error';
      byId('batchAnalysisStatus').textContent = `批量测试失败：${this.workerErrorMessage(error)}`;
    }
  }

  private readSettings(): BatchAnalysisSettings {
    const runsPerStrategy = clampInt(byId<HTMLInputElement>('batchRunsPerStrategy').value, 5, 500, 50);
    const seed = clampInt(byId<HTMLInputElement>('batchSeed').value, -2147483648, 2147483647, 92731);
    const roadThreshold = clampInt(byId<HTMLInputElement>('batchRoadThreshold').value, 2, 5, 3);
    const choiceThreshold = clampInt(byId<HTMLInputElement>('batchChoiceThreshold').value, 0, 5, 2);
    const maxSteps = clampInt(byId<HTMLInputElement>('batchMaxSteps').value, 100, 20000, 4000);
    byId<HTMLInputElement>('batchRunsPerStrategy').value = String(runsPerStrategy);
    byId<HTMLInputElement>('batchRoadThreshold').value = String(roadThreshold);
    byId<HTMLInputElement>('batchChoiceThreshold').value = String(choiceThreshold);
    byId<HTMLInputElement>('batchMaxSteps').value = String(maxSteps);
    return {
      runsPerStrategy,
      seed,
      roadThreshold,
      choiceThreshold,
      maxSteps,
      bottleneckConfirmSteps: 3,
      gravitySubSteps: this.store.state.document.gameplay?.gravity?.subSteps ?? 12
    };
  }

  private async run(): Promise<void> {
    if (this.store.state.batchRunning) return;
    const settings = this.readSettings();
    const doc = this.store.state.document;
    if (!this.store.totalPeople || !doc.buckets.length) {
      showToast('当前关卡没有可分析的数据。');
      return;
    }
    const input: WorkerRequestPayload['input'] = {
      grids: {
        size: doc.grids.size,
        upperRows: doc.grids.upperRows,
        sandGrid: Array.from(doc.grids.sandGrid),
        upperGrid: Array.from(doc.grids.upperGrid)
      },
      buckets: doc.buckets.map(bucket => ({ ...bucket })),
      rows: doc.bucketRows,
      cols: doc.bucketCols,
      bucketCount: doc.buckets.length,
      roadCapacity: doc.gameplay?.roadCapacity ?? ROAD_CAPACITY,
      absorptionRows: doc.gameplay?.absorptionRows ?? ABSORPTION_ROWS
    };

    this.store.state.document.analysisSettings = { ...settings };
    this.store.setBatchRunning(true);
    byId('batchProgressLabel').textContent = '正在初始化多策略测试（Web Worker）…';
    byId('batchProgressText').textContent = '0 / 0';
    byId('batchProgressFill').style.width = '0%';
    byId('batchAnalysisStatus').className = 'batch-analysis-status';
    byId('batchAnalysisStatus').textContent = '正在运行多策略压力测试，界面可继续操作。';

    const id = ++this.requestId;
    this.worker?.terminate();
    let workerStarted = false;
    try {
      this.worker = this.createWorker();
      workerStarted = true;
    } catch {
      // 不支持 module worker（如旧版 Safari）时走主线程兜底
    }
    if (!workerStarted || !this.worker) {
      await this.runOnMainThread(input, settings, '当前浏览器不支持后台 Worker，已切换主线程运行');
      return;
    }
    this.worker.onmessage = (event: MessageEvent<WorkerResponsePayload>) => {
      if (event.data.id !== id) return;
      this.worker?.terminate();
      this.worker = null;
      this.store.setBatchRunning(false);
      this.store.setBatchResults(event.data.results);
    };
    this.worker.onerror = error => {
      this.worker?.terminate();
      this.worker = null;
      this.store.setBatchRunning(false);
      void this.runOnMainThread(
        input,
        settings,
        `后台 Worker 加载失败（${this.workerErrorMessage(error)}），已切换主线程运行`
      );
    };
    const payload: WorkerRequestPayload = { id, input, settings };
    this.worker.postMessage(payload);
  }

  private cancel(): void {
    this.worker?.terminate();
    this.worker = null;
    this.store.setBatchRunning(false);
    byId('batchProgressLabel').textContent = '测试已停止。';
    byId('batchAnalysisStatus').className = 'batch-analysis-status warning';
    byId('batchAnalysisStatus').textContent = '测试已停止。';
  }

  private async stabilizeAndRetest(): Promise<void> {
    if (this.store.state.batchRunning) return;
    const results = this.store.state.batchResults;
    const generator = this.store.state.document.generator;
    let safePercent = clampInt(generator.safeProgressPercent, 50, 95, 70);
    let blockers = clampInt(generator.lateBlockerCount, 1, 4, 2);
    let delay = clampInt(generator.capacityDelayRatio, 10, 100, 25);
    let mode: 'mixed' | 'color' | 'capacity' = generator.bottleneckMode;

    if (results) {
      const normal = this.normalTotals(results);
      const normalDeadlock = normal.deadlocks / Math.max(1, normal.runs);
      const p10 = batchPercentile(results.bottleneckProgresses, .10);
      const p90 = batchPercentile(results.bottleneckProgresses, .90);
      const optimal = results.strategyStats.optimal;
      if ((optimal && optimal.wins < optimal.runs) || normalDeadlock > .05) {
        blockers = Math.min(2, blockers);
        delay = Math.min(25, delay);
        mode = 'capacity';
      }
      if (p10 !== null && p10 < .50 && p90 !== null && p90 > .90) {
        safePercent = 70;
      } else if (p10 !== null && p10 < .50) {
        safePercent = Math.min(85, safePercent + 5);
      } else if (p90 !== null && p90 > .90) {
        safePercent = Math.max(60, safePercent - 5);
      }
    } else {
      safePercent = 70;
      blockers = Math.min(2, blockers);
      delay = Math.min(25, delay);
      mode = 'capacity';
    }
    this.store.setGenerator({ safeProgressPercent: safePercent, lateBlockerCount: blockers, capacityDelayRatio: delay, bottleneckMode: mode });
    this.store.autoDistribute();
    byId('batchAnalysisStatus').className = 'batch-analysis-status';
    byId('batchAnalysisStatus').textContent = `已按稳态规则重排：顺畅节点 ${safePercent}%，阻塞盒 ${blockers} 个，容量延迟 ${delay}%，并采用每层最多1个阻塞盒的轮换布局。正在重新测试。`;
    await new Promise(resolve => window.setTimeout(resolve, 30));
    await this.run();
  }

  private normalTotals(results: BatchAnalysisResult): { runs: number; wins: number; deadlocks: number } {
    let runs = 0;
    let wins = 0;
    let deadlocks = 0;
    for (const id of NORMAL_STRATEGY_IDS) {
      const stats = results.strategyStats[id];
      if (!stats) continue;
      runs += stats.runs;
      wins += stats.wins;
      deadlocks += stats.deadlocks;
    }
    return { runs, wins, deadlocks };
  }

  private percent(value: number | null | undefined, digits = 1): string {
    if (value === null || value === undefined || !Number.isFinite(value)) return '—';
    return `${(value * 100).toFixed(digits)}%`;
  }

  render(): void {
    const store = this.store;
    const results = store.state.batchResults;
    byId<HTMLButtonElement>('runBatchAnalysisBtn').disabled = store.state.batchRunning;
    byId<HTMLButtonElement>('cancelBatchAnalysisBtn').disabled = !store.state.batchRunning;
    if (store.state.batchRunning) {
      byId('batchProgressLabel').textContent = '测试运行中，界面保持可操作…';
      byId('batchAnalysisStatus').className = 'batch-analysis-status';
      return;
    }
    if (!results) return;

    const total = results.totalRuns;
    const bottleneckValues = results.bottleneckProgresses;
    const deadlockValues = results.deadlockProgresses;
    const p10 = batchPercentile(bottleneckValues, .10);
    const p50 = batchPercentile(bottleneckValues, .50);
    const p90 = batchPercentile(bottleneckValues, .90);
    const deadlockP50 = batchPercentile(deadlockValues, .50);
    byId('batchTotalRuns').textContent = total.toLocaleString('zh-CN');
    byId('batchWinRate').textContent = this.percent(results.totalWins / Math.max(1, total));
    byId('batchDeadlockRate').textContent = this.percent(results.totalDeadlocks / Math.max(1, total));
    const normalTotals = this.normalTotals(results);
    const normalDeadlockRate = normalTotals.deadlocks / Math.max(1, normalTotals.runs);
    byId('batchNormalDeadlockRate').textContent = this.percent(normalDeadlockRate);
    byId('batchBottleneckRate').textContent = this.percent(bottleneckValues.length / Math.max(1, total));
    byId('batchBottleneckMedian').textContent = this.percent(p50);
    byId('batchBottleneckRange').textContent = p10 === null || p90 === null ? '—' : `${this.percent(p10)}～${this.percent(p90)}`;
    byId('batchDeadlockMedian').textContent = this.percent(deadlockP50);

    const strategyBody = byId('batchStrategyTableBody');
    strategyBody.innerHTML = '';
    for (const strategy of BATCH_STRATEGIES) {
      const stats = results.strategyStats[strategy.id];
      if (!stats) continue;
      const row = document.createElement('tr');
      const p50Strategy = batchPercentile(stats.bottleneckProgresses, .5);
      row.innerHTML = `<td>${strategy.name}</td><td>${strategy.description}</td><td>${stats.runs}</td><td>${this.percent(stats.wins / Math.max(1, stats.runs))}</td><td>${this.percent(stats.deadlocks / Math.max(1, stats.runs))}</td><td>${this.percent(stats.bottleneckProgresses.length / Math.max(1, stats.runs))}</td><td>${this.percent(p50Strategy)}</td><td>${this.percent(stats.finalProgressSum / Math.max(1, stats.runs))}</td>`;
      strategyBody.appendChild(row);
    }

    this.renderHistogram(byId('batchBottleneckHistogram'), bottleneckValues, '没有路径形成连续3个决策步以上的持续压力。');
    this.renderHistogram(byId('batchDeadlockHistogram'), deadlockValues, '没有路径进入硬死局。');

    const bucketBody = byId('batchBucketRangeTableBody');
    bucketBody.innerHTML = '';
    const phaseNames: Record<string, string> = { safe: '顺畅', blocker: '卡点', recovery: '解锁', manual: '手动' };
    store.state.document.buckets.forEach((bucket, index) => {
      const range = results.bucketRanges[index];
      const row = document.createElement('tr');
      if (!range || range.count === 0) {
        row.innerHTML = `<td>[${bucket.row}, ${bucket.col}] #${index + 1}</td><td>${bucket.colorId} / ${bucket.num}</td><td>${phaseNames[bucket.phase] ?? bucket.phase}</td><td>0</td><td>0.0%</td><td>—</td><td>—</td><td>—</td><td>—</td>`;
      } else {
        const average = range.sum / range.count;
        row.innerHTML = `<td>[${bucket.row}, ${bucket.col}] #${index + 1}</td><td>${bucket.colorId} / ${bucket.num}</td><td>${phaseNames[bucket.phase] ?? bucket.phase}</td><td>${range.count}</td><td>${this.percent(range.count / Math.max(1, total))}</td><td>${this.percent(range.min)}</td><td>${this.percent(average)}</td><td>${this.percent(range.max)}</td><td>${this.percent(range.max - range.min)}</td>`;
      }
      bucketBody.appendChild(row);
    });

    const winRate = results.totalWins / Math.max(1, total);
    const deadlockRate = results.totalDeadlocks / Math.max(1, total);
    const noPressureRate = 1 - bottleneckValues.length / Math.max(1, total);
    const expectsBottleneck = store.state.document.buckets.some(bucket => bucket.phase === 'blocker');
    const warnings: string[] = [];
    if (results.strategyStats.optimal && results.strategyStats.optimal.wins < results.strategyStats.optimal.runs) warnings.push('最优离场策略未达到100%通关，存在基础可解性风险');
    if (normalDeadlockRate > .05) warnings.push(`常规路径硬死局率为 ${this.percent(normalDeadlockRate)}，高于建议的5%`);
    if (deadlockRate > .35) warnings.push(`全策略硬死局率为 ${this.percent(deadlockRate)}；该指标包含风险混合路径，仅作为容错压力参考`);
    if (expectsBottleneck && p10 !== null && p10 < .50) warnings.push(`部分路径最早在 ${this.percent(p10)} 左右进入卡点，可能过早`);
    if (expectsBottleneck && p90 !== null && p90 > .90) warnings.push(`部分路径到 ${this.percent(p90)} 左右才进入卡点，可能被绕开`);
    if (expectsBottleneck && noPressureRate > .2) warnings.push(`${this.percent(noPressureRate)} 的路径未出现设定卡点，卡点覆盖不足`);
    const status = byId('batchAnalysisStatus');
    if (warnings.length) {
      status.className = 'batch-analysis-status warning';
      status.textContent = `测试完成，但需要关注：${warnings.join('；')}。`;
    } else {
      status.className = 'batch-analysis-status ok';
      status.textContent = p50 === null
        ? `测试完成：综合通关率 ${this.percent(winRate)}，常规路径硬死局率 ${this.percent(normalDeadlockRate)}，全策略硬死局率 ${this.percent(deadlockRate)}；未检测到持续卡点，符合当前布局。`
        : `测试完成：综合通关率 ${this.percent(winRate)}，常规路径硬死局率 ${this.percent(normalDeadlockRate)}，全策略硬死局率 ${this.percent(deadlockRate)}，首次卡点中位数 ${this.percent(p50)}。当前结果与本次关卡数据一致。`;
    }
  }

  private renderHistogram(container: HTMLElement, values: number[], emptyText: string): void {
    container.innerHTML = '';
    if (!values.length) {
      container.innerHTML = `<div style="color:var(--muted);font-size:12px;">${emptyText}</div>`;
      return;
    }
    const bins = new Array(10).fill(0);
    for (const value of values) bins[Math.min(9, Math.max(0, Math.floor(value * 10)))] += 1;
    const maxCount = Math.max(...bins, 1);
    bins.forEach((count, index) => {
      const row = document.createElement('div');
      row.className = 'batch-hist-row';
      const label = document.createElement('span');
      label.textContent = `${index * 10}-${(index + 1) * 10}%`;
      const track = document.createElement('div');
      track.className = 'batch-hist-track';
      const fill = document.createElement('div');
      fill.className = 'batch-hist-fill';
      fill.style.width = `${count / maxCount * 100}%`;
      track.appendChild(fill);
      const number = document.createElement('b');
      number.textContent = String(count);
      row.append(label, track, number);
      container.appendChild(row);
    });
  }
}
