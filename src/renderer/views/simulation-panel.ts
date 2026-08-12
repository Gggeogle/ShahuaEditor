import {
  ABSORPTION_ROWS,
  ABSORPTION_ROWS_MAX,
  ABSORPTION_ROWS_MIN,
  ROAD_CAPACITY
} from '../../shared/constants/gameplay';
import { PALETTE, textColor } from '../../shared/constants/palette';
import { clampInt } from '../../shared/utils/clamp';
import { findSimulationCandidate } from '../../core/simulation/gameplay-engine';
import { renderSimulationPreview } from '../canvas/editor-renderer';
import { byId, showToast } from '../dom';
import type { EditorStore } from '../store/editor-store';

export class SimulationPanel {
  private timerId: number | null = null;
  private running = false;
  private stepMs = 520;

  constructor(private store: EditorStore) {
    this.bindEvents();
    this.store.subscribe(() => this.render());
  }

  private bindEvents(): void {
    byId('resetSimulationBtn').addEventListener('click', () => {
      this.stopLoop();
      this.store.resetSimulation();
    });
    byId('toggleSimulationBtn').addEventListener('click', () => this.toggleLoop());
    byId('resolveSimulationBtn').addEventListener('click', () => {
      const result = this.store.advanceStep();
      if (this.autoMergeEnabled()) this.store.mergeRoadBuckets();
      if (['win', 'deadlock', 'empty'].includes(result.status)) this.stopLoop();
    });
    byId('simulationSpeed').addEventListener('change', () => {
      this.stepMs = clampInt(byId<HTMLSelectElement>('simulationSpeed').value, 180, 2000, 520);
      if (this.running) this.startLoop();
    });
    byId('gravityEnabled').addEventListener('change', () => {
      this.store.state.document.gameplay.gravity.enabled = byId<HTMLInputElement>('gravityEnabled').checked;
      this.store.state.simulation.gravityStable = false;
      this.store.markDirty(byId<HTMLInputElement>('gravityEnabled').checked ? '已启用全画布左右双向斜滑（向外优先）。' : '已关闭全画布左右双向斜滑。');
    });
    byId('gravitySubSteps').addEventListener('change', () => {
      const value = clampInt(byId<HTMLInputElement>('gravitySubSteps').value, 1, 64, 12);
      byId<HTMLInputElement>('gravitySubSteps').value = String(value);
      this.store.state.document.gameplay.gravity.subSteps = value;
      this.store.state.simulation.gravityStable = false;
      this.store.markDirty(`每次传送带推进执行 ${value} 个重力子步。`);
    });
    byId('roadCapacity').addEventListener('change', () => {
      const value = clampInt(byId<HTMLInputElement>('roadCapacity').value, 1, 20, 6);
      byId<HTMLInputElement>('roadCapacity').value = String(value);
      this.store.setRoadCapacity(value);
    });
    byId('absorptionRows').addEventListener('change', () => {
      const value = clampInt(
        byId<HTMLInputElement>('absorptionRows').value,
        ABSORPTION_ROWS_MIN,
        ABSORPTION_ROWS_MAX,
        ABSORPTION_ROWS
      );
      byId<HTMLInputElement>('absorptionRows').value = String(value);
      this.store.setAbsorptionRows(value);
    });
    byId('mergeRoadBtn').addEventListener('click', () => {
      const result = this.store.mergeRoadBuckets();
      if (result.merged === 0) {
        showToast('传送带上没有 ≥3 个的同色桶可合成。');
      } else {
        showToast(`已合成 ${result.merged} 个大桶，释放 ${result.freedSlots} 个槽位。`);
      }
    });
  }

  private autoMergeEnabled(): boolean {
    return byId<HTMLInputElement>('mergeSameColor').checked;
  }

  private stopLoop(): void {
    if (this.timerId !== null) {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }
    this.running = false;
  }

  private startLoop(): void {
    if (!this.store.state.simulation.road.length) {
      this.store.state.simulation.message = '传送带上暂无盒子，请先点击队首盒子上阵。';
      this.store.emit();
      return;
    }
    this.stopLoop();
    this.running = true;
    this.timerId = window.setInterval(() => {
      const result = this.store.advanceStep();
      if (this.autoMergeEnabled()) this.store.mergeRoadBuckets();
      if (['win', 'deadlock', 'empty'].includes(result.status)) this.stopLoop();
    }, this.stepMs);
    this.render();
  }

  private toggleLoop(): void {
    if (this.running) {
      this.stopLoop();
      this.store.state.simulation.message = '循环已暂停，可手动推进或继续运行。';
      this.store.emit();
    } else {
      this.store.state.simulation.message = '循环传送带开始运行。';
      this.store.emit();
      this.startLoop();
    }
  }

  private ensureRoadStructure(): HTMLElement {
    const road = byId('simRoad');
    let items = road.querySelector<HTMLElement>('.sim-road-items');
    const capacity = this.store.state.simulation.roadCapacity
      || this.store.state.document.gameplay?.roadCapacity
      || ROAD_CAPACITY;
    if (items && road.dataset.roadCapacity === String(capacity)) return items;
    road.innerHTML = '';
    road.dataset.roadCapacity = String(capacity);
    const markers = document.createElement('div');
    markers.className = 'sim-road-markers';
    markers.style.gridTemplateColumns = `repeat(${capacity}, minmax(0, 1fr))`;
    for (let index = 0; index < capacity; index += 1) {
      const marker = document.createElement('div');
      marker.className = 'sim-road-marker';
      markers.appendChild(marker);
    }
    items = document.createElement('div');
    items.className = 'sim-road-items';
    const empty = document.createElement('div');
    empty.className = 'sim-road-empty';
    empty.textContent = '传送带为空';
    road.append(markers, items, empty);
    return items;
  }

  private renderRoad(): void {
    const session = this.store.state.simulation;
    const capacity = Math.max(1, session.roadCapacity);
    const layer = this.ensureRoadStructure();
    const empty = byId('simRoad').querySelector<HTMLElement>('.sim-road-empty');
    if (empty) empty.hidden = session.road.length > 0;
    const liveIds = new Set(session.road.map(bucket => bucket.id));
    layer.querySelectorAll('.sim-road-item').forEach(item => {
      if (!liveIds.has((item as HTMLElement).dataset.bucketId ?? '')) item.remove();
    });

    for (const bucket of session.road) {
      let item = layer.querySelector<HTMLElement>(`[data-bucket-id="${bucket.id}"]`);
      const isNew = !item;
      if (!item) {
        item = document.createElement('div');
        item.className = 'sim-road-item no-transition';
        item.dataset.bucketId = bucket.id;
        item.style.left = `calc(${bucket.position * 100 / capacity}% + 5px)`;
        layer.appendChild(item);
        requestAnimationFrame(() => item?.classList.remove('no-transition'));
      }
      const color = PALETTE[bucket.colorId] ?? PALETTE[0];
      const remain = Math.max(0, bucket.capacity - bucket.filled);
      item.innerHTML = `<div class="sim-bucket" style="background:${color.hex};color:${textColor(color.hex)}"><span>色 ${bucket.colorId}</span><small>${bucket.filled} / ${bucket.capacity}</small><small>剩余 ${remain}</small></div>`;
      item.title = `位置 ${bucket.position + 1}，从左向右循环移动`;

      if (isNew) continue;
      if (bucket.justWrapped) {
        bucket.justWrapped = false;
        item.style.left = 'calc(100% + 5px)';
        item.style.opacity = '.25';
        window.setTimeout(() => {
          if (!item?.isConnected) return;
          item.classList.add('no-transition');
          item.style.left = '5px';
          item.style.opacity = '0';
          requestAnimationFrame(() => requestAnimationFrame(() => {
            if (!item.isConnected) return;
            item.classList.remove('no-transition');
            item.style.opacity = '1';
          }));
        }, 340);
      } else {
        item.style.left = `calc(${bucket.position * 100 / capacity}% + 5px)`;
        item.style.opacity = '1';
      }
    }
  }

  render(): void {
    const store = this.store;
    const session = store.state.simulation;
    if (!session.initialized) return;
    const people = store.simPeopleCount;
    const progress = store.simProgress;

    byId('simPeopleCount').textContent = people.toLocaleString('zh-CN');
    byId('simRoadCount').textContent = `${session.road.length} / ${session.roadCapacity}`;
    byId('simQueueCount').textContent = store.simQueueCount.toLocaleString('zh-CN');
    byId('simCompletedCount').textContent = session.completed.toLocaleString('zh-CN');
    byId('simProgressText').textContent = `${progress.percent.toFixed(1)}%`;
    byId('simProgressDetail').textContent = `${progress.removed.toLocaleString('zh-CN')} / ${progress.total.toLocaleString('zh-CN')}`;
    byId('simProgressFill').style.width = `${progress.percent.toFixed(3)}%`;
    byId<HTMLButtonElement>('toggleSimulationBtn').textContent = this.running ? '暂停循环' : '开始循环';
    byId<HTMLInputElement>('gravityEnabled').checked = store.state.document.gameplay?.gravity?.enabled !== false;
    byId<HTMLInputElement>('gravitySubSteps').value = String(store.state.document.gameplay?.gravity?.subSteps ?? 12);
    byId<HTMLInputElement>('roadCapacity').value = String(session.roadCapacity);
    byId<HTMLInputElement>('absorptionRows').value = String(session.absorptionRows || ABSORPTION_ROWS);
    this.renderRoad();

    const queueGrid = byId('simQueueGrid');
    queueGrid.innerHTML = '';
    queueGrid.style.gridTemplateColumns = `repeat(${store.state.document.bucketCols}, 50px)`;
    const maxRows = Math.max(0, ...session.queues.map(queue => queue.length));
    for (let row = 0; row < maxRows; row += 1) {
      for (let col = 0; col < store.state.document.bucketCols; col += 1) {
        const bucket = session.queues[col]?.[row];
        if (!bucket) {
          const empty = document.createElement('div');
          empty.style.width = '50px';
          empty.style.height = '60px';
          queueGrid.appendChild(empty);
          continue;
        }
        const color = PALETTE[bucket.colorId] ?? PALETTE[0];
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'sim-queue-card';
        button.style.background = color.hex;
        button.style.color = textColor(color.hex);
        if (row === 0) button.classList.add('front');
        if (row !== 0 || session.road.length >= session.roadCapacity) button.classList.add('blocked');
        button.disabled = row !== 0 || session.road.length >= session.roadCapacity;
        button.title = row === 0 ? `点击第 ${col + 1} 列队首盒子从左端上阵` : '只有每列最前方盒子可上阵';
        const label = document.createElement('span');
        label.textContent = `色 ${bucket.colorId}`;
        const capacity = document.createElement('small');
        capacity.textContent = String(bucket.capacity);
        button.append(label, capacity);
        if (row === 0) {
          button.addEventListener('click', () => {
            store.deployBucket(col);
            if (this.autoMergeEnabled()) store.mergeRoadBuckets();
            if (!this.running) this.startLoop();
          });
        }
        queueGrid.appendChild(button);
      }
    }

    const roadFull = session.road.length >= session.roadCapacity;
    const canAbsorb = session.road.some(bucket => Boolean(findSimulationCandidate(session, bucket.colorId)));
    const status = byId('simulationStatus');
    status.textContent = session.message;
    status.classList.toggle('warning', people > 0 && roadFull && !canAbsorb && session.gravityStable);
    renderSimulationPreview(byId<HTMLCanvasElement>('simPreviewCanvas'), session, progress.percent);
  }
}
