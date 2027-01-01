import { Page } from '@/components/journal/Page';
import { useLoad } from '@/components/journal/use-load';
import { LoadError, Loading } from '@/components/States';
import { Text } from '@/components/Text';
import { practice } from '@/practice';
import { History } from './History';
import { LimitList } from './Limits';
import { Pause } from './Pause';

export function SettingsScreen() {
  // Read without prices, so the pause works when they can't be reached
  const account = useLoad(practice.state, practice.subscribe);
  const view = useLoad(practice.view, practice.subscribe);
  const usage = view.failed ? null : view.data?.usage;

  const state = account.data;
  if (!state) return account.failed ? <LoadError what="the practice account" onRetry={account.retry} /> : <Loading />;
  return (
    <Page>
      <Text variant="secondary" tone="inkMuted">
        For practice money only.
      </Text>
      {account.failed && <Text accessibilityRole="alert">The account couldn’t be read again. This may be out of date.</Text>}
      <Pause paused={state.paused} />
      <LimitList limits={state.limits} usage={usage} />
      <History fills={state.fills.length} startingCash={state.startingCash} />
    </Page>
  );
}
