import type { createDatabase, Reader, Schema, Tx } from '../lib/database.ts';
import type { Result, StockFacts } from '../prices/types.ts';
import { alertLimit, crosses, decide, isAlerts, isOldFor, priceDate, sameLine } from './model.ts';
import type { PriceAlert } from './model.ts';

const schema: Schema = { name: 'priceAlerts', migrations: ['CREATE TABLE price_alerts (id TEXT PRIMARY KEY NOT NULL, data TEXT NOT NULL)'] };

interface Deps {
  db: ReturnType<typeof createDatabase>;
  facts(code: string): Promise<Result<StockFacts>>;
  now(): Date;
  /** The price-alert switch */
  enabled(): boolean;
  /** The notification of an alert that was just saved as reached */
  notify(alert: PriceAlert): Promise<void>;
}

export function createPriceAlerts({ db, facts, now, enabled, notify }: Deps) {
  db.register(schema);

  const readFrom = async (from: Reader) =>
    (await from.getAllAsync<{ data: string }>('SELECT data FROM price_alerts ORDER BY rowid', [])).map((row) => JSON.parse(row.data) as PriceAlert);
  const put = (tx: Tx, alert: PriceAlert) =>
    tx.runAsync('INSERT INTO price_alerts (id, data) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data', [alert.id, JSON.stringify(alert)]);
  const insert = async (tx: Tx, alerts: PriceAlert[]) => {
    if (!isAlerts(alerts)) throw new Error('This price alert can’t be saved.');
    for (const alert of alerts) await put(tx, alert);
  };

  /** Writes only if the alert is still as it was when the prices were asked for. */
  const replace = (seen: PriceAlert, next: PriceAlert, allowed = () => true) => db.write(async (tx) => {
    const current = (await readFrom(tx)).find((a) => a.id === seen.id);
    if (!current || !allowed() || JSON.stringify(current) !== JSON.stringify(seen)) return false;
    await put(tx, next);
    return true;
  });

  /** Saved first, told second: dying in between leaves the mark in the app, never two notifications. */
  async function settle(seen: PriceAlert, next: PriceAlert) {
    if ((await replace(seen, next, enabled)) && next.status.is === 'reached') await notify(next).catch(() => {});
  }

  return {
    list: () => db.read(readFrom),

    /** Adds, or replaces the one with this id. False when another alert already waits for this price. */
    save: (alert: PriceAlert) => db.write(async (tx) => {
      const all = await readFrom(tx);
      if (all.some((a) => a.id !== alert.id && a.status.is === 'on' && sameLine(a, alert))) return false;
      if (all.length >= alertLimit && !all.some((a) => a.id === alert.id)) throw new Error(`There is room for ${alertLimit} alerts. Remove one first.`);
      await insert(tx, [alert]);
      return true;
    }),

    /** Skips lines that are already there, in any state. Returns how many were added. */
    addMany: (alerts: PriceAlert[]) => db.write(async (tx) => {
      const all = await readFrom(tx);
      let added = 0;
      for (const alert of alerts) {
        const same = all.find((a) => sameLine(a, alert));
        if (same) {
          // A later option at the same strike keeps the alert running for longer
          if (same.until !== null && alert.until !== null && same.until < alert.until) await put(tx, Object.assign(same, { until: alert.until }));
          continue;
        }
        if (all.length >= alertLimit) break;
        await insert(tx, [alert]);
        all.push(alert);
        added++;
      }
      return added;
    }),

    /**
     * Turns a reached alert on again, against today's price. Refused when it would go off at once,
     * and stopped instead when the stock has split since the price was chosen.
     */
    async turnOn(id: string): Promise<'on' | 'stillThere' | 'noPrice' | 'stopped' | 'gone'> {
      const alert = (await db.read(readFrom)).find((a) => a.id === id);
      if (!alert) return 'gone';
      const found = await facts(alert.code);
      if (!found.ok || found.value.listing.currency !== alert.currency) return 'noPrice';
      const next = decide({ ...alert, status: { is: 'on' } }, found.value, now().getTime());
      if (next && next.status.is !== 'on' && next.status.is !== 'reached') {
        return (await replace(alert, next)) ? 'stopped' : 'gone';
      }
      if (crosses(alert.direction, alert.price, found.value.price)) return 'stillThere';
      return (await replace(alert, { ...alert, basis: priceDate(found.value), status: { is: 'on' } })) ? 'on' : 'gone';
    },

    remove: (id: string) => db.write(async (tx) => void (await tx.runAsync('DELETE FROM price_alerts WHERE id = ?', [id]))),

    /** Looks at every waiting alert. Returns the stocks without a current price, which were not compared. */
    async check(): Promise<string[]> {
      if (!enabled()) return [];
      const waiting = (await db.read(readFrom)).filter((a) => a.status.is === 'on');
      const without: string[] = [];
      for (const code of new Set(waiting.map((a) => a.code))) {
        const found = await facts(code);
        const time = now().getTime();
        if (!found.ok || isOldFor(found.value, time)) without.push(code);
        if (!found.ok) continue;
        for (const alert of waiting.filter((a) => a.code === code)) {
          const next = decide(alert, found.value, time);
          if (next) await settle(alert, next);
        }
      }
      return without;
    },

    /** For copies */
    part: {
      name: 'priceAlerts',
      label: 'price alerts',
      read: () => db.read(readFrom),
      check: isAlerts,
      empty: (): PriceAlert[] => [],
      async write(tx: Tx, value: unknown) {
        if (!isAlerts(value)) throw new Error('The price alerts in this copy are invalid.');
        await tx.runAsync('DELETE FROM price_alerts', []);
        await insert(tx, value);
      },
    },
  };
}
