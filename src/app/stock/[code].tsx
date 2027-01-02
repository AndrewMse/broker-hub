import { useQuery } from '@tanstack/react-query';
import { useLocalSearchParams } from 'expo-router';
import { ScrollView, View } from 'react-native';
import { useDataMode } from '@/api/mode';
import { canPractise, orderHref } from '@/components/practice/present';
import { go } from '@/components/practice/ui';
import { Loading } from '@/components/States';
import { Text } from '@/components/Text';
import { StockAlerts } from '@/components/stock/StockAlerts';
import { StockChart } from '@/components/stock/StockChart';
import { StockButton } from '@/components/stock/StockControls';
import { StockHoldings } from '@/components/stock/StockHoldings';
import { StockNews } from '@/components/stock/StockNews';
import { percent, price, shortDate } from '@/lib/format';
import { prices } from '@/prices';
import { inZone } from '@/prices/parse';
import type { StockFacts } from '@/prices/types';
import { color, radius, space } from '@/theme/tokens';
import { cleanCode, validCode, watchlistLimit } from '@/watchlist/model';
import { marketQueryOptions, PriceError, priceResult, useEditWatchlist, useWatchlist } from '@/watchlist/queries';
import { askYahoo } from '@/watchlist/requests';
import { dayMove } from '@/watchlist/stock';

const panel = {
  gap: space.m, padding: space.l, backgroundColor: color.surface, borderRadius: radius.panel,
  borderWidth: 1, borderColor: color.line,
};

function Facts({ facts, currency }: { facts: StockFacts; currency: string }) {
  const amount = (value: number | null) => value === null ? 'Unknown' : price(value, currency);
  const swing = (value: number | null) => value === null ? 'Unknown' : `${(value * 100).toFixed(1)}%`;
  const { biggestDay, dividendLast } = facts;
  const rows = [
    ['Lowest price in the past year', amount(facts.low52w)],
    ['Highest price in the past year', amount(facts.high52w)],
    ['Average over 50 trading days', amount(facts.average50d)],
    ['Average over 200 trading days', amount(facts.average200d)],
    ['Yearly swings based on the last 30 trading days', swing(facts.volatility30d)],
    ['Yearly swings based on the past year', swing(facts.volatility1y)],
    ['Biggest move in the last 30 trading days', biggestDay ? `${percent(biggestDay.move, 2)} · ${shortDate(biggestDay.date, true)}` : 'Unknown'],
    ['Last dividend per share', dividendLast ? `${amount(dividendLast.amount)} · ${shortDate(dividendLast.date, true)}` : 'Unknown'],
    ['Dividends per share in the past year', amount(facts.dividendYear)],
    ['Estimated next dividend date', facts.dividendNextGuess ? shortDate(facts.dividendNextGuess, true) : 'Unknown'],
  ];
  return (
    <View style={panel}>
      <Text variant="title" accessibilityRole="header">Stock facts</Text>
      <View style={{ gap: space.s }}>
        {rows.map(([label, value]) => (
          <View key={label} style={{ paddingTop: space.s, borderTopWidth: 1, borderTopColor: color.line, gap: space.xs }}>
            <Text variant="secondary" tone="inkMuted">{label}</Text>
            <Text>{value}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

function priceTime(at: string) {
  return new Date(at).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
}

export default function StockPage() {
  const params = useLocalSearchParams<{ code: string }>();
  const code = cleanCode(typeof params.code === 'string' ? params.code : '');
  const valid = validCode(code);
  const mode = useDataMode();
  const watch = useWatchlist();
  const edit = useEditWatchlist();
  const saved = watch.data?.find((stock) => stock.code === code);

  const facts = useQuery({
    ...marketQueryOptions,
    queryKey: [mode, 'stockFacts', code],
    enabled: valid && mode !== 'finding',
    queryFn: () => askYahoo(async () => {
      const data = priceResult(await prices.facts(code));
      if (cleanCode(data.listing.code) !== code) throw new PriceError('notFound', 'Yahoo couldn’t find this exact stock code.');
      return data;
    }),
  });

  const missingPrice = facts.error instanceof PriceError &&
    (facts.error.problem === 'unreadable' || facts.error.problem === 'notFound');

  // A listing can still be known when its chart is missing or doesn't include a price.
  const details = useQuery({
    ...marketQueryOptions,
    queryKey: [mode, 'stockListing', code],
    enabled: valid && mode !== 'finding' &&
      (missingPrice || !!facts.data && (!facts.data.listing.exchange || facts.data.listing.name === code)),
    queryFn: () => askYahoo(async () => {
      const matches = priceResult(await prices.search(code), 'Couldn’t read the stock details.');
      return matches.find((item) => cleanCode(item.code) === code) ?? null;
    }),
  });

  const listing = details.data ?? facts.data?.listing;
  const name = listing?.name !== code ? listing?.name ?? saved?.name : saved?.name;
  const exchange = facts.data?.listing.exchange || listing?.exchange || saved?.exchange;
  const loadingPrice = facts.isPending || (missingPrice && details.isPending && !saved);
  const priceMessage = missingPrice && (listing || saved) ? 'Yahoo didn’t send a price.' : facts.error?.message ?? 'Price unknown.';
  const retryPrice = () => {
    void facts.refetch();
    if (details.isError) void details.refetch();
  };
  const currency = facts.data?.listing.currency;
  const move = facts.data ? dayMove(facts.data.price, facts.data.previousClose) : null;
  const canAdd = listing?.type === 'stock';
  const full = (watch.data?.length ?? 0) >= watchlistLimit;
  const today = inZone(facts.dataUpdatedAt / 1000, facts.data?.listing.timezone ?? 'UTC').date;

  return (
    <ScrollView contentContainerStyle={{ padding: space.gutter, paddingBottom: space.xxl, gap: space.m }}>
      <View style={panel}>
        <View style={{ gap: space.xs }}>
          <Text variant="title" accessibilityRole="header">{name ?? (code || 'Stock')}</Text>
          {valid && (name || exchange) && <Text variant="secondary" tone="inkMuted">{[name ? code : null, exchange].filter(Boolean).join(' · ')}</Text>}
        </View>
        {!valid ? <Text accessibilityRole="alert">That is not a stock code. Try a code like AAPL.</Text> : loadingPrice ? <Loading /> : (
          <>
            {facts.data && currency ? (
              <View style={{ gap: space.xs }}>
                <Text variant="value" numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.5}>{price(facts.data.price, currency)}</Text>
                <Text variant="secondary" tone="inkMuted">Price from {priceTime(facts.data.at)}</Text>
                <Text variant="secondary" tone={move === null || move === 0 ? 'inkMuted' : move > 0 ? 'gain' : 'loss'}>
                  {move === null ? 'Day’s move unknown' : `${percent(move, 2)} on the day`}
                </Text>
              </View>
            ) : (
              <>
                <Text accessibilityRole="alert">{priceMessage}</Text>
                <StockButton label="Try again" onPress={retryPrice} />
              </>
            )}
            {facts.data && canPractise(facts.data.listing) && (
              <StockButton label="Practise buying or selling" onPress={() => go(orderHref({ kind: 'share', symbol: code }))} />
            )}
            {watch.isError ? (
              <>
                <Text accessibilityRole="alert">Couldn’t open your watchlist.</Text>
                <StockButton label="Reload watchlist" onPress={() => watch.refetch()} />
              </>
            ) : watch.isSuccess && (saved || canAdd) && (
              <>
                <StockButton
                  label={saved ? 'Remove from watchlist' : 'Add to watchlist'}
                  disabled={edit.isPending || (!saved && full)}
                  onPress={() => edit.mutate(saved ? { kind: 'remove', code } : {
                    kind: 'add', stock: { code, name: (name ?? code).slice(0, 200), exchange: (exchange ?? '').slice(0, 100) },
                  })}
                />
                {!saved && full && <Text variant="secondary">Your watchlist is full. Remove a stock to make room.</Text>}
                {edit.error && <Text accessibilityRole="alert">Couldn’t change the watchlist. {edit.error.message}</Text>}
              </>
            )}
          </>
        )}
      </View>
      {facts.data && currency && (
        <>
          <View style={panel}><StockChart facts={facts.data} currency={currency} today={today} /></View>
          <Facts facts={facts.data} currency={currency} />
        </>
      )}
      {valid && (
        <>
          <View style={panel}><StockHoldings code={code} facts={facts.data} /></View>
          <StockNews code={code} />
          <StockAlerts code={code} />
        </>
      )}
    </ScrollView>
  );
}
