import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useState } from 'react';
import { RefreshControl, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useDataMode } from '@/api/mode';
import { Button } from '@/components/Button';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { useActions } from '@/components/practice/actions';
import { Holdings, Sold } from '@/components/practice/Holdings';
import { Frozen, Notices, Rolls, Stopped, Unfinished, Waiting } from '@/components/practice/Orders';
import { heldPositions, isEmpty, orderHref } from '@/components/practice/present';
import { History, Summary } from '@/components/practice/Summary';
import { Card, go, LinkRow, Title, Warn } from '@/components/practice/ui';
import { LoadError, Loading } from '@/components/States';
import { Text } from '@/components/Text';
import { practice } from '@/practice';
import { color, space } from '@/theme/tokens';

/** Reads only. The app's runner settles expiries and checks waiting orders, not this page. */
function usePracticeView() {
  const mode = useDataMode();
  const client = useQueryClient();
  const query = useQuery({
    queryKey: [mode, 'practiceView'],
    queryFn: () => practice.view(),
    // Orders are placed from other screens, while this one may not be there to hear of it
    refetchOnMount: 'always',
    refetchInterval: 60_000,
  });
  useEffect(() => practice.subscribe(() => void client.invalidateQueries({ predicate: (q) => q.queryKey[1] === 'practiceView' })), [client]);
  return query;
}

export default function PracticePage() {
  const insets = useSafeAreaInsets();
  const query = usePracticeView();
  const actions = useActions();
  const [pulled, setPulled] = useState(false);
  const { refetch } = query;
  const refresh = useCallback(async () => {
    setPulled(true);
    await refetch();
    setPulled(false);
  }, [refetch]);
  const view = query.data;
  const unknownPrices = !!view && (view.positions.some((p) => p.price === null && !p.waitingForClose && !p.stopped) || view.waiting.some((o) => o.price === null));

  return (
    <>
      <ScrollView
        refreshControl={<RefreshControl refreshing={pulled} onRefresh={refresh} tintColor={color.accent} />}
        contentContainerStyle={{ padding: space.gutter, paddingBottom: insets.bottom + space.xxl, gap: space.l }}
      >
        {query.isPending && <Loading />}
        {!view && query.isError && <LoadError what="your practice account" error={query.error} onRetry={() => void refetch()} />}
        {view && (
          <>
            {query.isError && <Warn title="These figures may be old">The latest ones couldn’t be read. Pull down to try again.</Warn>}
            {view.paused && (
              <Warn title="Practice trading is paused">Only orders that close something you hold are accepted.</Warn>
            )}
            {unknownPrices && (
              <Warn title="Some prices are unknown">Check your internet connection, then pull down to try again.</Warn>
            )}
            <Summary view={view} />
            <Frozen view={view} actions={actions} />
            <Stopped view={view} actions={actions} />
            <Rolls view={view} />
            <Unfinished view={view} actions={actions} />
            <Notices view={view} actions={actions} />
            {isEmpty(view) ? (
              <Card>
                <Title>No practice trades yet</Title>
                <Text variant="secondary">Look up a stock and buy it with practice money to see how it goes, without any risk to your own.</Text>
                <Button label="Look up a stock" onPress={() => go(orderHref(null))} />
              </Card>
            ) : (
              <>
                <Holdings positions={heldPositions(view)} actions={actions} />
                <Sold sold={view.sold} actions={actions} />
                <Waiting view={view} actions={actions} />
                <History history={view.history} />
              </>
            )}
            <View style={{ gap: space.s }}>
              {!isEmpty(view) && <Button label="Look up a stock" kind="secondary" onPress={() => go(orderHref(null))} />}
              <LinkRow label="Journal" note="Your notes and reasons for each trade." onPress={() => go('/practice/journal')} />
              <LinkRow label="Safety and history" note="Limits, pause, history download and starting again." onPress={() => go('/practice/settings')} />
            </View>
          </>
        )}
        <Text variant="small" weight="regular" tone="inkMuted">
          Practice trading: prices are delayed and option prices are estimates. Practice shares get no dividends. Each order costs $1. Only US
          shares, funds and their options, in dollars.
        </Text>
      </ScrollView>
      <ConfirmDialog
        visible={!!actions.dialog}
        title={actions.dialog?.title ?? ''}
        message={actions.dialog?.message ?? ''}
        choices={actions.dialog?.choices ?? []}
        cancelLabel={actions.dialog?.cancelLabel}
        onCancel={actions.close}
        busy={actions.busy}
      />
    </>
  );
}
