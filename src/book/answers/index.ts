import type { Api } from '@/api/contract';
import type { Book } from '../types';
import { calendarAnswers } from './calendar';
import { exposureAnswers } from './exposure';
import { incomeAnswers } from './income';
import { optionsAnswers } from './options';
import { portfolioAnswers } from './portfolio';
import { taxAnswers } from './tax';

/** The real side of `api/client.ts`. A method no file provides shows as "not available yet". */
export const realAnswers = (book: Book): Partial<Api> => ({
  ...portfolioAnswers(book),
  ...exposureAnswers(book),
  ...optionsAnswers(book),
  ...incomeAnswers(book),
  ...calendarAnswers(book),
  ...taxAnswers(),
});
