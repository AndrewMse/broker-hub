import { go, LinkRow } from './ui';

/** The way into practice trading from the Overview tab. Loads nothing. */
export function PracticeLink() {
  return <LinkRow label="Practice trading" note="Try buying and selling with practice money. Kept apart from your portfolio and tax." onPress={() => go('/practice')} />;
}
