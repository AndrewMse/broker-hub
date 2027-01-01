import { useSyncExternalStore } from 'react';
import { dataSwitch } from './client';

/** For labels and alerts. Screens don't use it to pick their data: `api` does that. */
export const useDataMode = () => useSyncExternalStore(dataSwitch.subscribe, () => dataSwitch.mode, () => dataSwitch.mode);
