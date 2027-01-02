import type { Mode } from '../api/switch.ts';

/**
 * What to do with scheduled notifications. Only real holdings may have them: in sample mode they are
 * all cancelled, and until the mode and the data are known nothing is touched.
 */
export function alertAction(mode: Mode, enabled: boolean, hasData: boolean): 'cancel' | 'schedule' | 'wait' {
  if (mode === 'sample') return 'cancel';
  if (!enabled) return 'cancel';
  return mode === 'real' && hasData ? 'schedule' : 'wait';
}
