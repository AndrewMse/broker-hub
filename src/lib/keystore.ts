/**
 * The rules for saved keys, without the phone: a failure never carries the value, or the system's
 * own message, which might. `secrets.ts` plugs in expo-secure-store.
 */
export interface KeyStore<Options> {
  getItemAsync(name: string, options: Options): Promise<string | null>;
  setItemAsync(name: string, value: string, options: Options): Promise<void>;
  deleteItemAsync(name: string, options: Options): Promise<void>;
}

export function createKeys<Options>(store: () => KeyStore<Options>, options: () => Options) {
  async function guard<T>(message: string, task: () => Promise<T>): Promise<T> {
    try {
      return await task();
    } catch {
      throw new Error(message);
    }
  }
  return {
    get: (name: string) => guard('A saved key could not be read.', () => store().getItemAsync(name, options())),
    set: (name: string, value: string) => guard('The key could not be saved.', () => store().setItemAsync(name, value, options())),
    remove: (name: string) => guard('The saved key could not be deleted.', () => store().deleteItemAsync(name, options())),
  };
}
