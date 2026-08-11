import { hexToRgb, PALETTE } from '../../shared/constants/palette';
import { getCellColor, type EditorGrids } from '../../core/grid/grid-editor';

/** 渲染主图案预览（不再显示上方补充区域；补充区只通过“自动生成补充颜色”的方块配置）。 */
export function renderPreview(canvas: HTMLCanvasElement, grids: EditorGrids): void {
  const cols = grids.size;
  const rows = grids.size;
  const outputWidth = 480;
  const outputHeight = 480;
  canvas.width = outputWidth;
  canvas.height = outputHeight;
  const temp = document.createElement('canvas');
  temp.width = cols;
  temp.height = Math.max(1, rows);
  const tempCtx = temp.getContext('2d', { alpha: false });
  if (!tempCtx) return;
  const imageData = tempCtx.createImageData(cols, Math.max(1, rows));
  for (let y = 0; y < rows; y += 1) {
    for (let x = 0; x < cols; x += 1) {
      const colorId = getCellColor(grids, 'main', x, y);
      const rgb = hexToRgb(PALETTE[colorId]?.hex ?? PALETTE[0].hex);
      const p = (y * cols + x) * 4;
      imageData.data[p] = rgb.r;
      imageData.data[p + 1] = rgb.g;
      imageData.data[p + 2] = rgb.b;
      imageData.data[p + 3] = 255;
    }
  }
  tempCtx.putImageData(imageData, 0, 0);
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) return;
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, outputWidth, outputHeight);
  ctx.drawImage(temp, 0, 0, outputWidth, outputHeight);
}
