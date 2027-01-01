import { useDataMode } from '@/api/mode';
import { go, LinkRow } from '@/components/practice/ui';

/** The way into the dividends page, for your own accounts only. Loads nothing. */
export function DividendsLink() {
  if (useDataMode() !== 'real') return null;
  return <LinkRow label="Dividends" note="What you have received, and what your shares may pay in the next 12 months." onPress={() => go('/dividends')} />;
}
