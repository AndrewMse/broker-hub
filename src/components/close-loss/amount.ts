import type { LosingPosition } from '../../tax/close-loss.ts';

export function readAmount(text: string, held: number): { amount: number } | { error: string } {
  const value = text.trim();
  if (text === '') return { amount: 0 };
  if (!/^(?:\d+(?:[.,]\d+)?|[.,]\d+)$/.test(value)) return { error: 'Enter an amount using a comma or a point for decimals.' };
  const amount = Number(value.replace(',', '.'));
  if (amount > held) return { error: 'Enter an amount no larger than what you hold.' };
  // Part of a holding is closed in whole units; the last fraction only goes with all of it
  if (held >= 1 && amount !== held && !Number.isInteger(amount)) return { error: Number.isInteger(held) ? 'Enter a whole number.' : `Enter a whole number, or ${held} to close it all.` };
  return { amount };
}

export function pickAmounts(positions: LosingPosition[], entries: Record<string, string>) {
  const picks: Record<string, number> = {};
  const errors: Record<string, string> = {};
  for (const position of positions) {
    const result = readAmount(entries[position.key] ?? '', Math.abs(position.qty));
    if ('error' in result) errors[position.key] = result.error;
    else if (result.amount > 0) picks[position.key] = result.amount;
  }
  return { picks, errors };
}

export function suggestedEntries(positions: LosingPosition[], suggestion: Record<string, number>) {
  const entries: Record<string, string> = {};
  for (const position of positions) {
    const held = Math.abs(position.qty);
    const amount = Math.min(held, suggestion[position.key] ?? 0);
    const allowed = held >= 1 && amount < held ? Math.floor(amount) : amount;
    if (allowed > 0) entries[position.key] = String(allowed);
  }
  return entries;
}
