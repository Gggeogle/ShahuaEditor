import {
  ABSORPTION_ROWS,
  BUCKET_COLS_MAX,
  BUCKET_PHASE_NAMES,
  BUCKET_ROWS_MAX,
  ROAD_CAPACITY
} from '../../shared/constants/gameplay';
import { PALETTE, textColor } from '../../shared/constants/palette';
import { clampInt, clampNumber } from '../../shared/utils/clamp';
import { computeCapacityStatus, getBucketSlotCount } from '../../core/buckets/bucket-capacity';
import type { BucketGenerationResult, GenerationMeta } from '../../shared/models/level';
import { renderPaletteButtons } from '../palette-ui';
import { byId, showToast } from '../dom';
import type { EditorStore } from '../store/editor-store';
import { buildSimulationColumns } from '../../core/simulation/gravity-engine';
import {
  DEFAULT_BOTTLENECK_TARGET,
  DEFAULT_GENERATION_TARGET,
  generateAndTuneBucketLayout,
  type BottleneckTargetOptions,
  type BucketGenerationContext,
  type GenerationTargetOptions,
  type TunedBucketLayoutResult
} from '../../core/buckets/bucket-layout-tuner';
import type { BucketGenerationProfile } from '../../shared/models/bucket';

export class BucketPanel {
  private lastGeneration: BucketGenerationResult | null = null;

  constructor(private store: EditorStore) {
    this.bindEvents();
    this.store.subscribe(() => this.render());
  }

  private bindEvents(): void {
    byId('bucketRows').addEventListener('input', () => {
      this.updateCountLimit(true);
      this.renderCapacityStatus();
    });
    byId('bucketCols').addEventListener('input', () => {
      this.updateCountLimit(true);
      this.renderCapacityStatus();
    });

    const applyCapacitySettings = () => {
      const settings = this.readCapacitySettings();
      this.store.setCapacityRules(settings);
      if (this.store.totalPeople > 0 && this.store.state.document.buckets.length > 0) {
        this.store.autoDistribute();
        showToast('盒子容量已按新规则更新。');
      }
    };
    byId('bucketMaxCapacity').addEventListener('change', applyCapacitySettings);
    byId('preferredCapacityPrimary').addEventListener('change', applyCapacitySettings);
    byId('preferredCapacitySecondary').addEventListener('change', applyCapacitySettings);

    byId('applyGridSizeBtn').addEventListener('click', () => {
      const rows = clampInt(byId<HTMLInputElement>('bucketRows').value, 1, BUCKET_ROWS_MAX, this.store.state.document.bucketRows);
      const cols = clampInt(byId<HTMLInputElement>('bucketCols').value, 1, BUCKET_COLS_MAX, this.store.state.document.bucketCols);
      byId<HTMLInputElement>('bucketRows').value = String(rows);
      byId<HTMLInputElement>('bucketCols').value = String(cols);
      this.store.resizeBuckets(rows, cols);
    });
    byId('autoDistributeBtn').addEventListener('click', () => {
      if (!this.store.totalPeople) {
        showToast('当前图案没有人物数据，无法生成盒子。');
        return;
      }
      this.syncGeneratorInputs();
      this.lastGeneration = this.store.autoDistribute();
      showToast('进度卡点盒子布局生成完成。');
    });
    byId('randomizeBucketBtn').addEventListener('click', () => this.store.randomizeBucketColors());
    byId('clearBucketsBtn').addEventListener('click', () => {
      const confirmed = window.confirm(`确认将全部盒子恢复为颜色 0、容量 ${this.store.state.document.capacityRules.preferredCapacities[0] ?? 200} 吗？`);
      if (!confirmed) return;
      this.store.resetBuckets();
      this.lastGeneration = null;
    });
    byId('tuneBucketsBtn').addEventListener('click', () => void this.runTune());
    byId('spacingX').addEventListener('change', () => {
      this.store.setSpacing(
        clampNumber(byId<HTMLInputElement>('spacingX').value, -999, 999, 0.08),
        this.store.state.document.spacingY
      );
    });
    byId('spacingY').addEventListener('change', () => {
      this.store.setSpacing(
        this.store.state.document.spacingX,
        clampNumber(byId<HTMLInputElement>('spacingY').value, -999, 999, 0.08)
      );
    });
    byId('bucketColorId').addEventListener('change', () => {
      const value = clampInt(byId<HTMLInputElement>('bucketColorId').value, 0, 18, this.store.getSelectedBucket()?.colorId ?? 0);
      this.store.updateSelectedBucket({ colorId: value });
    });
    byId('bucketCapacity').addEventListener('change', () => {
      const value = clampInt(
        byId<HTMLInputElement>('bucketCapacity').value,
        1,
        this.store.state.document.capacityRules.maxCapacity,
        this.store.getSelectedBucket()?.num ?? 1
      );
      this.store.updateSelectedBucket({ num: value });
    });
    byId('mysteryBucket').addEventListener('change', () => {
      this.store.updateSelectedBucket({ mystery: byId<HTMLInputElement>('mysteryBucket').checked });
    });

    byId('safeProgressPercent').addEventListener('change', () => {
      this.store.setGenerator({ safeProgressPercent: clampInt(byId<HTMLInputElement>('safeProgressPercent').value, 50, 95, 74) });
    });
    byId('lateBlockerCount').addEventListener('change', () => {
      this.store.setGenerator({ lateBlockerCount: clampInt(byId<HTMLInputElement>('lateBlockerCount').value, 0, 4, 2) });
    });
    byId('bottleneckMode').addEventListener('change', () => {
      const value = byId<HTMLSelectElement>('bottleneckMode').value;
      this.store.setGenerator({ bottleneckMode: (['mixed', 'color', 'capacity'].includes(value) ? value : 'capacity') as 'mixed' | 'color' | 'capacity' });
    });
    byId('capacityDelayRatio').addEventListener('change', () => {
      this.store.setGenerator({ capacityDelayRatio: clampInt(byId<HTMLInputElement>('capacityDelayRatio').value, 10, 100, 25) });
    });
    byId('bottleneckWarmupRows').addEventListener('change', () => {
      this.store.setGenerator({ bottleneckWarmupRows: clampInt(byId<HTMLInputElement>('bottleneckWarmupRows').value, 1, 4, 2) });
    });
    byId('generationProfile').addEventListener('change', () => {
      const value = byId<HTMLSelectElement>('generationProfile').value;
      this.store.setGenerator({
        profile: (['easy', 'soft80', 'hard80'].includes(value) ? value : 'soft80') as BucketGenerationProfile
      });
      this.syncModeFields();
    });
    byId('hiddenColorCount').addEventListener('change', () => {
      this.store.setGenerator({ hiddenColorCount: clampInt(byId<HTMLInputElement>('hiddenColorCount').value, 2, 4, 3) });
    });
    byId('hiddenPrimaryRatio').addEventListener('change', () => {
      this.store.setGenerator({ hiddenPrimaryRatio: clampNumber(byId<HTMLInputElement>('hiddenPrimaryRatio').value, 30, 60, 45) / 100 });
    });
    byId('allowForcedDeadlock').addEventListener('change', () => {
      this.store.setGenerator({ allowForcedDeadlock: byId<HTMLInputElement>('allowForcedDeadlock').checked });
    });
  }

  private readCapacitySettings() {
    const maxCapacity = clampInt(byId<HTMLInputElement>('bucketMaxCapacity').value, 1, 99999, 200);
    const primary = clampInt(byId<HTMLInputElement>('preferredCapacityPrimary').value, 1, maxCapacity, Math.min(200, maxCapacity));
    const secondary = clampInt(byId<HTMLInputElement>('preferredCapacitySecondary').value, 1, maxCapacity, Math.min(100, maxCapacity));
    const preferredCapacities: number[] = [];
    for (const value of [primary, secondary]) {
      if (!preferredCapacities.includes(value)) preferredCapacities.push(value);
    }
    return { maxCapacity, preferredCapacities };
  }

  private async runTune(): Promise<void> {
    const store = this.store;
    if (!store.totalPeople || !store.state.document.buckets.length) {
      showToast('当前图案没有人物数据，无法生成。');
      return;
    }
    this.syncGeneratorInputs();
    const btn = byId<HTMLButtonElement>('tuneBucketsBtn');
    const progress = byId('tuneProgressText');
    btn.disabled = true;
    progress.textContent = '正在按当前模式生成并验证（多策略模拟中，请稍候）…';
    byId('tuneResultPanel').hidden = true;
    await new Promise(resolve => setTimeout(resolve, 30));
    try {
      const doc = store.state.document;
      const grids = doc.grids;
      const columns = buildSimulationColumns(grids);
      const roadCapacity = doc.gameplay?.roadCapacity ?? ROAD_CAPACITY;
      const absorptionRows = doc.gameplay?.absorptionRows ?? ABSORPTION_ROWS;
      const context: BucketGenerationContext = {
        grids,
        columns,
        rows: doc.bucketRows,
        cols: doc.bucketCols,
        capacitySettings: doc.capacityRules,
        roadCapacity,
        absorptionRows
      };
      const generator = doc.generator;
      const profile = generator.profile ?? 'soft80';
      const targetProgress = clampNumber(byId<HTMLInputElement>('tuneTargetProgress').value, 50, 95, 80) / 100;
      const warmup = clampNumber(byId<HTMLInputElement>('tuneWarmup').value, 60, 90, 74) / 100;
      const runs = clampInt(byId<HTMLInputElement>('tuneRuns').value, 3, 50, 20);
      const plan = store.getUpperColorPlan();
      const baseOptions = {
        safeProgressPercent: generator.safeProgressPercent,
        lateBlockerCount: generator.lateBlockerCount,
        bottleneckMode: generator.bottleneckMode,
        capacityDelayRatio: generator.capacityDelayRatio,
        warmupRows: generator.bottleneckWarmupRows,
        seed: doc.imageSource.seed,
        rows: doc.bucketRows,
        cols: doc.bucketCols,
        capacitySettings: doc.capacityRules,
        absorptionRows,
        roadCapacity,
        blockerWarmupProgress: warmup,
        targetBottleneckProgress: targetProgress,
        profile,
        hiddenColorIds: plan?.selectedColors ?? [],
        hiddenPrimaryColorId: plan?.primaryColorId ?? -1,
        reservedRareColorId: plan?.reservedRareColorId ?? null,
        allowForcedDeadlock: generator.allowForcedDeadlock
      };
      const target: GenerationTargetOptions = {
        ...DEFAULT_GENERATION_TARGET,
        profile,
        targetBottleneckProgress: targetProgress,
        bottleneckTolerance: clampNumber(byId<HTMLInputElement>('tuneTolerance').value, 1, 10, 5) / 100,
        allowForcedDeadlock: generator.allowForcedDeadlock,
        quickRunsPerStrategy: Math.max(3, Math.min(20, runs)),
        finalRunsPerStrategy: runs
      };
      const result = generateAndTuneBucketLayout(context, baseOptions, target);
      const meta: GenerationMeta | null = result.analysis ? {
        profile,
        targetBottleneckProgress: targetProgress,
        actualBottleneckP10: result.analysis.bottleneckP10 ?? undefined,
        actualBottleneckP50: result.analysis.bottleneckP50 ?? undefined,
        actualBottleneckP90: result.analysis.bottleneckP90 ?? undefined,
        bottleneckRate: result.analysis.bottleneckRate,
        normalDeadlockRate: result.analysis.normalDeadlockRate,
        optimalWinRate: result.analysis.optimalWinRate,
        naturalPassRate: result.analysis.naturalPassRate,
        rareGateDeployProgress: result.analysis.rareGateDeployProgress ?? undefined,
        dualOversizeOverlapProgress: result.analysis.dualOversizeOverlapProgress ?? undefined,
        maxConcurrentBlockedBuckets: result.analysis.maxConcurrentBlockedBuckets,
        minEffectiveRoadSlots: result.analysis.minEffectiveRoadSlots ?? undefined,
        requiresRescue: result.analysis.requiresRescue,
        safeProgressPercent: result.parameters.safeProgressPercent,
        blockerWarmupProgress: result.parameters.blockerWarmupProgress,
        blockerCount: result.parameters.blockerCount,
        capacityDelayRatio: result.parameters.capacityDelayRatio,
        tuneScore: result.score,
        tuneCandidates: result.triedCandidates,
        accepted: result.accepted
      } : null;
      store.applyGeneratedLayout(result.layout, meta);
      this.renderTuneResult(result, target);
      progress.textContent = `生成完成（共验证 ${result.triedCandidates} 套候选）。`;
    } catch (error) {
      progress.textContent = '校准失败。';
      showToast(`校准失败：${(error as Error).message}`);
    } finally {
      btn.disabled = false;
    }
  }

  private renderTuneResult(result: TunedBucketLayoutResult, target: GenerationTargetOptions): void {
    const panel = byId('tuneResultPanel');
    panel.hidden = false;
    const a = result.analysis;
    const fmt = (value: number | null | undefined): string => value != null ? `${(value * 100).toFixed(1)}%` : '—';
    panel.className = `tune-result-panel ${result.accepted ? 'ok' : 'warn'}`;
    const profileName = target.profile === 'easy' ? '轻松通关' : target.profile === 'hard80' ? '80%强卡' : '80%软卡';
    const p10 = a?.bottleneckP10 != null ? (a.bottleneckP10 * 100).toFixed(1) : '—';
    const p50 = a?.bottleneckP50 != null ? (a.bottleneckP50 * 100).toFixed(1) : '—';
    const p90 = a?.bottleneckP90 != null ? (a.bottleneckP90 * 100).toFixed(1) : '—';
    const hardLine = target.profile === 'hard80' && a
      ? `<div><b>稀有门闩首现：</b>${fmt(a.rareGateDeployProgress)}　<b>双大桶重叠：</b>${fmt(a.dualOversizeOverlapProgress)}　<b>峰值阻塞桶：</b>${a.maxConcurrentBlockedBuckets.toFixed(1)}　<b>最低有效槽位：</b>${a.minEffectiveRoadSlots?.toFixed(1) ?? '—'}</div>`
      : '';
    const easyLine = target.profile === 'easy' && a
      ? `<div><b>综合通关率：</b>${fmt(a.winRate)}　<b>持续卡点率：</b>${fmt(a.bottleneckRate)}</div>`
      : '';
    const warnings = result.warnings.length
      ? `<div style="color:#ffbf62">说明：${result.warnings.join('；')}</div>`
      : '';
    panel.innerHTML = `
      <div><b>生成模式：</b>${profileName}　<b>目标卡点：</b>${(target.targetBottleneckProgress * 100).toFixed(0)}%（±${(target.bottleneckTolerance * 100).toFixed(0)}%）</div>
      <div><b>预测卡点 P50：</b>${p50}　<b>P10～P90：</b>${p10}～${p90}</div>
      <div><b>卡点触发率：</b>${fmt(a?.bottleneckRate)}　<b>最优路线通关率：</b>${fmt(a?.optimalWinRate)}　<b>常规路线硬死局率：</b>${fmt(a?.normalDeadlockRate)}</div>
      ${hardLine}
      ${easyLine}
      <div><b>最终参数：</b>顺畅 ${result.parameters.safeProgressPercent}% · blocker预热 ${(result.parameters.blockerWarmupProgress * 100).toFixed(0)}% · 阻塞 ${result.parameters.blockerCount} · 残留 ${(result.parameters.capacityDelayRatio * 100).toFixed(0)}% · ${result.parameters.bottleneckMode}</div>
      <div><b>结果：</b>${result.accepted ? '通过' : '未完全达标'}（评分 ${result.score.toFixed(1)}，共 ${result.triedCandidates} 套候选）</div>
      ${warnings}
    `;
  }

  private syncGeneratorInputs(): void {
    const generator = this.store.state.document.generator;
    byId<HTMLSelectElement>('generationProfile').value = generator.profile ?? 'soft80';
    byId<HTMLInputElement>('safeProgressPercent').value = String(generator.safeProgressPercent);
    byId<HTMLInputElement>('lateBlockerCount').value = String(generator.lateBlockerCount);
    byId<HTMLSelectElement>('bottleneckMode').value = generator.bottleneckMode;
    byId<HTMLInputElement>('capacityDelayRatio').value = String(generator.capacityDelayRatio);
    byId<HTMLInputElement>('bottleneckWarmupRows').value = String(generator.bottleneckWarmupRows);
    byId<HTMLInputElement>('hiddenColorCount').value = String(generator.hiddenColorCount);
    byId<HTMLInputElement>('hiddenPrimaryRatio').value = String(Math.round((generator.hiddenPrimaryRatio ?? 0.45) * 100));
    byId<HTMLInputElement>('allowForcedDeadlock').checked = generator.allowForcedDeadlock === true;
    this.syncModeFields();
  }

  /** 按生成模式显示/隐藏参数（规格 §49）。 */
  private syncModeFields(): void {
    const profile = this.store.state.document.generator.profile ?? 'soft80';
    const toggle = (selector: string, show: boolean): void => {
      document.querySelectorAll<HTMLElement>(selector).forEach(element => {
        element.hidden = !show;
      });
    };
    toggle('.mode-easy-soft80', profile === 'easy' || profile === 'soft80');
    toggle('.mode-soft80', profile === 'soft80');
    toggle('.mode-soft80-only', profile === 'soft80');
    toggle('.mode-not-easy', profile !== 'easy');
    toggle('.mode-easy-hard', profile === 'easy' || profile === 'hard80');
    toggle('.mode-hard80', profile === 'hard80');
  }

  private updateCountLimit(usePendingInputs: boolean): void {
    const doc = this.store.state.document;
    const rows = usePendingInputs
      ? clampInt(byId<HTMLInputElement>('bucketRows').value, 1, BUCKET_ROWS_MAX, doc.bucketRows)
      : doc.bucketRows;
    const cols = usePendingInputs
      ? clampInt(byId<HTMLInputElement>('bucketCols').value, 1, BUCKET_COLS_MAX, doc.bucketCols)
      : doc.bucketCols;
    const total = getBucketSlotCount(rows, cols);
    const prefix = usePendingInputs && (rows !== doc.bucketRows || cols !== doc.bucketCols) ? '待应用布局' : '当前布局';
    byId('bucketCountLimit').textContent = `${prefix}固定盒子总数：${rows} × ${cols} = ${total}。单盒最大容量 ${doc.capacityRules.maxCapacity}；容量不足时只在固定槽位和最大容量内重新分配，不新增盒子，也不修改行列。`;
  }

  private renderCapacityStatus(): void {
    const doc = this.store.state.document;
    const counts = this.store.peopleCounts();
    const status = computeCapacityStatus(doc.bucketRows, doc.bucketCols, counts, doc.capacityRules);
    const element = byId('capacityRuleStatus');
    element.classList.remove('ok', 'warning', 'error');
    element.classList.add(status.status);
    element.textContent = status.text;
  }

  render(): void {
    const store = this.store;
    const doc = store.state.document;
    const settings = doc.capacityRules;

    byId<HTMLInputElement>('bucketRows').value = String(doc.bucketRows);
    byId<HTMLInputElement>('bucketCols').value = String(doc.bucketCols);
    byId<HTMLInputElement>('spacingX').value = String(doc.spacingX);
    byId<HTMLInputElement>('spacingY').value = String(doc.spacingY);
    byId<HTMLInputElement>('bucketMaxCapacity').value = String(settings.maxCapacity);
    byId<HTMLInputElement>('preferredCapacityPrimary').value = String(settings.preferredCapacities[0] ?? settings.maxCapacity);
    byId<HTMLInputElement>('preferredCapacitySecondary').value = String(settings.preferredCapacities[1] ?? Math.min(100, settings.maxCapacity));
    byId<HTMLInputElement>('bucketCapacity').max = String(settings.maxCapacity);
    byId<HTMLInputElement>('preferredCapacityPrimary').max = String(settings.maxCapacity);
    byId<HTMLInputElement>('preferredCapacitySecondary').max = String(settings.maxCapacity);
    this.syncGeneratorInputs();
    this.updateCountLimit(false);
    this.renderCapacityStatus();

    const grid = byId('bucketGrid');
    grid.innerHTML = '';
    grid.style.gridTemplateColumns = `repeat(${doc.bucketCols}, 54px)`;
    const visualGapX = Math.max(4, 7 + clampNumber(doc.spacingX, -1, 5, 0.08) * 12);
    const visualGapY = Math.max(4, 7 + clampNumber(doc.spacingY, -1, 5, 0.08) * 12);
    grid.style.columnGap = `${visualGapX}px`;
    grid.style.rowGap = `${visualGapY}px`;

    doc.buckets.forEach((bucket, index) => {
      const color = PALETTE[bucket.colorId] ?? PALETTE[0];
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'bucket-card';
      const phase = ['safe', 'blocker', 'recovery', 'manual'].includes(bucket.phase) ? bucket.phase : 'manual';
      button.classList.add(`phase-${phase}`);
      if (index === store.state.selectedBucketIndex) button.classList.add('selected');
      if (bucket.mystery) button.classList.add('mystery');
      button.style.background = color.hex;
      button.style.color = textColor(color.hex);
      const phaseName = BUCKET_PHASE_NAMES[phase] ?? phase;
      button.title = `第 ${bucket.row + 1} 行，第 ${bucket.col + 1} 列；颜色 ${bucket.colorId}；容量 ${bucket.num}；阶段 ${phaseName}${bucket.note ? `；${bucket.note}` : ''}`;
      const id = document.createElement('span');
      id.className = 'bucket-id';
      id.textContent = String(bucket.colorId);
      const order = document.createElement('span');
      order.className = 'bucket-order';
      order.textContent = Number.isFinite(bucket.order) ? `#${bucket.order}` : '—';
      const num = document.createElement('span');
      num.className = 'bucket-num';
      num.textContent = String(bucket.num);
      const phaseLabel = document.createElement('span');
      phaseLabel.className = 'bucket-phase';
      phaseLabel.textContent = phaseName;
      button.append(id, order, num, phaseLabel);
      button.addEventListener('click', () => store.selectBucket(index));
      grid.appendChild(button);
    });

    const selected = store.getSelectedBucket();
    if (selected) {
      byId('selectedBucketTitle').textContent = `当前选中盒子 [${selected.row}, ${selected.col}]（第 ${selected.row + 1} 行，第 ${selected.col + 1} 列）`;
      byId<HTMLInputElement>('bucketColorId').value = String(selected.colorId);
      byId<HTMLInputElement>('bucketCapacity').value = String(selected.num);
      byId<HTMLInputElement>('mysteryBucket').checked = Boolean(selected.mystery);
    }

    renderPaletteButtons(byId('bucketPalette'), selected?.colorId ?? 0, id => {
      store.updateSelectedBucket({ colorId: id });
    });

    const totalCapacity = doc.buckets.reduce((sum, bucket) => sum + bucket.num, 0);
    const usedColors = new Set(doc.buckets.map(bucket => bucket.colorId)).size;
    const phaseCounts = doc.buckets.reduce<Record<string, number>>((result, bucket) => {
      const phase = bucket.phase || 'manual';
      result[phase] = (result[phase] || 0) + 1;
      return result;
    }, {});
    byId('bucketSummary').textContent =
      `盒子总数：${doc.buckets.length}/${getBucketSlotCount(doc.bucketRows, doc.bucketCols)}（固定）　总容量：${totalCapacity.toLocaleString('zh-CN')}　单盒上限：${settings.maxCapacity}　优先容量：${settings.preferredCapacities.join('/')}　盒子颜色数：${usedColors}　人物总数：${store.totalPeople.toLocaleString('zh-CN')}　顺畅/卡点/解锁：${phaseCounts.safe || 0}/${phaseCounts.blocker || 0}/${phaseCounts.recovery || 0}`;

    this.renderGenerationReport();
  }

  private renderGenerationReport(): void {
    const report = byId('generationReport');
    const result = this.lastGeneration;
    if (!result) {
      report.textContent = '尚未生成进度卡点布局。';
      return;
    }
    const doc = this.store.state.document;
    const slotCount = getBucketSlotCount(doc.bucketRows, doc.bucketCols);
    const estimateText = result.estimate.win
      ? '推荐顺序预计可以通关，后期卡点为暂时占位'
      : `推荐顺序预计首次满 5 个盒子死锁约在 ${(result.estimate.progress * 100).toFixed(1)}%`;
    const coverageText = result.counts.unresolvedColors.length > 0
      ? `当前最大容量下仍缺少容量，未强行突破上限`
      : result.counts.addedCapacity > 0
        ? `已在最大容量 ${result.counts.maxCapacity} 内自动补足 ${result.counts.addedCapacity.toLocaleString('zh-CN')} 容量`
        : '现有盒子容量已按规则完整覆盖全部人物';
    const generationTitle = result.counts.unresolvedColors.length > 0 ? '生成完成（容量未完整覆盖）' : '生成完成';
    const warnings = result.warnings.length
      ? `<br><span style="color:#ffbf62">说明：${result.warnings.join('；')}。</span>`
      : '';
    report.innerHTML = `<strong>${generationTitle}：</strong>本关盒子数量严格固定为 ${doc.bucketRows} × ${doc.bucketCols} = ${slotCount} 个；单盒最大容量 ${result.counts.maxCapacity}，优先容量 ${result.counts.preferredCapacities.join('、')}；${coverageText}，不会增加盒子，也不会修改行列。顺畅阶段 ${result.counts.safe} 个，规划消除 ${(result.counts.actualSafeProgress * 100).toFixed(1)}%；后期卡点 ${result.counts.blocker} 个，解锁推进 ${result.counts.recovery} 个。<br>卡点从 ${doc.generator.safeProgressPercent}% 节点之后开始按层出现；每层最多 1 个阻塞盒，其余位置为恢复盒，阻塞列按层轮换。<br><strong>模拟校验：</strong>${estimateText}。${warnings}`;
  }
}
