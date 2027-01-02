import { dataSwitch } from '@/api/client';
import { registerCopyPart } from '@/copies/mobile';
import { ensurePermission, notificationsAllowed, notifyNow } from '@/lib/alerts';
import { db } from '@/lib/db';
import { price } from '@/lib/format';
import { createQueue } from '@/lib/queue';
import { storage } from '@/lib/storage';
import { prices } from '@/prices';
import { askYahoo } from '@/prices/pace';
import type { PriceAlert } from './model';
import { createPriceAlerts } from './service';
import { splitHint } from './words';

const offKey = 'priceAlerts.off';
const enabled = () => storage.get(offKey) !== '1';

const service = createPriceAlerts({
  db,
  facts: (code) => askYahoo(() => prices.facts(code)),
  now: () => new Date(),
  enabled,
  notify: async (alert) => {
    if (alert.status.is !== 'reached') return;
    await notifyNow(
      `price:${alert.id}:${alert.status.priceAt}`,
      `${alert.code} ${alert.direction === 'above' ? 'rose to' : 'fell to'} ${price(alert.status.price, alert.currency)}`,
      `You asked about ${price(alert.price, alert.currency)}.${splitHint(alert)}`,
    );
  },
});

registerCopyPart(service.part);

export interface AlertsState {
  /** Null until they have been read once */
  alerts: PriceAlert[] | null;
  failed: boolean;
  enabled: boolean;
  /** False also before the owner has been asked */
  allowed: boolean;
  /** Stocks without a current price at the last look */
  without: string[];
}

let state: AlertsState = { alerts: null, failed: false, enabled: enabled(), allowed: false, without: [] };
const listeners = new Set<() => void>();
const set = (next: Partial<AlertsState>) => {
  state = { ...state, ...next };
  for (const listener of listeners) listener();
};

const inTurn = createQueue();
/** Reads what is saved again, and whether notifications are allowed. */
export const reload = () => inTurn(async () => {
  const allowed = await notificationsAllowed().catch(() => false);
  try {
    set({ alerts: await service.list(), failed: false, enabled: enabled(), allowed });
  } catch {
    set({ failed: true, enabled: enabled(), allowed });
  }
});

export const alertsState = {
  get: () => state,
  subscribe(listener: () => void) {
    listeners.add(listener);
    if (state.alerts === null) void reload();
    // A restored copy replaces the alerts along with the holdings
    const stop = dataSwitch.subscribe(() => void reload());
    return () => {
      listeners.delete(listener);
      stop();
    };
  },
};

export async function checkAlerts() {
  const without = await service.check();
  set({ without });
  await reload();
}

const checkSoon = () => void checkAlerts().catch(() => console.warn('The price alerts couldn’t be checked.'));

/** Asked for when an alert is made. iOS only shows the question the first time. */
async function askAndCheck() {
  await ensurePermission().catch(() => false);
  await reload();
  checkSoon();
}

export async function saveAlert(alert: PriceAlert) {
  const saved = await service.save(alert);
  await reload();
  if (saved) void askAndCheck();
  return saved;
}

export async function addAlerts(alerts: PriceAlert[]) {
  const added = await service.addMany(alerts);
  await reload();
  if (added) void askAndCheck();
  return added;
}

export async function turnOnAlert(id: string) {
  const result = await service.turnOn(id);
  await reload();
  if (result === 'on') checkSoon();
  return result;
}

export async function removeAlert(id: string) {
  await service.remove(id);
  await reload();
}

export function setAlertsEnabled(on: boolean) {
  storage.set(offKey, on ? '0' : '1');
  set({ enabled: on });
  if (on) checkSoon();
}

export const newAlertId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
