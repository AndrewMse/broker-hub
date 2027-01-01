import type { TaxInputs } from '../api/types.ts';
import type { createDatabase, Reader, Tx } from '../lib/database.ts';
import { checkInputs, emptyInputs } from './inputs.ts';

/** The typed-in tax figures, as one checked document in `hub.db`. */
export interface TaxStore {
  read(): Promise<TaxInputs>;
  /** Refused, and nothing saved, when the result doesn't pass the checks */
  change(edit: (inputs: TaxInputs) => TaxInputs): Promise<void>;
}

const schema = { name: 'tax', migrations: ['CREATE TABLE tax_inputs (id INTEGER PRIMARY KEY CHECK (id = 1), data TEXT NOT NULL)'] };

export class TaxInputError extends Error {}
const checked = (inputs: TaxInputs) => {
  if (!checkInputs(inputs)) throw new TaxInputError('Check the figures: one of them isn’t valid.');
  return inputs;
};

export function createTaxStore(db: ReturnType<typeof createDatabase>) {
  db.register(schema);
  const readFrom = async (from: Reader) => {
    const row = await from.getFirstAsync<{ data: string }>('SELECT data FROM tax_inputs WHERE id = 1', []);
    return row ? (JSON.parse(row.data) as TaxInputs) : emptyInputs();
  };
  /** Inside someone else's transaction: a restore writes this with the book */
  const write = async (tx: Tx, inputs: unknown) => {
    await tx.runAsync('INSERT OR REPLACE INTO tax_inputs (id, data) VALUES (1, ?)', [JSON.stringify(checked(inputs as TaxInputs))]);
  };
  return {
    read: () => db.read(readFrom),
    change: (edit: (inputs: TaxInputs) => TaxInputs) => db.write(async (tx) => write(tx, edit(await readFrom(tx)))),
    write,
    /** For copies */
    part: { name: 'tax', label: 'tax details', read: () => db.read(readFrom), check: checkInputs, empty: emptyInputs, write },
  };
}

/** For the development stand-ins, so invented figures never reach the real database. */
export function memoryTaxStore(): TaxStore {
  let inputs = emptyInputs();
  return {
    read: async () => inputs,
    async change(edit) {
      inputs = checked(edit(inputs));
    },
  };
}
