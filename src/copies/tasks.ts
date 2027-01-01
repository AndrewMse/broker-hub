import { standInSwitch } from '@/book/current';
import { runner } from '@/lib/run';
import { calendarDay } from '@/book/answers/option-dates';
import { copiesFor } from './mobile';

function dailyCopy() {
  const now = new Date();
  const day = calendarDay(now, Intl.DateTimeFormat().resolvedOptions().timeZone);
  return copiesFor(false).auto(now, day, () => !standInSwitch.on());
}

runner.register({ name: 'daily copy', open: dailyCopy, return: dailyCopy });
