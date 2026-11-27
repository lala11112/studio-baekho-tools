/**
 * Single source of the app's hardcoded Tripo API list prices (2026-10-12 public pricing, docs/TRIPO-CAPABILITIES.md).
 * These are ESTIMATES (AGENTS.md: never present hardcoded prices as exact). The approval card still uses the
 * quote made at preparation time; this module only lets the options panel show "예상" before preparing.
 * engine/graphics.ts apiQuote should import tripoUnitCredits instead of repeating these numbers.
 */
export const TRIPO_PRICE_BASIS = '2026-10-12 공식 API 공개 요금 기준';
export const TRIPO_PRICE_URL = 'https://developers.tripo3d.ai/en/pricing';
const TRIPO_TASKS = new Set(['M01', 'M02', 'M03', 'M10', 'T01', 'T03']);
type Settings = Record<string, string | number | boolean | undefined>;

/** Credits for ONE request of this Tripo task, or undefined when the task is not a Tripo API task or the settings are unsupported. */
export function tripoUnitCredits(taskId: string, settings: Settings): number | undefined {
  if (['M01', 'M02', 'M03'].includes(taskId)) {
    const model = String(settings.model ?? 'P2-20260801');
    if (model === 'P2-20260801') return 100;
    if (model === 'P1-20260311') return taskId === 'M03' ? 30 : 40;
    return (taskId === 'M03' ? 10 : 20) + (settings.quad === false ? 0 : 5);
  }
  if (taskId === 'T01') return 20;
  if (taskId === 'M10') return 30;
  if (taskId === 'T03') {
    const resolution = Number(settings.textureSize ?? 4096); // same fallback as engine/graphics.ts apiQuote
    return resolution === 8192 ? 30 : resolution === 4096 ? 20 : resolution === 2048 ? 10 : undefined;
  }
  return undefined;
}

export type TripoCostEstimate = { unit: number; count: number; total: number; label: string };
/** Estimated total before preparing. Count follows the request: UV/retopology are always one request. */
export function estimateTripoCredits(taskId: string, settings: Settings): TripoCostEstimate | undefined {
  if (!TRIPO_TASKS.has(taskId)) return undefined;
  const unit = tripoUnitCredits(taskId, settings);
  if (unit === undefined) return undefined;
  const raw = Number(settings.count ?? 1), count = ['T01', 'M10'].includes(taskId) || !Number.isInteger(raw) || raw < 1 ? 1 : Math.min(raw, 4);
  const total = unit * count;
  return { unit, count, total, label: `예상 ${total.toLocaleString('en-US')} 크레딧${count > 1 ? ` (${unit} × ${count})` : ''}` };
}
