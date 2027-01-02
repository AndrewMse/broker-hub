import { RefreshControl, ScrollView } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useDataMode } from '@/api/mode';
import { Button } from '@/components/Button';
import { Note } from '@/components/income/parts';
import { LoadError, Loading, NotAvailable } from '@/components/States';
import { color, space } from '@/theme/tokens';
import { ExpectedView } from './ExpectedView';
import { ReceivedView } from './ReceivedView';
import { useDividends } from './use-dividends';

export function DividendsPage() {
  const insets = useSafeAreaInsets();
  const mode = useDataMode();
  const dividends = useDividends();
  const d = dividends.data;

  return (
    <ScrollView
      contentContainerStyle={{ paddingHorizontal: space.gutter, paddingTop: space.s, paddingBottom: insets.bottom + 32, gap: space.xl }}
      refreshControl={<RefreshControl refreshing={dividends.isRefetching} onRefresh={() => dividends.refetch()} tintColor={color.accent} />}
    >
      {mode === 'sample' ? (
        <NotAvailable message="This page is for your own accounts. Add one under Brokers." />
      ) : dividends.isError ? (
        <LoadError what="your dividends" onRetry={() => dividends.refetch()} />
      ) : !d ? (
        <Loading />
      ) : !d.accounts ? (
        <NotAvailable message="No accounts yet. Add one under Brokers." />
      ) : (
        <>
          <Note>All amounts in {d.currency} are converted at today’s exchange rates.</Note>
          {d.unreached && (
            <>
              <Note warn>Some prices, payment histories or exchange rates couldn’t be looked up.</Note>
              <Button label="Try again" kind="secondary" onPress={() => dividends.refetch()} style={{ height: 'auto', minHeight: 54, paddingVertical: space.m }} />
            </>
          )}
          <ReceivedView received={d.received} currency={d.currency} />
          <ExpectedView expected={d.expected} currency={d.currency} />
        </>
      )}
    </ScrollView>
  );
}
