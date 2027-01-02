import type { BrokerId } from '../api/types.ts';
import type { BookAccount, BookDividend, BookTrade } from '../book/types.ts';

export type ConnectProblem = 'offline' | 'badKey' | 'expiredKey' | 'notAllowed' | 'busy' | 'notReady' | 'incomplete';

export type Connected = 'etoro' | 'ibkr';

export interface Connection {
  broker: BrokerId;
  test(): Promise<{ ok: true } | { ok: false; problem: ConnectProblem }>;
  fetch(since: string | null): Promise<
    | {
        ok: true;
        account: BookAccount;
        trades: BookTrade[];
        dividends: BookDividend[];
        /** The history was too long to read to the end: holdings and cash are whole, trades aren't */
        tradesIncomplete?: boolean;
      }
    | { ok: false; problem: ConnectProblem }
  >;
}

/** What the owner types on a setup screen. Never log, show again or store outside the Keychain. */
export type Credentials =
  | { broker: 'ibkr'; queryNumber: string; token: string }
  | { broker: 'etoro'; userKey: string; publicKey: string | null };

export type Outcome = { ok: true; tradesIncomplete?: boolean } | { ok: false; problem: ConnectProblem };

/** What the setup and Brokers screens call. */
export interface Connections {
  /** A connection with these keys. Saves nothing: use it for "Test the connection". */
  open(credentials: Credentials): Connection;
  /** Fetches once and, only if the answer is complete, saves the keys and the holdings. */
  connect(credentials: Credentials): Promise<Outcome>;
  /** "Update": fetches with the saved keys. A failure keeps the last good data. */
  refresh(broker: Connected): Promise<Outcome>;
  /** `problem` is why the last refresh failed, or null. */
  status(broker: Connected): Promise<{ connected: boolean; problem: ConnectProblem | null; tradesIncomplete?: boolean }>;
  /** Deletes the saved keys, and the holdings too if asked. */
  disconnect(broker: Connected, removeHoldings: boolean): Promise<void>;
}
