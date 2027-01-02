import { runner } from '@/lib/run';
import { recordToday } from './record';

// Started and left to finish: prices can take a while, and the runner's other tasks shouldn't wait
const start = () => {
  recordToday().catch(() => console.warn('The day’s total could not be saved.'));
};

runner.register({ name: 'day total', open: start, return: start, minute: start });
