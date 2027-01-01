/**
 * Safe decimal and thousands-separator reading for typed-in numbers.
 * "1.234,56" and "1,234.56" mean the same; an ambiguous value such as "1.234" or "1,234"
 * asks the owner which they meant instead of guessing.
 */

export type ParsedNumber =
  | { status: 'ok'; value: number }
  | { status: 'ambiguous'; choices: [number, number] }
  | { status: 'empty' }
  | { status: 'invalid' };

export interface ConfirmedNumber {
  forText: string;
  value: number;
}

const groupedBy = (text: string, sep: string) => {
  const escaped = sep === '.' ? '\\.' : sep;
  return new RegExp(`^\\d{1,3}(${escaped}\\d{3})+$`).test(text);
};

export function readNumber(raw: string, confirmed?: ConfirmedNumber | null): ParsedNumber {
  const trimmed = raw.trim();
  if (!trimmed) return { status: 'empty' };
  if (confirmed && confirmed.forText === trimmed && Number.isFinite(confirmed.value)) {
    return { status: 'ok', value: confirmed.value };
  }

  let sign = 1;
  let body = trimmed;
  if (body.startsWith('+') || body.startsWith('-') || body.startsWith('−')) {
    if (body.startsWith('-') || body.startsWith('−')) sign = -1;
    body = body.slice(1).trim();
  }
  if (!body || !/^[\d.,\s\u00A0\u202F]+$/.test(body)) return { status: 'invalid' };

  // Normalize non-breaking spaces to regular spaces
  const normalized = body.replace(/[\u00A0\u202F]/g, ' ');
  const hasSpace = normalized.includes(' ');
  const dots = (normalized.match(/\./g) ?? []).length;
  const commas = (normalized.match(/,/g) ?? []).length;

  const finish = (n: number): ParsedNumber => (Number.isFinite(n) ? { status: 'ok', value: sign === -1 && n !== 0 ? -n : n } : { status: 'invalid' });

  // Pure integer or space-grouped thousands ("1234" or "1 234 567")
  if (dots === 0 && commas === 0) {
    if (hasSpace && !groupedBy(normalized, ' ')) return { status: 'invalid' };
    return finish(Number(normalized.replace(/ /g, '')));
  }

  // Space thousands combined with one decimal separator ("1 234,56" or "1 234.56")
  if (hasSpace) {
    if (dots + commas !== 1) return { status: 'invalid' };
    const dec = dots === 1 ? '.' : ',';
    const [intPart, fracPart] = normalized.split(dec);
    if (!groupedBy(intPart, ' ') || !/^\d+$/.test(fracPart)) return { status: 'invalid' };
    return finish(Number(`${intPart.replace(/ /g, '')}.${fracPart}`));
  }

  // Both '.' and ',' present: the last one is the decimal mark, the earlier one groups thousands
  if (dots > 0 && commas > 0) {
    const lastDot = normalized.lastIndexOf('.');
    const lastComma = normalized.lastIndexOf(',');
    const dec = lastDot > lastComma ? '.' : ',';
    const thou = dec === '.' ? ',' : '.';
    if ((dec === '.' ? dots : commas) !== 1) return { status: 'invalid' };
    const [intPart, fracPart] = normalized.split(dec);
    if (!groupedBy(intPart, thou) || !/^\d+$/.test(fracPart)) return { status: 'invalid' };
    return finish(Number(`${intPart.split(thou).join('')}.${fracPart}`));
  }

  // Only one kind of mark appears
  const sep = dots > 0 ? '.' : ',';
  const count = dots > 0 ? dots : commas;
  if (count > 1) {
    // Two or more identical marks can only be thousands groups ("1.234.567" or "1,234,567")
    if (!groupedBy(normalized, sep)) return { status: 'invalid' };
    return finish(Number(normalized.split(sep).join('')));
  }

  const [intPart, fracPart] = normalized.split(sep);
  if (!/^\d+$/.test(intPart) || !/^\d+$/.test(fracPart)) return { status: 'invalid' };

  // "1.234" or "1,234": 1–3 non-zero-leading digits before, and 3 digits after -> could be decimal or thousands!
  if (fracPart.length === 3 && /^[1-9]\d{0,2}$/.test(intPart)) {
    const asDecimal = Number(`${intPart}.${fracPart}`) * sign;
    const asThousands = Number(`${intPart}${fracPart}`) * sign;
    return { status: 'ambiguous', choices: [asDecimal, asThousands] };
  }

  return finish(Number(`${intPart}.${fracPart}`));
}

export type PositiveNumberCheck =
  | { ok: true; value: number }
  | {
      ok: false;
      reason: 'empty' | 'invalid' | 'nonPositive' | 'ambiguous';
      message: string;
      choices?: [number, number];
    };

export function readPositiveNumber(raw: string, label: string, confirmed?: ConfirmedNumber | null): PositiveNumberCheck {
  const parsed = readNumber(raw, confirmed);
  if (parsed.status === 'empty') {
    return { ok: false, reason: 'empty', message: `Enter ${label.toLowerCase()}.` };
  }
  if (parsed.status === 'invalid') {
    return { ok: false, reason: 'invalid', message: `${label} isn’t a clear number.` };
  }
  if (parsed.status === 'ambiguous') {
    const [a, b] = parsed.choices;
    if (a <= 0 && b <= 0) {
      return { ok: false, reason: 'nonPositive', message: `${label} must be above zero.` };
    }
    return {
      ok: false,
      reason: 'ambiguous',
      choices: parsed.choices,
      message: `Choose which number you meant for ${label.toLowerCase()}.`,
    };
  }
  if (parsed.value <= 0) {
    return { ok: false, reason: 'nonPositive', message: `${label} must be above zero.` };
  }
  return { ok: true, value: parsed.value };
}
