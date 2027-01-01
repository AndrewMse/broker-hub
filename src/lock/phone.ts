import Constants, { ExecutionEnvironment } from 'expo-constants';
import { authenticateAsync, getEnrolledLevelAsync, supportedAuthenticationTypesAsync } from 'expo-local-authentication';
import { Platform } from 'react-native';
import { endCheck, startCheck } from './store';
import { checkResult, methodName, type CheckResult, type Method } from './words';

/** What the phone offers. Null if it couldn't be asked. */
export async function askPhone(): Promise<{ hasPasscode: boolean; method: Method } | null> {
  try {
    const [level, types] = await Promise.all([getEnrolledLevelAsync(), supportedAuthenticationTypesAsync()]);
    const expoGo = Constants.executionEnvironment === ExecutionEnvironment.StoreClient;
    return { hasPasscode: level > 0, method: methodName({ platform: Platform.OS, expoGo, level, types }) };
  } catch {
    return null;
  }
}

let pending: Promise<CheckResult> | undefined;

/** The phone's own check, falling back to its passcode. Only 'ok' may open anything. */
export function verify(promptMessage: string): Promise<CheckResult> {
  pending ??= run(promptMessage).finally(() => {
    pending = undefined;
  });
  return pending;
}

async function run(promptMessage: string): Promise<CheckResult> {
  startCheck();
  try {
    if ((await getEnrolledLevelAsync()) === 0) return 'no-passcode';
    return checkResult(await authenticateAsync({ promptMessage, cancelLabel: 'Cancel' }));
  } catch {
    return 'unavailable';
  } finally {
    endCheck();
  }
}
