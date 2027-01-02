import { useEffect } from 'react';
import { AppState } from 'react-native';
import { runner } from './run';
import './tasks';

/** Mounted once, in the root layout: on opening, on coming back, and every minute while open. */
export function useRunner() {
  useEffect(() => {
    runner.run('open');
    let away = false;
    const state = AppState.addEventListener('change', (next) => {
      if (next === 'background') away = true;
      if (next === 'active' && away) {
        away = false;
        runner.run('return');
      }
    });
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') runner.run('minute');
    }, 60_000);
    return () => {
      state.remove();
      clearInterval(timer);
    };
  }, []);
}
