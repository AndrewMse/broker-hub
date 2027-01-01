import { NotAvailableError } from '@/api/errors';
import type { Book } from '@/book/types';
import type { Connections } from './types';

/**
 * Job B: the real connections. Save through the `book` passed in, so screens hear about it.
 * Until then every call says it isn't available.
 */
export function createConnections(_book: Book): Connections {
  const notBuilt = () => {
    throw new NotAvailableError();
  };
  return {
    open: notBuilt,
    connect: async () => notBuilt(),
    refresh: async () => notBuilt(),
    status: async () => ({ connected: false, problem: null }),
    disconnect: async () => notBuilt(),
  };
}
