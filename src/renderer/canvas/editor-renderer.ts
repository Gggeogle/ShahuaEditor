import { PALETTE } from '../../shared/constants/palette';
import { EMPTY_CELL } from '../../shared/constants/gameplay';
import { getCellColor, getEditorDimensions, type EditorGrids, type EditorTarget } from '../../core/grid/grid-editor';
import type { GameplaySession } from '../../shared/models/simulation';

export function getSafeCellPx(requested: number, dimensions: { cols: number; rows: number }): number {
  const maxBySide = Math.max(1, Math.floor(8192 / Math.max(dimensions.cols, dimensions.rows, 1)));
  const maxByPixels = Math.max(1, Math.floor(Math.sqrt(30000000 / Math.max(1, dimensions.cols * dimensions.rows))));
  return Math.max(1, Math.min(requested, maxBySide, maxByPixels));
}

export function renderGridToCanvas(
  canvas: HTMLCanvasElement,
  grids: EditorGrids,
  target: EditorTarget,
  cellPx: number,
  showGridLines: boolean
): number {
  const dimensions = getEditorDimensions(target, grids);
  const px = getSafeCellPx(Math.max(1, Math.round(cellPx)), dimensions);
  canvas.width = Math.max(1, dimensions.cols * px);
  canvas.height = Math.max(1, dimensions.rows * px);
  canvas.style.width = `${Math.max(1, dimensions.cols * px)}px`;
  canvas.style.height = `${Math.max(1, dimensions.rows * px)}px`;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) return px;
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  if (dimensions.rows === 0) {
    ctx.fillStyle = '#0b111a';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    return px;
  }

  for (let y = 0; y < dimensions.rows; y += 1) {
    for (let x = 0; x < dimensions.cols; x += 1) {
      const colorId = getCellColor(grids, target, x, y);
      ctx.fillStyle = PALETTE[colorId]?.hex ?? PALETTE[0].hex;
      ctx.fillRect(x * px, y * px, px, px);
    }
  }

  if (target === 'combined' && grids.upperRows > 0) {
    const separatorY = grids.upperRows * px;
    ctx.fillStyle = '#ffb94a';
    ctx.fillRect(0, Math.max(0, separatorY - 2), dimensions.cols * px, 4);
  }

  if (showGridLines && px >= 6) {
    ctx.strokeStyle = 'rgba(255,255,255,.19)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 0; x <= dimensions.cols; x += 1) {
      const p = x * px + 0.5;
      ctx.moveTo(p, 0);
      ctx.lineTo(p, dimensions.rows * px);
    }
    for (let y = 0; y <= dimensions.rows; y += 1) {
      const p = y * px + 0.5;
      ctx.moveTo(0, p);
      ctx.lineTo(dimensions.cols * px, p);
    }
    ctx.stroke();
    if (target === 'combined' && grids.upperRows > 0) {
      const separatorY = grids.upperRows * px;
      ctx.fillStyle = '#ffb94a';
      ctx.fillRect(0, Math.max(0, separatorY - 2), dimensions.cols * px, 4);
    }
  }
  return px;
}

export function canvasPointToCell(
  canvas: HTMLCanvasElement,
  event: PointerEvent | MouseEvent,
  dimensions: { cols: number; rows: number }
): { x: number; y: number } | null {
  const rect = canvas.getBoundingClientRect();
  if (dimensions.rows <= 0 || rect.width <= 0 || rect.height <= 0) return null;
  const x = Math.floor((event.clientX - rect.left) / rect.width * dimensions.cols);
  const y = Math.floor((event.clientY - rect.top) / rect.height * dimensions.rows);
  if (x < 0 || y < 0 || x >= dimensions.cols || y >= dimensions.rows) return null;
  return { x, y };
}

/** 渲染精确模拟中的主图案画布。 */
export function renderSimulationPreview(
  canvas: HTMLCanvasElement,
  session: GameplaySession,
  percent: number
): void {
  const size = Math.max(1, session.gridSize);
  const output = Math.min(520, Math.max(240, size * 5));
  canvas.width = output;
  canvas.height = output;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) return;
  ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = '#080d14';
  ctx.fillRect(0, 0, output, output);
  const cell = output / size;

  for (let row = 0; row < size; row += 1) {
    for (let col = 0; col < size; col += 1) {
      const colorId = session.grid[row * size + col];
      if (colorId === EMPTY_CELL) continue;
      const color = PALETTE[colorId] ?? PALETTE[0];
      ctx.fillStyle = color.hex;
      ctx.fillRect(col * cell, row * cell, Math.ceil(cell), Math.ceil(cell));
    }
  }

  const lineY = output - cell * 2;
  ctx.strokeStyle = '#ffb94a';
  ctx.lineWidth = Math.max(1, output / 300);
  ctx.setLineDash([Math.max(3, output / 80), Math.max(2, output / 120)]);
  ctx.beginPath();
  ctx.moveTo(0, lineY);
  ctx.lineTo(output, lineY);
  ctx.stroke();
  ctx.setLineDash([]);

  const arrowY = Math.max(10, cell * 1.25);
  const centerX = output / 2;
  const arrowLength = Math.min(output * 0.16, 58);
  ctx.strokeStyle = 'rgba(255, 255, 255, .72)';
  ctx.fillStyle = 'rgba(255, 255, 255, .72)';
  ctx.lineWidth = Math.max(1, output / 360);
  const drawArrow = (fromX: number, toX: number) => {
    ctx.beginPath();
    ctx.moveTo(fromX, arrowY);
    ctx.lineTo(toX, arrowY);
    ctx.stroke();
    const dir = Math.sign(toX - fromX) || 1;
    ctx.beginPath();
    ctx.moveTo(toX, arrowY);
    ctx.lineTo(toX - dir * 7, arrowY - 4);
    ctx.lineTo(toX - dir * 7, arrowY + 4);
    ctx.closePath();
    ctx.fill();
  };
  drawArrow(centerX - 3, centerX - arrowLength);
  drawArrow(centerX + 3, centerX + arrowLength);

  const label = `进度 ${percent.toFixed(1)}%`;
  const fontSize = Math.max(11, Math.round(output / 32));
  ctx.font = `700 ${fontSize}px Inter, sans-serif`;
  ctx.textBaseline = 'top';
  const labelWidth = ctx.measureText(label).width;
  const padX = Math.max(6, output / 70);
  const padY = Math.max(4, output / 95);
  const boxX = Math.max(5, output - labelWidth - padX * 2 - 7);
  const boxY = 7;
  ctx.fillStyle = 'rgba(5, 10, 16, .76)';
  ctx.fillRect(boxX, boxY, labelWidth + padX * 2, fontSize + padY * 2);
  ctx.fillStyle = '#ffffff';
  ctx.fillText(label, boxX + padX, boxY + padY);
}
