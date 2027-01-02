import { Platform } from 'react-native';
import { createKeys } from './keystore';

/**
 * Broker keys, in the iPhone's Keychain only: readable while this phone is unlocked, and never moved
 * to another phone or into a backup. Names may use letters, numbers, ".", "-" and "_".
 * Never log what `get` returns.
 */
type SecureStore = typeof import('expo-secure-store');

function store(): SecureStore {
  if (Platform.OS === 'web') throw new Error('Keys can only be kept on the phone.');
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- loaded lazily so the web bundle never evaluates it
  return require('expo-secure-store') as SecureStore;
}

export const secrets = createKeys(store, () => ({ keychainAccessible: store().WHEN_UNLOCKED_THIS_DEVICE_ONLY }));
