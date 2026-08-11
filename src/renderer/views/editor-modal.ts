import { COLOR_LIMIT } from '../../shared/constants/gameplay';
import { PALETTE } from '../../shared/constants/palette';
import { clampInt } from '../../shared/utils/clamp';
import { getCellRef, getEditorDimensions, type EditorTarget } from '../../core/grid/grid-editor';
import { canvasPointToCell, renderGridToCanvas } from '../canvas/editor-renderer';
import { renderPaletteButtons } from '../palette-ui';
import { bindAll, byId } from '../dom';
import type { EditorStore } from '../store/editor-store';

const ZOOM_LEVELS = [4, 6, 8, 12, 16, 24, 32];

export class EditorModal {
  private target: EditorTarget = 'combined';
  private tool: 'brush' | 'fill' | 'eyedropper' = 'brush';
  private colorId = 0;
  private cellPx = 8;
  private brushSize = 1;
  private drawing = false;
  private lastCell: { x: number; y: number } | null = null;

  constructor(private store: EditorStore) {
    this.bindEvents();
    this.store.subscribe(() => {
      if (this.isOpen()) this.render();
    });
  }

  isOpen(): boolean {
    return byId('editorModal').classList.contains('open');
  }

  openEditor(target: EditorTarget = 'combined'): void {
    const modal = byId('editorModal');
    modal.classList.add('open');
    modal.setAttribute('aria-hidden', 'false');
    document.body.style.overflow = 'hidden';
    this.drawing = false;
    this.setTarget(target);
    this.render();
    window.setTimeout(() => byId('canvasViewport').scrollTo({ left: 0, top: 0 }), 0);
  }

  closeEditor(): void {
    const modal = byId('editorModal');
    modal.classList.remove('open');
    modal.setAttribute('aria-hidden', 'true');
    document.body.style.overflow = '';
    this.render();
  }

  private bindEvents(): void {
    byId('closeEditorBtn').addEventListener('click', () => this.closeEditor());
    byId('finishEditorBtn').addEventListener('click', () => this.closeEditor());
    byId('editorModal').addEventListener('pointerdown', event => {
      if (event.target === byId('editorModal')) this.closeEditor();
    });

    bindAll('.editor-target-btn', button => {
      button.addEventListener('click', () => this.setTarget(button.dataset.target as EditorTarget));
    });
    bindAll('.tool-btn', button => {
      button.addEventListener('click', () => this.setTool(button.dataset.tool as 'brush' | 'fill' | 'eyedropper'));
    });

    byId('undoBtn').addEventListener('click', () => this.store.undo());
    byId('redoBtn').addEventListener('click', () => this.store.redo());
    byId('zoomOutBtn').addEventListener('click', () => this.changeZoom(-1));
    byId('zoomInBtn').addEventListener('click', () => this.changeZoom(1));
    byId('resetZoomBtn').addEventListener('click', () => { this.cellPx = 8; this.render(); });
    byId('brushSize').addEventListener('change', () => {
      this.brushSize = clampInt(byId<HTMLSelectElement>('brushSize').value, 1, 5, 1);
    });
    byId('editorColorId').addEventListener('change', () => {
      this.colorId = clampInt(byId<HTMLInputElement>('editorColorId').value, 0, COLOR_LIMIT - 1, this.colorId);
      byId<HTMLInputElement>('editorColorId').value = String(this.colorId);
      this.render();
    });

    const canvas = byId<HTMLCanvasElement>('editorCanvas');
    canvas.addEventListener('pointerdown', event => this.handlePointerDown(event));
    canvas.addEventListener('pointermove', event => this.handlePointerMove(event));
    canvas.addEventListener('pointerup', () => this.finishStroke());
    canvas.addEventListener('pointercancel', () => this.finishStroke());
    canvas.addEventListener('pointerleave', event => {
      this.updateHoverInfo(null);
      if (!(event.buttons & 1)) this.finishStroke();
    });

    document.addEventListener('keydown', event => {
      if (!this.isOpen()) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        this.closeEditor();
        return;
      }
      const tag = document.activeElement?.tagName;
      const editingInput = tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA';
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        if (event.shiftKey) this.store.redo(); else this.store.undo();
        return;
      }
      if (editingInput) return;
      if (event.key.toLowerCase() === 'b') this.setTool('brush');
      if (event.key.toLowerCase() === 'f') this.setTool('fill');
      if (event.key.toLowerCase() === 'i') this.setTool('eyedropper');
    });
  }

  private setTarget(target: EditorTarget): void {
    const allowed: EditorTarget[] = ['combined', 'main', 'upper'];
    let next: EditorTarget = allowed.includes(target) ? target : 'combined';
    if (next === 'upper' && this.store.state.document.grids.upperRows === 0) {
      next = 'combined';
    }
    this.target = next;
    document.querySelectorAll('.editor-target-btn').forEach(button => {
      const element = button as HTMLElement;
      element.classList.toggle('active', element.dataset.target === next);
      if (element.dataset.target === 'upper') {
        (element as HTMLButtonElement).disabled = this.store.state.document.grids.upperRows === 0;
      }
    });
    this.render();
    this.updateHoverInfo(null);
  }

  private setTool(tool: 'brush' | 'fill' | 'eyedropper'): void {
    this.tool = tool;
    document.querySelectorAll('.tool-btn').forEach(button => {
      (button as HTMLElement).classList.toggle('active', (button as HTMLElement).dataset.tool === tool);
    });
    byId<HTMLCanvasElement>('editorCanvas').style.cursor = tool === 'eyedropper' ? 'copy' : 'crosshair';
  }

  private changeZoom(direction: number): void {
    let index = ZOOM_LEVELS.indexOf(this.cellPx);
    if (index < 0) index = 2;
    index = Math.min(ZOOM_LEVELS.length - 1, Math.max(0, index + direction));
    this.cellPx = ZOOM_LEVELS[index] ?? 8;
    this.render();
  }

  private updateHoverInfo(cell: { x: number; y: number } | null): void {
    const hover = byId('hoverInfo');
    if (!cell) {
      hover.textContent = '移动鼠标到网格上查看坐标与颜色。';
      return;
    }
    const grids = this.store.state.document.grids;
    const ref = getCellRef(grids, this.target, cell.x, cell.y);
    if (!ref) return;
    const color = PALETTE[ref.grid[ref.index]] ?? PALETTE[0];
    let distanceText = '';
    if (ref.region === '上方补充颜色') {
      const distance = grids.upperRows - ref.localY;
      distanceText = `<br>距离主图案：第 ${distance} 行（数值越小越早补位）`;
    }
    hover.innerHTML = `<strong>${ref.region} · 列 ${cell.x}，行 ${ref.localY}</strong><br>SH 颜色：${ref.grid[ref.index]} · ${color.name}${distanceText}`;
  }

  private handlePointerDown(event: PointerEvent): void {
    if (event.button !== 0) return;
    const canvas = byId<HTMLCanvasElement>('editorCanvas');
    const dimensions = getEditorDimensions(this.target, this.store.state.document.grids);
    const cell = canvasPointToCell(canvas, event, dimensions);
    if (!cell) return;
    event.preventDefault();
    canvas.setPointerCapture(event.pointerId);
    this.updateHoverInfo(cell);

    if (this.tool === 'eyedropper') {
      const grids = this.store.state.document.grids;
      this.colorId = getCellRef(grids, this.target, cell.x, cell.y)?.grid[getCellRef(grids, this.target, cell.x, cell.y)!.index] ?? 0;
      byId<HTMLInputElement>('editorColorId').value = String(this.colorId);
      this.setTool('brush');
      this.render();
      return;
    }

    if (this.tool === 'fill') {
      this.store.floodFill(
        this.target,
        cell,
        this.colorId,
        byId<HTMLInputElement>('replaceAllSame').checked
      );
      this.render();
      return;
    }

    if (this.tool === 'brush') {
      this.store.pushUndoSnapshot();
      this.drawing = true;
      this.lastCell = cell;
      this.store.paint(this.target, cell, this.colorId, this.brushSize);
      this.render();
    }
  }

  private handlePointerMove(event: PointerEvent): void {
    const canvas = byId<HTMLCanvasElement>('editorCanvas');
    const dimensions = getEditorDimensions(this.target, this.store.state.document.grids);
    const cell = canvasPointToCell(canvas, event, dimensions);
    this.updateHoverInfo(cell);
    if (!this.drawing || this.tool !== 'brush' || !cell) return;
    if (this.lastCell && cell.x === this.lastCell.x && cell.y === this.lastCell.y) return;
    this.store.paintStroke(this.target, this.lastCell ?? cell, cell, this.colorId, this.brushSize);
    this.lastCell = cell;
    this.render();
  }

  private finishStroke(): void {
    if (!this.drawing) return;
    this.drawing = false;
    this.lastCell = null;
    this.render();
  }

  render(): void {
    const grids = this.store.state.document.grids;
    const canvas = byId<HTMLCanvasElement>('editorCanvas');
    const actualPx = renderGridToCanvas(canvas, grids, this.target, this.cellPx, true);
    const dimensions = getEditorDimensions(this.target, grids);
    const targetName = this.target === 'upper' ? '上方补充颜色' : this.target === 'main' ? '主图案画' : '合并网格';
    byId('zoomInfo').textContent = `当前：${targetName}；1 格 = ${actualPx} px；画布 ${dimensions.cols}×${dimensions.rows} 格`;
    byId('editorFooterText').textContent = `主图案 ${grids.size}×${grids.size}，上方补充 ${grids.upperRows}×${grids.size}；撤销 ${this.store.undoCount} 步，重做 ${this.store.redoCount} 步。`;
    byId<HTMLInputElement>('editorColorId').value = String(this.colorId);
    byId<HTMLSelectElement>('brushSize').value = String(this.brushSize);
    byId<HTMLButtonElement>('undoBtn').disabled = this.store.undoCount === 0;
    byId<HTMLButtonElement>('redoBtn').disabled = this.store.redoCount === 0;
    document.querySelectorAll('.editor-target-btn').forEach(button => {
      const element = button as HTMLElement;
      element.classList.toggle('active', element.dataset.target === this.target);
      if (element.dataset.target === 'upper') {
        (element as HTMLButtonElement).disabled = grids.upperRows === 0;
      }
    });
    document.querySelectorAll('.tool-btn').forEach(button => {
      (button as HTMLElement).classList.toggle('active', (button as HTMLElement).dataset.tool === this.tool);
    });
    renderPaletteButtons(byId('editorPalette'), this.colorId, id => {
      this.colorId = id;
      byId<HTMLInputElement>('editorColorId').value = String(id);
      this.render();
    });
  }
}
