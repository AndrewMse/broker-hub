import { File, Paths } from 'expo-file-system';
import { isAvailableAsync, shareAsync } from 'expo-sharing';
import { localDay } from '@/book/sql-book';
import { practice } from '@/practice';

/** Every practice buy and sell as a spreadsheet file, through the share sheet. */
export async function shareHistory(now: Date) {
  if (!(await isAvailableAsync())) throw new Error('Sharing is unavailable on this device.');
  const text = await practice.historyCsv();
  const file = new File(Paths.cache, `broker-hub-practice-${localDay(now)}.csv`);
  if (file.exists) file.delete();
  file.create();
  file.write(text);
  await shareAsync(file.uri, { mimeType: 'text/csv', UTI: 'public.comma-separated-values-text' });
}
