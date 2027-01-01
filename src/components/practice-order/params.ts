/** What the routes were opened with, checked. Anything not valid is left for the owner to choose. */
import { isDay, isSymbol } from '../../practice/instruments.ts';
import type { Right, Side } from '../../practice/types.ts';

export interface OrderParams {
  symbol?: string;
  side?: string;
  kind?: string;
  right?: string;
  strike?: string;
  expiry?: string;
  close?: string;
  id?: string;
}

export function readParams(raw: Record<string, string | string[] | undefined>) {
  const one = (key: keyof OrderParams) => {
    const value = raw[key];
    return (Array.isArray(value) ? value[0] : value) ?? '';
  };
  const symbol = one('symbol').trim().toUpperCase();
  const side = one('side');
  const right = one('right');
  const strike = Number(one('strike'));
  const expiry = one('expiry');
  return {
    symbol: isSymbol(symbol) ? symbol : '',
    side: (side === 'buy' || side === 'sell' ? side : null) as Side | null,
    option: one('kind') === 'option' || !!right,
    right: (right === 'put' || right === 'call' ? right : null) as Right | null,
    strike: Number.isFinite(strike) && strike > 0 ? strike : null,
    expiry: isDay(expiry) ? expiry : '',
    close: one('close') === '1',
    id: one('id'),
  };
}
