import {
  PHYSICAL_ROWS_PER_LOGICAL_ROW,
  UPPER_LOGICAL_ROWS_MAX
} from '../../shared/constants/gameplay';
import { PALETTE, textColor } from '../../shared/constants/palette';
import { clampInt } from '../../shared/utils/clamp';
import { getImageDrawRect, quantizePixels, type QuantizeOptions } from '../../core/grid/image-quantizer';
import { renderPreview } from '../canvas/preview-renderer';
import { renderPaletteButtons } from '../palette-ui';
import { byId, showToast } from '../dom';
import type { EditorStore } from '../store/editor-store';
import type { FitMode } from '../../shared/models/level';

export class GridPanel {
  private sourceImage: HTMLImageElement | null = null;
  private sourceFileName = '';
  private selectedUpperRow = -1;
  private openEditorRequest: (target: 'combined' | 'upper') => void = () => undefined;

  constructor(private store: EditorStore) {
    this.bindEvents();
    this.populateTransparentSelect();
    this.store.subscribe(() => this.render());
  }

  onOpenEditor(handler: (target: 'combined' | 'upper') => void): void {
    this.openEditorRequest = handler;
  }

  private bindEvents(): void {
    byId('imageInput').addEventListener('change', event => {
      const file = (event.target as HTMLInputElement).files?.[0];
      if (!file) return;
      if (!file.type.startsWith('image/')) {
        showToast('请选择 PNG、JPG、JPEG 或 WebP 图片。');
        return;
      }
      const reader = new FileReader();
      reader.onerror = () => showToast('图片读取失败。');
      reader.onload = () => {
        const image = new Image();
        image.onerror = () => showToast('图片解析失败。');
        image.onload = () => {
          this.sourceImage = image;
          this.sourceFileName = file.name;
          this.rebuildFromSourceImage();
        };
        image.src = String(reader.result);
      };
      reader.readAsDataURL(file);
    });

    byId('rebuildBtn').addEventListener('click', () => this.rebuildFromSourceImage());
    byId('applyGridSizeBtn').addEventListener('click', () => this.applyGridSize());
    byId('gridSize').addEventListener('keydown', event => {
      if (event.key === 'Enter') this.applyGridSize();
    });

    byId('colorLimit').addEventListener('change', () => {
      const value = clampInt(byId<HTMLInputElement>('colorLimit').value, 2, 19, 19);
      this.store.setImageSource({ colorLimit: value });
    });
    byId('fitMode').addEventListener('change', () => {
      this.store.setImageSource({ fitMode: (byId<HTMLSelectElement>('fitMode').value as FitMode) });
    });
    byId('alphaThreshold').addEventListener('change', () => {
      this.store.setImageSource({ alphaThreshold: clampInt(byId<HTMLInputElement>('alphaThreshold').value, 0, 254, 16) });
    });
    byId('seed').addEventListener('change', () => {
      this.store.setImageSource({ seed: clampInt(byId<HTMLInputElement>('seed').value, -2147483648, 2147483647, 390840) });
    });
    byId('transparentColor').addEventListener('change', () => {
      this.store.setImageSource({ transparentColorId: clampInt(byId<HTMLSelectElement>('transparentColor').value, 0, 18, 11) });
    });
    byId('nearestNeighbor').addEventListener('change', () => {
      this.store.setImageSource({ nearestNeighbor: byId<HTMLInputElement>('nearestNeighbor').checked });
    });
    byId('cleanIsolated').addEventListener('change', () => {
      this.store.setImageSource({ cleanIsolatedPixels: byId<HTMLInputElement>('cleanIsolated').checked });
    });

    byId('applyUpperRowsBtn').addEventListener('click', () => this.applyUpperRows());
    byId('autoUpperRowsBtn').addEventListener('click', () => this.store.autoGenerateUpperColors());
    byId('upperGridRows').addEventListener('keydown', event => {
      if (event.key === 'Enter') this.applyUpperRows();
    });
    byId('editUpperGridBtn').addEventListener('click', () => {
      if (this.store.state.document.grids.upperRows === 0) {
        showToast('请先把上方补充颜色行数设置为大于 0。');
        return;
      }
      this.openEditorRequest('upper');
    });
    byId('previewCard').addEventListener('click', () => this.openEditorRequest('combined'));
    byId('previewCard').addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        this.openEditorRequest('combined');
      }
    });
    byId('openEditorBtn').addEventListener('click', () => this.openEditorRequest('combined'));
  }

  private populateTransparentSelect(): void {
    const select = byId<HTMLSelectElement>('transparentColor');
    select.innerHTML = '';
    for (const color of PALETTE) {
      const option = document.createElement('option');
      option.value = String(color.id);
      option.textContent = `${color.id} · ${color.name}`;
      select.appendChild(option);
    }
  }

  private logicalUpperRows(): number {
    const physical = this.store.state.document.grids.upperRows;
    return Math.max(0, Math.ceil(physical / PHYSICAL_ROWS_PER_LOGICAL_ROW));
  }

  private rebuildFromSourceImage(): void {
    if (!this.sourceImage) {
      showToast('请先导入一张图片。');
      return;
    }
    const doc = this.store.state.document;
    const size = Math.max(1, doc.grids.size);
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;
    ctx.imageSmoothingEnabled = !doc.imageSource.nearestNeighbor;
    ctx.clearRect(0, 0, size, size);
    const rect = getImageDrawRect(this.sourceImage, size, doc.imageSource.fitMode);
    ctx.drawImage(this.sourceImage, rect.sx, rect.sy, rect.sw, rect.sh, rect.dx, rect.dy, rect.dw, rect.dh);
    const pixels = ctx.getImageData(0, 0, size, size).data;
    const options: QuantizeOptions = {
      colorLimit: doc.imageSource.colorLimit,
      transparentColorId: doc.imageSource.transparentColorId,
      alphaThreshold: doc.imageSource.alphaThreshold,
      cleanIsolatedPixels: doc.imageSource.cleanIsolatedPixels,
      fitMode: doc.imageSource.fitMode
    };
    const result = quantizePixels(pixels, size, options);
    this.store.setSandGridFromImage(result.grid, this.sourceFileName);
    showToast('图案网格生成完成。');
  }

  private applyGridSize(): void {
    const input = byId<HTMLInputElement>('gridSize');
    const value = clampInt(input.value, 20, 160, this.store.state.document.grids.size);
    input.value = String(value);
    if (value === this.store.state.document.grids.size) return;
    const confirmed = window.confirm(`将主图案网格调整为 ${value}×${value}？现有图案会按比例重采样，历史记录将清空。`);
    if (!confirmed) {
      input.value = String(this.store.state.document.grids.size);
      return;
    }
    this.store.resizeMainGrid(value);
  }

  private applyUpperRows(): void {
    const input = byId<HTMLInputElement>('upperGridRows');
    const oldLogical = this.logicalUpperRows();
    const newLogical = clampInt(input.value, 0, UPPER_LOGICAL_ROWS_MAX, oldLogical);
    if (newLogical === oldLogical && this.store.state.document.grids.upperRows % PHYSICAL_ROWS_PER_LOGICAL_ROW === 0) {
      return;
    }
    if (newLogical < oldLogical) {
      const removed = oldLogical - newLogical;
      const grainsPerNumber = this.store.state.document.grids.size * PHYSICAL_ROWS_PER_LOGICAL_ROW;
      const confirmed = window.confirm(`减少补充数字个数将删除最上方 ${removed} 个数字（每个 ${grainsPerNumber} 粒）的颜色数据，是否继续？`);
      if (!confirmed) {
        input.value = String(oldLogical);
        return;
      }
    }
    this.store.resizeUpperLogicalRows(newLogical);
  }

  render(): void {
    const store = this.store;
    const grids = store.state.document.grids;
    const imageSource = store.state.document.imageSource;
    const mainCounts = store.getColorCounts('main');
    const upperCounts = store.getColorCounts('upper');
    const totalCounts = mainCounts.map((count, id) => count + upperCounts[id]);
    const used = totalCounts.filter(count => count > 0).length;

    byId('gridSummary').textContent = `主图案 ${grids.size}×${grids.size}，共 ${grids.sandGrid.length.toLocaleString('zh-CN')} 格`;
    byId('upperGridSummary').textContent = `上方补充 ${grids.upperRows} 行 × ${grids.size} 列（${this.logicalUpperRows()} 个数字，每个 ${grids.size * PHYSICAL_ROWS_PER_LOGICAL_ROW} 粒），共 ${grids.upperGrid.length.toLocaleString('zh-CN')} 粒`;
    const mainTotal = grids.sandGrid.length;
    const upperTotal = grids.upperGrid.length;
    byId('usedColorSummary').textContent = `人物总数 ${(mainTotal + upperTotal).toLocaleString('zh-CN')} 粒（主图案 ${mainTotal.toLocaleString('zh-CN')} 粒 + 补充 ${upperTotal.toLocaleString('zh-CN')} 粒），合计使用 ${used} / 19 色`;
    byId<HTMLInputElement>('upperGridRows').value = String(this.logicalUpperRows());
    byId<HTMLInputElement>('upperGridCols').value = String(grids.size);
    byId<HTMLInputElement>('gridSize').value = String(grids.size);
    this.renderUpperRowEditor();

    const colorStats = byId('colorStats');
    colorStats.innerHTML = '';
    const header = document.createElement('div');
    header.className = 'stats-header';
    header.innerHTML = '<span></span><span>颜色</span><span>主图</span><span>上方</span><span>总计</span>';
    colorStats.appendChild(header);
    for (const color of PALETTE) {
      const row = document.createElement('div');
      row.className = 'stat-row';
      const dot = document.createElement('span');
      dot.className = 'stat-dot';
      dot.style.background = color.hex;
      const name = document.createElement('span');
      name.textContent = `${color.id} · ${color.name}`;
      const mainCount = document.createElement('b');
      mainCount.textContent = mainCounts[color.id].toLocaleString('zh-CN');
      const upperCount = document.createElement('b');
      upperCount.textContent = upperCounts[color.id].toLocaleString('zh-CN');
      const totalCount = document.createElement('b');
      totalCount.textContent = totalCounts[color.id].toLocaleString('zh-CN');
      row.append(dot, name, mainCount, upperCount, totalCount);
      colorStats.appendChild(row);
    }

    renderPaletteButtons(byId('mainPalette'), store.state.selectedMainColor, id => {
      store.state.selectedMainColor = id;
      store.markDirty('已选择主图案颜色。');
    }, totalCounts);
    renderPreview(byId<HTMLCanvasElement>('previewCanvas'), grids);

    byId<HTMLInputElement>('colorLimit').value = String(imageSource.colorLimit);
    byId<HTMLSelectElement>('fitMode').value = imageSource.fitMode;
    byId<HTMLInputElement>('alphaThreshold').value = String(imageSource.alphaThreshold);
    byId<HTMLInputElement>('seed').value = String(imageSource.seed);
    byId<HTMLSelectElement>('transparentColor').value = String(imageSource.transparentColorId);
    byId<HTMLInputElement>('nearestNeighbor').checked = imageSource.nearestNeighbor;
    byId<HTMLInputElement>('cleanIsolated').checked = imageSource.cleanIsolatedPixels;
  }

  private renderUpperRowEditor(): void {
    const container = byId('upperRowEditor');
    const grids = this.store.state.document.grids;
    const logicalCount = this.logicalUpperRows();
    container.innerHTML = '';
    if (grids.upperRows <= 0) {
      this.selectedUpperRow = -1;
      const empty = document.createElement('div');
      empty.className = 'upper-row-empty';
      empty.textContent = '补充数字个数为 0。请先设置个数，或点击“自动生成补充颜色（每行一色）”。';
      container.appendChild(empty);
      this.renderUpperRowPalette(null);
      return;
    }
    if (this.selectedUpperRow >= logicalCount) this.selectedUpperRow = logicalCount - 1;

    const grainsPerRow = grids.size * PHYSICAL_ROWS_PER_LOGICAL_ROW;
    const numbersPerSquare = Math.max(1, Math.round(grids.size / 10));
    for (let l = 0; l < logicalCount; l += 1) {
      const colorId = grids.upperGrid[l * PHYSICAL_ROWS_PER_LOGICAL_ROW * grids.size] ?? 0;
      const color = PALETTE[colorId] ?? PALETTE[0];
      const square = document.createElement('button');
      square.type = 'button';
      square.className = 'upper-row-square';
      square.draggable = true;
      square.style.background = color.hex;
      square.style.color = textColor(color.hex);
      square.dataset.row = String(l);
      if (l === this.selectedUpperRow) square.classList.add('selected');
      square.title = l === 0
        ? `数字 ${l + 1}（最靠近主图案，= ${numbersPerSquare} 个 JSON 数字，${grainsPerRow} 粒 = ${PHYSICAL_ROWS_PER_LOGICAL_ROW} 行）· 颜色 ${colorId} · 点击选中，拖拽调整顺序`
        : `数字 ${l + 1}（= ${numbersPerSquare} 个 JSON 数字，${grainsPerRow} 粒 = ${PHYSICAL_ROWS_PER_LOGICAL_ROW} 行）· 颜色 ${colorId} · 点击选中，拖拽调整顺序`;

      const index = document.createElement('span');
      index.className = 'upper-row-square-index';
      index.textContent = String(l + 1);
      const handle = document.createElement('span');
      handle.className = 'upper-row-square-handle';
      handle.textContent = '↕';
      square.append(index, handle);

      square.addEventListener('click', () => {
        this.selectedUpperRow = l;
        this.render();
      });
      square.addEventListener('dragstart', event => {
        event.dataTransfer?.setData('text/plain', String(l));
        if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
        square.classList.add('dragging');
      });
      square.addEventListener('dragend', () => square.classList.remove('dragging'));
      square.addEventListener('dragover', event => {
        event.preventDefault();
        if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
        square.classList.add('drag-over');
      });
      square.addEventListener('dragleave', () => square.classList.remove('drag-over'));
      square.addEventListener('drop', event => {
        event.preventDefault();
        square.classList.remove('drag-over');
        const from = Number(event.dataTransfer?.getData('text/plain'));
        if (Number.isInteger(from) && from >= 0 && from < logicalCount && from !== l) {
          this.store.moveUpperLogicalRow(from, l);
        }
      });
      container.appendChild(square);
    }
    this.renderUpperRowPalette(this.selectedUpperRow);
  }

  private renderUpperRowPalette(selectedRow: number | null): void {
    const label = byId('upperRowSelection');
    const paletteEl = byId('upperRowPalette');
    if (selectedRow === null || selectedRow < 0) {
      label.textContent = '未选择';
      paletteEl.innerHTML = '';
      return;
    }
    const grids = this.store.state.document.grids;
    const colorId = grids.upperGrid[selectedRow * PHYSICAL_ROWS_PER_LOGICAL_ROW * grids.size] ?? 0;
    label.textContent = `数字 ${selectedRow + 1}（${grids.size * PHYSICAL_ROWS_PER_LOGICAL_ROW} 粒 = ${PHYSICAL_ROWS_PER_LOGICAL_ROW} 行，当前颜色 ${colorId}）`;
    renderPaletteButtons(paletteEl, colorId, id => {
      this.store.setUpperLogicalRowColor(selectedRow, id);
    });
  }
}
