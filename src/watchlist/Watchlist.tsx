import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { FlatList, Pressable, RefreshControl, TextInput, View } from 'react-native';
import type { ReactNode } from 'react';
import { useDataMode } from '@/api/mode';
import { Icon } from '@/components/Icon';
import { Loading } from '@/components/States';
import { Text } from '@/components/Text';
import { StockButton } from '@/components/stock/StockControls';
import { percent, price, shortDate } from '@/lib/format';
import { prices } from '@/prices';
import type { Listing } from '@/prices/types';
import { color, font, radius, space } from '@/theme/tokens';
import { cleanCode, validCode, watchlistLimit } from './model';
import type { WatchedStock } from './model';
import { askQuote, marketQueryOptions, PriceError, priceResult, useEditWatchlist, useWatchlist } from './queries';
import { askYahoo } from './requests';
import { dayMove, isOldPrice, priceDay } from './stock';

function SearchStocks({ list, pending, add }: { list: WatchedStock[]; pending: boolean; add: (stock: Listing) => void }) {
  const [text, setText] = useState('');
  const [query, setQuery] = useState('');
  const mode = useDataMode();
  const term = text.trim();
  useEffect(() => {
    const timer = setTimeout(() => setQuery(term), 350);
    return () => clearTimeout(timer);
  }, [term]);

  const search = useQuery({
    ...marketQueryOptions,
    queryKey: [mode, 'watchSearch', query],
    queryFn: ({ signal }) => askYahoo(async () => {
      signal.throwIfAborted?.();
      const listings = priceResult(await prices.search(query), 'Couldn’t read the search results.');
      const stocks = listings.filter((stock) => stock.type === 'stock' && validCode(cleanCode(stock.code)));
      return [...new Map(stocks.map((stock) => [cleanCode(stock.code), stock])).values()];
    }),
    enabled: query.length > 0 && term === query,
  });

  return (
    <View style={{ gap: space.s }}>
      <View style={{
        flexDirection: 'row', alignItems: 'center', gap: space.s, paddingHorizontal: space.m,
        backgroundColor: color.surface, borderWidth: 1, borderColor: color.line, borderRadius: radius.row,
      }}>
        <Icon name="search" size={18} tint={color.inkMuted} />
        <TextInput
          value={text} onChangeText={setText} onSubmitEditing={() => setQuery(term)}
          placeholder="Stock name or code" placeholderTextColor={color.inkMuted} accessibilityLabel="Stock name or code"
          autoCorrect={false} autoCapitalize="none" returnKeyType="search" maxLength={60}
          style={{ flex: 1, minHeight: 44, paddingVertical: space.s, fontFamily: font.regular, fontSize: 16, color: color.ink }}
        />
      </View>
      {term && term === query ? (
        search.isPending ? <Text variant="secondary" accessibilityLiveRegion="polite">Looking up stocks…</Text>
          : search.error ? (
            <View style={{ gap: space.s }}>
              <Text variant="secondary" accessibilityRole="alert">{search.error.message}</Text>
              <StockButton label="Try again" onPress={() => search.refetch()} />
            </View>
          ) : !search.data?.length ? <Text variant="secondary">No stocks match “{query}”.</Text>
            : search.data.map((stock) => {
              const added = list.some((item) => item.code === cleanCode(stock.code));
              return (
                <View key={stock.code} style={{ flexDirection: 'row', alignItems: 'center', gap: space.s }}>
                  <View style={{ flex: 1 }}>
                    <Text>{stock.name}</Text>
                    <Text variant="secondary" tone="inkMuted">{[stock.code, stock.exchange].filter(Boolean).join(' · ')}</Text>
                  </View>
                  {added ? <Text variant="secondary">Added</Text> : (
                    <StockButton
                      label="Add" accessibilityLabel={`Add ${stock.code} to watchlist`}
                      disabled={pending || list.length >= watchlistLimit} onPress={() => add(stock)}
                    />
                  )}
                </View>
              );
            })
      ) : null}
    </View>
  );
}

export function Watchlist({ top, paddingTop }: { top: ReactNode; paddingTop: number }) {
  const watch = useWatchlist();
  const edit = useEditWatchlist();
  const mode = useDataMode();
  const list = watch.data ?? [];
  const [editing, setEditing] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  const quotes = useQueries({
    queries: list.map(({ code }) => ({
      ...marketQueryOptions,
      queryKey: [mode, 'watchQuote', code],
      queryFn: () => askQuote(code),
    })),
  });

  const client = useQueryClient();
  useFocusEffect(useCallback(() => {
    setNow(Date.now());
    void client.refetchQueries({ queryKey: [mode, 'watchlist'], type: 'active', stale: true }, { cancelRefetch: false });
    void client.refetchQueries({ queryKey: [mode, 'watchQuote'], type: 'active', stale: true }, { cancelRefetch: false });
  }, [client, mode]));

  async function refresh() {
    setRefreshing(true);
    setNow(Date.now());
    try {
      await Promise.all([watch.refetch(), ...quotes.map((quote) => quote.refetch())]);
    } finally {
      setRefreshing(false);
    }
  }

  const unavailable = quotes.length > 0 && quotes.every((quote) => quote.isError);
  const offline = unavailable && quotes.every((quote) => quote.error instanceof PriceError && quote.error.problem === 'offline');

  return (
    <FlatList
      data={list}
      keyExtractor={(item) => item.code}
      contentContainerStyle={{ paddingTop, paddingHorizontal: space.gutter, paddingBottom: space.xxl, gap: space.m }}
      keyboardDismissMode="on-drag" keyboardShouldPersistTaps="handled"
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}
      ListHeaderComponent={
        <View style={{ gap: space.m }}>
          {top}
          {watch.isPending ? <Loading /> : watch.isError ? (
            <View style={{ gap: space.s }}>
              <Text accessibilityRole="alert">Couldn’t open your watchlist.</Text>
              <StockButton label="Try again" onPress={() => watch.refetch()} />
            </View>
          ) : (
            <>
              <SearchStocks list={list} pending={edit.isPending} add={({ code, name, exchange }) => edit.mutate({
                kind: 'add', stock: { code, name: name.slice(0, 200), exchange: exchange.slice(0, 100) },
              })} />
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: space.s }}>
                <Text variant="secondary" tone="inkMuted">{list.length} of {watchlistLimit} stocks</Text>
                {list.length > 0 && <StockButton label={editing ? 'Done' : 'Edit list'} onPress={() => setEditing(!editing)} />}
              </View>
              {list.length >= watchlistLimit && <Text variant="secondary">Remove a stock to make room for another.</Text>}
              {edit.error && <Text accessibilityRole="alert">Couldn’t change the list. {edit.error.message}</Text>}
              {unavailable && (
                <View style={{ gap: space.s }}>
                  <Text variant="secondary" accessibilityRole="alert">
                    {offline ? 'Can’t reach Yahoo. Check your internet connection.' : 'Couldn’t load prices from Yahoo.'}
                  </Text>
                  <StockButton label="Try again" onPress={refresh} />
                </View>
              )}
            </>
          )}
        </View>
      }
      ListEmptyComponent={watch.isSuccess ? (
        <View style={{ padding: space.xl, backgroundColor: color.surface, borderRadius: radius.row, gap: space.xs }}>
          <Text variant="title">Your watchlist is empty</Text>
          <Text variant="secondary" tone="inkMuted">Search for a stock to follow its price here.</Text>
        </View>
      ) : null}
      renderItem={({ item, index }) => {
        const quote = quotes[index];
        const data = quote?.data;
        const move = data ? dayMove(data.price, data.previousClose) : null;
        return (
          <View style={{ backgroundColor: color.surface, borderRadius: radius.row, borderWidth: 1, borderColor: color.line }}>
            <Pressable
              accessibilityRole="button" accessibilityHint="Opens the stock page"
              onPress={() => router.push({ pathname: '/stock/[code]', params: { code: item.code } })}
              style={({ pressed }) => ({ padding: space.m, gap: space.s, minHeight: 44, opacity: pressed ? 0.7 : 1 })}
            >
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: space.s }}>
                <View style={{ flexGrow: 1, flexBasis: '54%', flexShrink: 1 }}>
                  <Text weight="semibold">{item.name}</Text>
                  <Text variant="secondary" tone="inkMuted">{[item.code, item.exchange].filter(Boolean).join(' · ')}</Text>
                </View>
                <View>
                  <Text weight="semibold">{data?.listing.currency ? price(data.price, data.listing.currency) : quote?.isPending ? 'Loading price…' : 'Price unknown'}</Text>
                  {data && <Text variant="secondary" tone={move === null || move === 0 ? 'inkMuted' : move > 0 ? 'gain' : 'loss'}>
                    {move === null ? 'Day’s move unknown' : `${percent(move, 2)} on the day`}
                  </Text>}
                </View>
              </View>
              {data && isOldPrice(data, Math.max(now, quote.dataUpdatedAt)) && <Text variant="small" tone="inkMuted">Price from {shortDate(priceDay(data), true)}</Text>}
              {quote?.isError && !unavailable && <Text variant="small" tone="inkMuted">{quote.error.message}</Text>}
            </Pressable>
            {editing && (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.xs, padding: space.s, borderTopWidth: 1, borderTopColor: color.line }}>
                <StockButton label="↑ Up" accessibilityLabel={`Move ${item.code} up`} disabled={index === 0 || edit.isPending}
                  onPress={() => edit.mutate({ kind: 'up', code: item.code })} />
                <StockButton label="↓ Down" accessibilityLabel={`Move ${item.code} down`} disabled={index === list.length - 1 || edit.isPending}
                  onPress={() => edit.mutate({ kind: 'down', code: item.code })} />
                <StockButton label="Remove" accessibilityLabel={`Remove ${item.code} from watchlist`} disabled={edit.isPending}
                  onPress={() => edit.mutate({ kind: 'remove', code: item.code })} />
              </View>
            )}
          </View>
        );
      }}
    />
  );
}
