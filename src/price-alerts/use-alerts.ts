import { useSyncExternalStore } from 'react';
import { alertsState } from './store';

export const useAlerts = () => useSyncExternalStore(alertsState.subscribe, alertsState.get, alertsState.get);
