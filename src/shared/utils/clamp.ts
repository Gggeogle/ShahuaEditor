export function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const num = Number.parseInt(String(value), 10);
  return Number.isFinite(num) ? Math.min(max, Math.max(min, num)) : fallback;
}

export function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const num = Number(value);
  return Number.isFinite(num) ? Math.min(max, Math.max(min, num)) : fallback;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
