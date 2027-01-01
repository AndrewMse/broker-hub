import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, RefreshControl, ScrollView, SectionList, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { NewsNotice } from '@/components/news/NewsNotice';
import { StoryRow } from '@/components/news/StoryRow';
import { AlertList } from '@/components/price-alerts/AlertList';
import { ScreenHeader } from '@/components/ScreenHeader';
import { Loading } from '@/components/States';
import { StockButton } from '@/components/stock/StockControls';
import { SwitchTabs } from '@/components/SwitchTabs';
import { Text } from '@/components/Text';
import { standInSwitch } from '@/book/current';
import { mergeStories, type NewsStock } from '@/news/model';
import { useNewsStocks, useNow, useStories } from '@/news/queries';
import { useAlerts } from '@/price-alerts/use-alerts';
import { color, radius, space } from '@/theme/tokens';

const views = ['news', 'alerts'] as const;
/** More stocks than this aren't asked about all at once. Choosing one asks about it. */
const askedAtOnce = 40;

const why = (stock: NewsStock) => (stock.held ? `${stock.code}: ${stock.held}` : `${stock.code} · On your watchlist`);

function Chip({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button" accessibilityState={{ selected: active }} onPress={onPress}
      accessibilityLabel={label === 'For you' ? label : `Only ${label}`}
      style={{
        minHeight: 44, minWidth: 44, paddingHorizontal: space.m, justifyContent: 'center', alignItems: 'center',
        borderRadius: radius.round, borderWidth: 1, borderColor: active ? color.accent : color.line,
        backgroundColor: active ? color.accentSoft : color.surface,
      }}
    >
      <Text variant="secondary" weight={active ? 'semibold' : 'regular'}>{label}</Text>
    </Pressable>
  );
}

export default function News() {
  const insets = useSafeAreaInsets();
  const [view, setView] = useState<(typeof views)[number]>('news');
  const [chosen, setChosen] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const now = useNow();
  const reached = (useAlerts().alerts ?? []).filter((a) => a.status.is === 'reached').length;
  const { stocks, pending, watch, accounts, holdingsFailed } = useNewsStocks();
  const only = stocks.find((s) => s.code === chosen) ?? null;
  const first = stocks.slice(0, askedAtOnce);
  const asked = only && !first.includes(only) ? [...first, only] : first;
  const news = useStories(asked.map((s) => s.code));

  async function refresh() {
    setRefreshing(true);
    try {
      await Promise.all([watch.refetch(), accounts.refetch(), news.refetch()]);
    } finally {
      setRefreshing(false);
    }
  }

  const merged = mergeStories(asked, news.byCode);
  const filtered = (list: typeof merged.held) => (only ? list.filter((s) => s.codes.includes(only.code)) : list);
  const sections = [
    { title: 'Stocks you hold', data: filtered(merged.held) },
    { title: 'Your watchlist', data: filtered(merged.watched) },
  ].filter((section) => section.data.length);
  const byCode = new Map(stocks.map((s) => [s.code, s]));
  const shown = view === 'news' && !pending ? sections : [];
  const failed = only ? news.failed.filter((code) => code === only.code) : news.failed;

  const header = (
    <View style={{ gap: space.m }}>
      <ScreenHeader title="News" />
      <SwitchTabs options={views} value={view} onChange={setView} accessibilityLabel="News or price alerts"
        labels={{ news: 'News', alerts: reached ? `Price alerts (${reached} reached)` : 'Price alerts' }} />
      {view === 'alerts' ? <AlertList /> : pending ? <Loading /> : (
        <>
          {watch.isError && (
            <View style={{ gap: space.s }}>
              <Text accessibilityRole="alert">Couldn’t open your watchlist.</Text>
              <StockButton label="Try again" onPress={() => watch.refetch()} />
            </View>
          )}
          {holdingsFailed && (
            <View style={{ gap: space.s }}>
              <Text accessibilityRole="alert">Couldn’t load your holdings.</Text>
              <StockButton label="Try again" onPress={() => accounts.refetch()} />
            </View>
          )}
          {!stocks.length && !watch.isError && !holdingsFailed && (
            <View style={{ padding: space.xl, backgroundColor: color.surface, borderRadius: radius.row, gap: space.s }}>
              <Text variant="title">Nothing to follow yet</Text>
              <Text variant="secondary" tone="inkMuted">News appears here for stocks you own, have sold options on or put on your watchlist.</Text>
              <StockButton label="Open Markets" onPress={() => router.push('/(tabs)/markets')} />
            </View>
          )}
          {stocks.length > 0 && (
            <>
              {standInSwitch.on() && <Text variant="secondary" tone="inkMuted">Test accounts</Text>}
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.s }}>
                <Chip label="For you" active={!only} onPress={() => setChosen(null)} />
                {stocks.map((s) => <Chip key={s.code} label={s.code} active={only?.code === s.code} onPress={() => setChosen(s.code)} />)}
              </ScrollView>
              {only && (
                <View style={{ gap: space.s }}>
                  <Text variant="secondary" tone="inkMuted">{only.name}. {only.held ?? 'On your watchlist'}.</Text>
                  <StockButton label={`Open ${only.code}`} onPress={() => router.push({ pathname: '/stock/[code]', params: { code: only.code } })} />
                </View>
              )}
              {!only && stocks.length > askedAtOnce && (
                <Text variant="secondary" tone="inkMuted">Showing news for the first {askedAtOnce} stocks. Choose another above to see its news.</Text>
              )}
              <NewsNotice failed={failed} offline={news.offline} keptFrom={news.keptFrom} now={now} onRetry={news.refetch} />
              {news.loading && <Text variant="secondary" tone="inkMuted" accessibilityLiveRegion="polite">Looking for stories…</Text>}
              {!news.loading && !sections.length && !failed.length && (
                <Text variant="secondary" tone="inkMuted">No recent stories. Yahoo has little news for some local and smaller listings.</Text>
              )}
            </>
          )}
        </>
      )}
    </View>
  );

  return (
    <SectionList
      sections={shown}
      keyExtractor={(story) => story.id}
      stickySectionHeadersEnabled={false}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ paddingTop: insets.top + space.s, paddingHorizontal: space.gutter, paddingBottom: space.xxl, gap: space.m }}
      refreshControl={view === 'news' ? <RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={color.accent} /> : undefined}
      ListHeaderComponent={header}
      renderSectionHeader={({ section }) => (only ? null : <Text variant="title" accessibilityRole="header">{section.title}</Text>)}
      renderItem={({ item }) => (
        <StoryRow story={item} now={now} lines={item.codes.flatMap((code) => (byCode.has(code) ? [why(byCode.get(code)!)] : []))} />
      )}
    />
  );
}
