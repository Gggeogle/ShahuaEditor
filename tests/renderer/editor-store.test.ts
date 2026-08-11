import { describe, expect, it } from 'vitest';
import { EditorStore } from '../../src/renderer/store/editor-store';

describe('EditorStore 补充区域行编辑', () => {
  it('setUpperRowColor 修改一整行颜色', () => {
    const store = new EditorStore();
    const grids = store.state.document.grids;
    grids.size = 3;
    grids.upperRows = 3;
    grids.sandGrid = new Uint8Array(9).fill(0);
    grids.upperGrid = new Uint8Array(9).fill(0);
    store.setUpperRowColor(1, 5);
    expect(Array.from(grids.upperGrid.slice(3, 6))).toEqual([5, 5, 5]);
    expect(Array.from(grids.upperGrid.slice(0, 3))).toEqual([0, 0, 0]);
  });

  it('moveUpperRow 拖拽排序：把第 4 行移动到第 2 行位置', () => {
    const store = new EditorStore();
    const grids = store.state.document.grids;
    grids.size = 2;
    grids.upperRows = 4;
    grids.sandGrid = new Uint8Array(4).fill(0);
    grids.upperGrid = new Uint8Array([1, 1, 2, 2, 3, 3, 4, 4]);
    store.moveUpperRow(3, 1);
    expect(Array.from(grids.upperGrid)).toEqual([1, 1, 4, 4, 2, 2, 3, 3]);
  });

  it('setAbsorptionRows 钳制在 1～20', () => {
    const store = new EditorStore();
    store.setAbsorptionRows(99);
    expect(store.state.document.gameplay.absorptionRows).toBe(20);
    store.setAbsorptionRows(0);
    expect(store.state.document.gameplay.absorptionRows).toBe(1);
    store.setAbsorptionRows(7);
    expect(store.state.document.gameplay.absorptionRows).toBe(7);
  });

  it('setUpperLogicalRowColor：1 个逻辑行 = 5 条物理行，整行换色', () => {
    const store = new EditorStore();
    const grids = store.state.document.grids;
    grids.size = 3;
    grids.upperRows = 5;
    grids.sandGrid = new Uint8Array(9).fill(0);
    grids.upperGrid = new Uint8Array(15).fill(0);
    store.setUpperLogicalRowColor(0, 5);
    expect(Array.from(grids.upperGrid)).toEqual(new Array(15).fill(5));
  });

  it('moveUpperLogicalRow：按 5 条物理行为一块移动（拖拽排序）', () => {
    const store = new EditorStore();
    const grids = store.state.document.grids;
    grids.size = 2;
    grids.upperRows = 10;
    grids.sandGrid = new Uint8Array(4).fill(0);
    grids.upperGrid = new Uint8Array([
      1, 1, 1, 1, 1, 1, 1, 1, 1, 1,
      2, 2, 2, 2, 2, 2, 2, 2, 2, 2
    ]);
    store.moveUpperLogicalRow(1, 0);
    expect(Array.from(grids.upperGrid.slice(0, 10))).toEqual(new Array(10).fill(2));
    expect(Array.from(grids.upperGrid.slice(10))).toEqual(new Array(10).fill(1));
  });

  it('resizeUpperLogicalRows：按逻辑行（×5 物理行）调整行数', () => {
    const store = new EditorStore();
    const grids = store.state.document.grids;
    grids.size = 2;
    grids.upperRows = 5;
    grids.sandGrid = new Uint8Array(4).fill(0);
    grids.upperGrid = new Uint8Array(10).fill(7);
    store.resizeUpperLogicalRows(3);
    expect(grids.upperRows).toBe(15);
    expect(grids.upperGrid).toHaveLength(30);
    // 原 5 行保留在最下方（物理行 10 起），上方新增行补 0
    expect(grids.upperGrid[0]).toBe(0);
    expect(grids.upperGrid[10 * 2]).toBe(7);
    expect(grids.upperGrid[19]).toBe(0);
    expect(grids.upperGrid[29]).toBe(7);
  });
});
