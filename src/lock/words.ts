/** The words for the phone's own way of checking who it is. */
export type Method = 'Face ID' | 'Touch ID' | 'passcode';

export interface Phone {
  platform: string;
  /** The app runs inside Expo Go, which can't use Face ID. */
  expoGo: boolean;
  /** 0: no passcode. 1: passcode only. Higher: a face or finger is set up too. */
  level: number;
  /** 1: finger. 2: face. */
  types: number[];
}

export function methodName({ platform, expoGo, level, types }: Phone): Method {
  if (platform !== 'ios' || level < 2) return 'passcode';
  if (types.includes(2)) return expoGo ? 'passcode' : 'Face ID';
  return types.includes(1) ? 'Touch ID' : 'passcode';
}

export const switchLabel = (method: Method) => `Ask for ${method === 'passcode' ? 'your passcode' : method} when the app opens`;

export const unlockLabel = (method: Method) => `Unlock with ${method === 'passcode' ? 'passcode' : method}`;

export type CheckResult = 'ok' | 'no-passcode' | 'cancelled' | 'failed' | 'unavailable';

/** Reads the answer of the phone's check. Anything unexpected keeps the app locked. */
export function checkResult(answer: { success: boolean; error?: string }): CheckResult {
  if (answer.success) return 'ok';
  if (answer.error === 'passcode_not_set') return 'no-passcode';
  if (['user_cancel', 'system_cancel', 'app_cancel', 'user_fallback'].includes(answer.error ?? '')) return 'cancelled';
  return 'failed';
}
