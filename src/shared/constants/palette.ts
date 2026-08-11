/**
 * 固定 19 色板。颜色编号 0～18 是关卡数据的唯一可信色号，
 * 游戏与编辑器共享同一份色板定义。
 */
export interface PaletteColor {
  id: number;
  name: string;
  hex: string;
}

export const PALETTE: readonly PaletteColor[] = [
  { id: 0,  name: 'white',         hex: '#f4f6f8' },
  { id: 1,  name: 'green',         hex: '#35d984' },
  { id: 2,  name: 'cyan',          hex: '#3dd8e8' },
  { id: 3,  name: 'blue',          hex: '#2f8df0' },
  { id: 4,  name: 'brown',         hex: '#8b5544' },
  { id: 5,  name: 'purple',        hex: '#bb55e3' },
  { id: 6,  name: 'powder',        hex: '#a9d9ee' },
  { id: 7,  name: 'yellow',        hex: '#ffec3d' },
  { id: 8,  name: 'red',           hex: '#ef5264' },
  { id: 9,  name: 'emerald_green', hex: '#8cf83b' },
  { id: 10, name: 'orange',        hex: '#ff8a27' },
  { id: 11, name: 'black',         hex: '#303336' },
  { id: 12, name: 'dark_green',    hex: '#24962a' },
  { id: 13, name: 'burgundy',      hex: '#b52668' },
  { id: 14, name: 'grayish_blue',  hex: '#7479bf' },
  { id: 15, name: 'light_purple',  hex: '#d9d5f3' },
  { id: 16, name: 'pink',          hex: '#f3bdd9' },
  { id: 17, name: 'teal',          hex: '#d6f3ef' },
  { id: 18, name: 'powdercolor',   hex: '#f4d6b0' }
] as const;

export function paletteColor(id: number): PaletteColor {
  return PALETTE[id] ?? PALETTE[0];
}

/** 依据背景亮度返回可读的文字颜色。 */
export function textColor(hex: string): string {
  const value = hex.replace('#', '');
  const r = Number.parseInt(value.slice(0, 2), 16);
  const g = Number.parseInt(value.slice(2, 4), 16);
  const b = Number.parseInt(value.slice(4, 6), 16);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.65 ? '#18202b' : '#ffffff';
}

export function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const value = hex.replace('#', '');
  return {
    r: Number.parseInt(value.slice(0, 2), 16),
    g: Number.parseInt(value.slice(2, 4), 16),
    b: Number.parseInt(value.slice(4, 6), 16)
  };
}
