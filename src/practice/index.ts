/** The practice account on the phone. Screens import from here. */
import { db } from '@/lib/db';
import { prices } from '@/prices';
import { createPractice } from './engine';

export const practice = createPractice({ db, prices, now: () => new Date() });

/** For `OrderInput.id` and `RollInput.id`: make it when the order is confirmed, and keep it for any retry. */
export const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

export { defaultLimits, startingCashRange } from './state';
export { instrumentName, keyOf, multiplierOf } from './instruments';
export { perReason } from './replay';
export type { ReasonResult, Reopened, Trade } from './replay';
export type { Preview, Warning } from './rules';
export type { Done, Outcome, Practice, RollInput, RollResult } from './engine';
export type { ByHand, PositionView, PracticeView, RollView, SoldView } from './view';
export type * from './types';
export { estimateOption, expiryMoment } from '../logic/options';
