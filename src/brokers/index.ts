import { fetch } from 'expo/fetch';
import type { Book } from '@/book/types';
import { db } from '@/lib/db';
import { secrets } from '@/lib/secrets';
import { createConnectionsWith } from './connections';
import { createEtoro } from './etoro/client';
import type { Fetch } from './http';
import { createIbkr } from './ibkr/client';
import { createStates } from './state';
import type { Connections } from './types';

export const states = createStates(db);

const send: Fetch = (url, init) => fetch(url, init);
const now = () => new Date();
// One for the whole app, so the limit of one request a second holds across tests and updates
const ibkr = createIbkr({ fetch: send, sleep: (ms) => new Promise((done) => setTimeout(done, ms)), time: () => Date.now() });
const etoro = createEtoro({ fetch: send, now });

/** The real connections. They save through the `book` passed in, so screens hear about it. */
export const createConnections = (book: Book): Connections =>
  createConnectionsWith({
    book,
    secrets,
    states,
    now,
    client: (credentials) => (credentials.broker === 'ibkr' ? ibkr(credentials) : etoro(credentials)),
  });
