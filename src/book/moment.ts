/**
 * A broker's date or time in the one shape the book keeps and a copy accepts: `YYYY-MM-DD`, or
 * `YYYY-MM-DDTHH:mm:ss` with at most three decimals and `Z`, `+hh:mm` or nothing. Null when it is
 * no date or time. Pure.
 */
export function isoMoment(text: string): string | null {
  const m = /^(\d{4}-\d{2}-\d{2})(?:[T ]((?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d)(\.\d+)?(Z|[+-](?:[01]\d|2[0-3]):?[0-5]\d)?)?$/i.exec(text.trim());
  if (!m) return null;
  const [, day, time, decimals = '', zone = ''] = m;
  const check = new Date(`${day}T00:00:00Z`);
  if (Number.isNaN(+check) || check.toISOString().slice(0, 10) !== day) return null;
  if (!time) return day;
  return `${day}T${time}${decimals.slice(0, 4)}${zone.toUpperCase().replace(/([+-]\d{2}):?(\d{2})/, '$1:$2')}`;
}
