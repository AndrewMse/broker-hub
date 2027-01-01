import { runner } from '@/lib/run';
import { checkAlerts } from './store';

// Started and left to finish: prices can take a while, and the runner's other tasks shouldn't wait
const start = () => {
  checkAlerts().catch(() => console.warn('The price alerts couldn’t be checked.'));
};

runner.register({ name: 'price alerts', open: start, return: start, minute: start });
