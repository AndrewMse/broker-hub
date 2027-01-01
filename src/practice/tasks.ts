/** Catching up on opening, coming back and every minute, and the practice part of copies. */
import { registerCopyPart } from '@/copies/mobile';
import { runner } from '@/lib/run';
import { practice } from '.';

registerCopyPart(practice.part);

// Started and left to finish: prices can take a while, and the runner's other tasks shouldn't wait
const start = () => {
  practice.catchUp().catch(() => console.warn('The practice account couldn’t be brought up to date.'));
};

runner.register({ name: 'practice', open: start, return: start, minute: start });
