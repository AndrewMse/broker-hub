import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, TextInput, View } from 'react-native';
import type { BrokerId } from '@/api/types';
import type { BookHolding } from '@/book/types';
import { Button } from '@/components/Button';
import { Icon } from '@/components/Icon';
import { SwitchTabs } from '@/components/SwitchTabs';
import { Text } from '@/components/Text';
import { dataDate, money, number, price as formatPrice } from '@/lib/format';
import {
  COMMON_CURRENCIES,
  localIsoDate,
  validateHoldingDraft,
  type HoldingDraft,
  type HoldingValidationErrors,
  type LotDraft,
} from '@/logic/hand-account';
import { readNumber, type ConfirmedNumber } from '@/logic/numbers';
import { prices, type Listing } from '@/prices';
import { color, flagPalette, font, radius, space } from '@/theme/tokens';

let nextLotSeq = 1;
export const makeLotDraft = (boughtOn = ''): LotDraft => ({
  id: `lot-${Date.now()}-${nextLotSeq++}`,
  shares: '',
  price: '',
  boughtOn,
});

export function emptyHoldingDraft(defaultCurrency: string): HoldingDraft {
  return {
    id: `typed-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    code: '',
    isin: null,
    name: '',
    exchange: '',
    currency: defaultCurrency,
    listingType: 'stock',
    exposureKind: 'real',
    direction: 'long',
    moneyIn: '',
    lots: [makeLotDraft()],
    stated: null,
  };
}

export function AmbiguousNumberChoices({
  raw,
  choices,
  onPick,
}: {
  raw: string;
  choices: [number, number];
  onPick: (chosen: ConfirmedNumber) => void;
}) {
  return (
    <View
      accessibilityRole="alert"
      style={{
        backgroundColor: flagPalette.warn.bg,
        borderRadius: radius.control,
        padding: 12,
        gap: 8,
      }}
    >
      <Text variant="small" weight="semibold" tone={flagPalette.warn.fg}>
        “{raw.trim()}” could mean two different numbers. Which did you mean?
      </Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {choices.map((val) => (
          <Pressable
            key={val}
            accessibilityRole="button"
            accessibilityLabel={`Use ${number(val, 4)}`}
            onPress={() => onPick({ forText: raw.trim(), value: val })}
            style={({ pressed }) => ({
              minHeight: 44,
              paddingHorizontal: 14,
              paddingVertical: 8,
              borderRadius: radius.round,
              backgroundColor: color.surface,
              borderWidth: 1,
              borderColor: flagPalette.warn.dot,
              justifyContent: 'center',
              opacity: pressed ? 0.75 : 1,
            })}
          >
            <Text variant="secondary" weight="semibold" tone="ink">
              Use {number(val, 4)}
            </Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

export function CurrencyPicker({
  value,
  onChange,
  error,
}: {
  value: string;
  onChange: (code: string) => void;
  error?: string;
}) {
  const upper = value.trim().toUpperCase();
  const isCustom = upper.length > 0 && !COMMON_CURRENCIES.includes(upper as (typeof COMMON_CURRENCIES)[number]);
  const [showCustom, setShowCustom] = useState(isCustom);

  return (
    <View style={{ gap: 8 }}>
      <Text variant="secondary" weight="semibold">
        Currency
      </Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {COMMON_CURRENCIES.map((c) => {
          const active = !showCustom && upper === c;
          return (
            <Pressable
              key={c}
              accessibilityRole="radio"
              accessibilityState={{ checked: active }}
              onPress={() => {
                setShowCustom(false);
                onChange(c);
              }}
              style={({ pressed }) => ({
                minHeight: 44,
                minWidth: 64,
                paddingHorizontal: 14,
                borderRadius: radius.round,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: active ? color.accent : color.sunken,
                borderWidth: active ? 0 : 1,
                borderColor: color.line,
                opacity: pressed ? 0.8 : 1,
              })}
            >
              <Text variant="secondary" weight="semibold" tone={active ? '#FFFFFF' : 'ink'}>
                {c}
              </Text>
            </Pressable>
          );
        })}
        <Pressable
          accessibilityRole="radio"
          accessibilityState={{ checked: showCustom }}
          onPress={() => setShowCustom(true)}
          style={({ pressed }) => ({
            minHeight: 44,
            paddingHorizontal: 14,
            borderRadius: radius.round,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: showCustom ? color.accent : color.sunken,
            borderWidth: showCustom ? 0 : 1,
            borderColor: color.line,
            opacity: pressed ? 0.8 : 1,
          })}
        >
          <Text variant="secondary" weight="semibold" tone={showCustom ? '#FFFFFF' : 'ink'}>
            Other
          </Text>
        </Pressable>
      </View>

      {showCustom && (
        <TextInput
          accessibilityLabel="3-letter currency code"
          value={value}
          onChangeText={(t) => onChange(t.toUpperCase())}
          placeholder="3-letter code, e.g. CHF or PLN"
          placeholderTextColor={color.inkMuted}
          autoCapitalize="characters"
          autoCorrect={false}
          maxLength={3}
          style={inputStyle(Boolean(error))}
        />
      )}

      {error && (
        <Text variant="small" tone="loss">
          {error}
        </Text>
      )}
    </View>
  );
}

export function HoldingEditor({
  broker,
  initialDraft,
  isEditingExisting,
  saving,
  saveError,
  onSave,
  onCancel,
}: {
  broker: BrokerId;
  initialDraft: HoldingDraft;
  isEditingExisting: boolean;
  saving: boolean;
  saveError: string | null;
  onSave: (holding: BookHolding) => void;
  onCancel: (isDirty: boolean) => void;
}) {
  const [draft, setDraft] = useState<HoldingDraft>(initialDraft);
  const [hasPickedListing, setHasPickedListing] = useState<boolean>(
    Boolean(initialDraft.name.trim() || initialDraft.code.trim()),
  );
  const [manualListingMode, setManualListingMode] = useState<boolean>(false);
  const [needCurrencyConfirm, setNeedCurrencyConfirm] = useState<boolean>(false);

  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<Listing[]>([]);
  const [searchNotice, setSearchNotice] = useState<string | null>(null);
  const [loadingQuote, setLoadingQuote] = useState(false);
  const [quoteNote, setQuoteNote] = useState<string | null>(null);
  const [errors, setErrors] = useState<HoldingValidationErrors>({ lots: {} });
  const [dirty, setDirty] = useState(false);

  const searchSeq = useRef(0);
  const quoteSeq = useRef(0);

  const updateDraft = (patch: Partial<HoldingDraft>) => {
    setDirty(true);
    setDraft((prev) => ({ ...prev, ...patch }));
  };

  /** Without a looked-up listing nothing says what it is priced in, so the owner has to. */
  function enterByHand() {
    // A price still on its way belongs to the listing picked before
    quoteSeq.current += 1;
    setLoadingQuote(false);
    setManualListingMode(true);
    setDraft((prev) => ({ ...prev, currency: '' }));
  }

  async function runSearch(text: string) {
    const trimmed = text.trim();
    const seq = ++searchSeq.current;
    if (trimmed.length < 1) {
      setResults([]);
      setSearchNotice(null);
      setSearching(false);
      return;
    }
    setSearching(true);
    setSearchNotice(null);
    const res = await prices.search(trimmed);
    if (seq !== searchSeq.current) return;
    setSearching(false);
    if (!res.ok) {
      setResults([]);
      setSearchNotice(
        res.problem === 'offline'
          ? 'No internet connection right now. You can enter the stock details below and save this holding without a live price.'
          : 'Search isn’t available right now. You can enter the stock details below and save without a price.',
      );
      enterByHand();
      return;
    }
    const usable = res.value.filter((item) => item.type !== 'index');
    setResults(usable);
    if (usable.length === 0) {
      setSearchNotice('No matching listing found. Check the code or enter the details yourself below.');
    }
  }

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) return;
    const timer = setTimeout(() => {
      runSearch(trimmed);
    }, 320);
    return () => clearTimeout(timer);
  }, [query]);

  async function pickListing(item: Listing) {
    const seq = ++quoteSeq.current;
    setDirty(true);
    setHasPickedListing(true);
    setManualListingMode(false);
    setResults([]);
    setSearchNotice(null);
    setQuoteNote(null);
    setLoadingQuote(true);
    setErrors((e) => ({ ...e, listing: undefined, currency: undefined }));

    setDraft((prev) => ({
      ...prev,
      code: item.code,
      name: item.name,
      exchange: item.exchange || 'Unknown exchange',
      listingType: item.type,
      realForm: undefined,
      // Only the lookup or the owner may say
      currency: '',
      stated: null,
    }));

    const q = await prices.quote(item.code);
    if (seq !== quoteSeq.current) return;
    setLoadingQuote(false);

    if (q.ok && q.value.listing.currency) {
      setNeedCurrencyConfirm(false);
      setDraft((prev) => ({
        ...prev,
        code: q.value.listing.code,
        name: q.value.listing.name || item.name,
        exchange: q.value.listing.exchange || item.exchange || 'Unknown exchange',
        currency: q.value.listing.currency!,
        listingType: q.value.listing.type,
        stated: { price: q.value.price, on: q.value.at },
      }));
    } else {
      setNeedCurrencyConfirm(true);
      setQuoteNote(
        q.ok || q.problem !== 'offline'
          ? 'Live price and currency weren’t returned for this listing. Confirm its currency below — it will be saved without a price.'
          : 'No internet connection for live prices. Confirm the currency below — your holding will still be saved without a price.',
      );
    }
  }

  function updateLot(id: string, patch: Partial<LotDraft>) {
    setDirty(true);
    setDraft((prev) => ({
      ...prev,
      lots: prev.lots.map((l) => (l.id === id ? { ...l, ...patch } : l)),
    }));
  }

  function submit() {
    const today = localIsoDate(new Date());
    const outcome = validateHoldingDraft(draft, broker, today);
    if (!outcome.ok) {
      setErrors(outcome.errors);
      return;
    }
    setErrors({ lots: {} });
    onSave(outcome.holding);
  }

  // Live multi-lot summary when numbers are valid
  const lotTotals = draft.lots.reduce(
    (acc, lot) => {
      const s = readNumber(lot.shares, lot.sharesConfirmed);
      const p = readNumber(lot.price, lot.priceConfirmed);
      if (s.status === 'ok' && s.value > 0 && p.status === 'ok' && p.value > 0) {
        acc.shares += s.value;
        acc.cost += s.value * p.value;
        acc.valid += 1;
      }
      return acc;
    },
    { shares: 0, cost: 0, valid: 0 },
  );

  const todayIso = localIsoDate(new Date());

  return (
    <View
      style={{
        backgroundColor: color.surface,
        borderRadius: radius.panel,
        borderWidth: 1,
        borderColor: color.accentMid,
        padding: 16,
        gap: space.l,
      }}
    >
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
        <Text variant="title" accessibilityRole="header">
          {isEditingExisting ? 'Edit holding' : 'Add a holding'}
        </Text>
        <Pressable
          accessibilityRole="button"
          disabled={saving}
          onPress={() => onCancel(dirty)}
          style={({ pressed }) => ({
            minHeight: 44,
            paddingHorizontal: 12,
            justifyContent: 'center',
            opacity: pressed ? 0.7 : 1,
          })}
        >
          <Text variant="secondary" weight="medium" tone="inkMuted">
            Cancel
          </Text>
        </Pressable>
      </View>

      {/* 1. Stock search or selected listing */}
      {!hasPickedListing && !manualListingMode ? (
        <View style={{ gap: 12 }}>
          <View style={{ gap: 4 }}>
            <Text variant="secondary" weight="semibold">
              Find the stock or ETF
            </Text>
            <Text variant="small" weight="regular" tone="inkMuted">
              Search by company name or code, then pick the exact exchange listing.
            </Text>
          </View>

          <View style={{ flexDirection: 'row', gap: 8 }}>
            <View
              style={{
                flex: 1,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 8,
                backgroundColor: color.sunken,
                borderRadius: radius.control,
                borderWidth: 1,
                borderColor: errors.listing ? color.loss : color.line,
                paddingHorizontal: 12,
              }}
            >
              <Icon name="search" size={18} tint={color.inkMuted} />
              <TextInput
                accessibilityLabel="Search stock by name or code"
                value={query}
                onChangeText={(next) => {
                  setQuery(next);
                  if (!next.trim()) {
                    searchSeq.current += 1;
                    setResults([]);
                    setSearchNotice(null);
                    setSearching(false);
                  }
                }}
                onSubmitEditing={() => runSearch(query)}
                returnKeyType="search"
                placeholder="Apple, AAPL, TLV.RO, VWCE…"
                placeholderTextColor={color.inkMuted}
                autoCorrect={false}
                autoCapitalize="none"
                style={{
                  flex: 1,
                  minHeight: 48,
                  fontFamily: font.regular,
                  fontSize: 16,
                  color: color.ink,
                }}
              />
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Run search"
              onPress={() => runSearch(query)}
              style={({ pressed }) => ({
                minHeight: 48,
                paddingHorizontal: 16,
                borderRadius: radius.control,
                backgroundColor: color.accent,
                alignItems: 'center',
                justifyContent: 'center',
                opacity: pressed ? 0.85 : 1,
              })}
            >
              <Text variant="secondary" weight="semibold" tone="#FFFFFF">
                Search
              </Text>
            </Pressable>
          </View>

          {errors.listing && (
            <Text variant="small" tone="loss">
              {errors.listing}
            </Text>
          )}

          {searching && (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6 }}>
              <ActivityIndicator color={color.accent} size="small" />
              <Text variant="small" tone="inkMuted">
                Searching listings…
              </Text>
            </View>
          )}

          {searchNotice && (
            <View style={{ backgroundColor: flagPalette.warn.bg, borderRadius: radius.control, padding: 12 }}>
              <Text variant="small" tone={flagPalette.warn.fg}>
                {searchNotice}
              </Text>
            </View>
          )}

          {results.length > 0 && (
            <View
              style={{
                backgroundColor: color.sunken,
                borderRadius: radius.control,
                borderWidth: 1,
                borderColor: color.line,
                overflow: 'hidden',
              }}
            >
              {results.map((item, idx) => (
                <Pressable
                  key={`${item.code}:${item.exchange}:${idx}`}
                  accessibilityRole="button"
                  accessibilityLabel={`Pick ${item.name}, code ${item.code}, exchange ${item.exchange || 'unknown'}`}
                  onPress={() => pickListing(item)}
                  style={({ pressed }) => ({
                    minHeight: 52,
                    paddingHorizontal: 14,
                    paddingVertical: 10,
                    borderTopWidth: idx === 0 ? 0 : 1,
                    borderTopColor: color.line,
                    backgroundColor: pressed ? color.accentSoft : 'transparent',
                    gap: 2,
                  })}
                >
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 6 }}>
                    <Text variant="body" weight="semibold">
                      {item.code}
                    </Text>
                    <Text variant="small" tone="inkMuted">
                      {item.exchange || 'Exchange not stated'} · {item.type.toUpperCase()}
                    </Text>
                  </View>
                  <Text variant="secondary" tone="inkMuted" numberOfLines={2}>
                    {item.name}
                  </Text>
                </Pressable>
              ))}
            </View>
          )}

          <Pressable
            accessibilityRole="button"
            onPress={() => {
              enterByHand();
              updateDraft({ stated: null });
            }}
            style={({ pressed }) => ({
              minHeight: 44,
              alignSelf: 'flex-start',
              justifyContent: 'center',
              opacity: pressed ? 0.7 : 1,
            })}
          >
            <Text variant="small" weight="semibold" tone="accent">
              No internet or not listed? Enter details without a price
            </Text>
          </Pressable>
        </View>
      ) : manualListingMode ? (
        <View style={{ backgroundColor: color.sunken, borderRadius: radius.row, padding: 14, gap: 12 }}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <Text variant="secondary" weight="semibold">
              Enter stock details (saved without a live price)
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setManualListingMode(false);
                setHasPickedListing(false);
              }}
              style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 8 }}
            >
              <Text variant="small" weight="semibold" tone="accent">
                Use search instead
              </Text>
            </Pressable>
          </View>

          <Text variant="small" weight="regular" tone="inkMuted">
            Without internet, this holding is saved without a live price and stays listed separately from the portfolio total until a price is fetched.
          </Text>

          <View style={{ gap: 6 }}>
            <Text variant="secondary" weight="semibold">
              Company or fund name
            </Text>
            <TextInput
              accessibilityLabel="Company or fund name"
              value={draft.name}
              onChangeText={(name) => updateDraft({ name })}
              placeholder="e.g. Banca Transilvania"
              placeholderTextColor={color.inkMuted}
              style={inputStyle(Boolean(errors.listing), true)}
            />
          </View>

          <View style={{ gap: 6 }}>
            <Text variant="secondary" weight="semibold">
              Stock code (optional)
            </Text>
            <TextInput
              accessibilityLabel="Stock code"
              value={draft.code}
              onChangeText={(code) => updateDraft({ code: code.toUpperCase() })}
              placeholder="e.g. TLV.RO or AAPL"
              placeholderTextColor={color.inkMuted}
              autoCapitalize="characters"
              autoCorrect={false}
              style={inputStyle(false, true)}
            />
          </View>

          <View style={{ gap: 6 }}>
            <Text variant="secondary" weight="semibold">
              Exchange (optional)
            </Text>
            <TextInput
              accessibilityLabel="Exchange"
              value={draft.exchange}
              onChangeText={(exchange) => updateDraft({ exchange })}
              placeholder="e.g. Bucharest or NASDAQ"
              placeholderTextColor={color.inkMuted}
              autoCorrect={false}
              style={inputStyle(false, true)}
            />
          </View>

          {draft.exposureKind === 'real' && (
            <View style={{ gap: 6 }}>
              <Text variant="secondary" weight="semibold">
                Kind of holding
              </Text>
              <SwitchTabs
                options={['stock', 'etf', 'crypto'] as const}
                value={draft.listingType === 'etf' ? 'etf' : draft.listingType === 'crypto' ? 'crypto' : 'stock'}
                onChange={(t) => updateDraft({ listingType: t, realForm: undefined })}
                labels={{ stock: 'Share', etf: 'ETF', crypto: 'Crypto' }}
              />
            </View>
          )}

          <CurrencyPicker value={draft.currency} onChange={(currency) => updateDraft({ currency })} error={errors.currency} />

          {errors.listing && (
            <Text variant="small" tone="loss">
              {errors.listing}
            </Text>
          )}
        </View>
      ) : (
        <View style={{ backgroundColor: color.sunken, borderRadius: radius.row, padding: 14, gap: 10 }}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
            <View style={{ flex: 1, minWidth: 160, gap: 2 }}>
              <Text variant="body" weight="semibold">
                {draft.name || draft.code}
              </Text>
              <Text variant="small" tone="inkMuted">
                {draft.code ? `${draft.code} · ` : ''}
                Exchange: {draft.exchange || 'Not stated'} · Currency: {draft.currency || 'Choose below'}
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setHasPickedListing(false);
                setManualListingMode(false);
                setQuoteNote(null);
              }}
              style={({ pressed }) => ({
                minHeight: 44,
                paddingHorizontal: 12,
                borderRadius: radius.round,
                backgroundColor: color.surface,
                borderWidth: 1,
                borderColor: color.line,
                justifyContent: 'center',
                opacity: pressed ? 0.75 : 1,
              })}
            >
              <Text variant="small" weight="semibold" tone="accent">
                Change stock
              </Text>
            </Pressable>
          </View>

          {loadingQuote ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <ActivityIndicator size="small" color={color.accent} />
              <Text variant="small" tone="inkMuted">
                Checking exchange currency and latest price…
              </Text>
            </View>
          ) : draft.stated ? (
            <Text variant="small" tone="gain">
              Latest price: {formatPrice(draft.stated.price, draft.currency)} ({dataDate(draft.stated.on)})
            </Text>
          ) : (
            <Text variant="small" tone="inkMuted">
              No live price saved — will be listed without a price until updated online.
            </Text>
          )}

          {quoteNote && (
            <Text variant="small" weight="regular" tone={flagPalette.warn.fg}>
              {quoteNote}
            </Text>
          )}

          {(needCurrencyConfirm || Boolean(errors.currency)) && (
            <CurrencyPicker value={draft.currency} onChange={(currency) => updateDraft({ currency })} error={errors.currency} />
          )}
        </View>
      )}

      {/* 2. Real holding or CFD */}
      <View style={{ gap: 12 }}>
        <View style={{ gap: 6 }}>
          <Text variant="secondary" weight="semibold">
            How do you hold it?
          </Text>
          <SwitchTabs
            options={['real', 'cfd'] as const}
            value={draft.exposureKind}
            onChange={(exposureKind) => updateDraft({ exposureKind })}
            labels={{ real: 'Real holding', cfd: 'CFD' }}
            accessibilityLabel="Real holding or CFD"
          />
        </View>

        {draft.exposureKind === 'cfd' && (
          <View style={{ backgroundColor: color.sunken, borderRadius: radius.row, padding: 14, gap: 14 }}>
            <View style={{ gap: 6 }}>
              <Text variant="secondary" weight="semibold">
                Direction
              </Text>
              <SwitchTabs
                options={['long', 'short'] as const}
                value={draft.direction}
                onChange={(direction) => updateDraft({ direction })}
                labels={{ long: 'Bought', short: 'Sold short' }}
                accessibilityLabel="CFD direction"
              />
              <Text variant="small" weight="regular" tone="inkMuted">
                Bought gains when the price rises; Sold short gains when the price falls.
              </Text>
            </View>

            <View style={{ gap: 6 }}>
              <Text variant="secondary" weight="semibold">
                Money put in ({draft.currency || 'currency'})
              </Text>
              <Text variant="small" weight="regular" tone="inkMuted">
                The margin or cash you put into this CFD. In your total, a CFD counts as this money plus its profit or loss so far.
              </Text>
              <TextInput
                accessibilityLabel="Money put in for this CFD"
                value={draft.moneyIn}
                onChangeText={(moneyIn) => updateDraft({ moneyIn, moneyInConfirmed: null })}
                keyboardType="numbers-and-punctuation"
                placeholder="e.g. 320 or 1.234,56"
                placeholderTextColor={color.inkMuted}
                style={inputStyle(Boolean(errors.moneyIn), true)}
              />
              {errors.moneyInChoices ? (
                <AmbiguousNumberChoices
                  raw={draft.moneyIn}
                  choices={errors.moneyInChoices}
                  onPick={(confirmed) => {
                    updateDraft({ moneyInConfirmed: confirmed });
                    setErrors((e) => ({ ...e, moneyIn: undefined, moneyInChoices: undefined }));
                  }}
                />
              ) : errors.moneyIn ? (
                <Text variant="small" tone="loss">
                  {errors.moneyIn}
                </Text>
              ) : null}
            </View>
          </View>
        )}
      </View>

      {/* 3. Purchases / Lots */}
      <View style={{ gap: 12 }}>
        <View style={{ gap: 4 }}>
          <Text variant="secondary" weight="semibold">
            {draft.lots.length > 1 ? `Purchases (${draft.lots.length})` : 'Purchase details'}
          </Text>
          <Text variant="small" weight="regular" tone="inkMuted">
            Add one purchase, or add each purchase separately if you bought on several dates.
          </Text>
        </View>

        {draft.lots.map((lot, index) => {
          const lotErr = errors.lots[lot.id] ?? {};
          return (
            <View
              key={lot.id}
              style={{
                backgroundColor: color.sunken,
                borderRadius: radius.row,
                borderWidth: 1,
                borderColor: color.line,
                padding: 14,
                gap: 12,
              }}
            >
              {draft.lots.length > 1 && (
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Text variant="secondary" weight="semibold">
                    Purchase {index + 1}
                  </Text>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Remove purchase ${index + 1}`}
                    onPress={() => {
                      setDirty(true);
                      setDraft((prev) => ({ ...prev, lots: prev.lots.filter((l) => l.id !== lot.id) }));
                    }}
                    style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 8 }}
                  >
                    <Text variant="small" weight="semibold" tone="loss">
                      Remove
                    </Text>
                  </Pressable>
                </View>
              )}

              <View style={{ gap: 6 }}>
                <Text variant="secondary" weight="medium">
                  {draft.exposureKind === 'cfd' && draft.direction === 'short' ? 'Number of shares sold short' : 'Number of shares'}
                </Text>
                <TextInput
                  accessibilityLabel={`Purchase ${index + 1} number of shares`}
                  value={lot.shares}
                  onChangeText={(shares) => updateLot(lot.id, { shares, sharesConfirmed: null })}
                  keyboardType="numbers-and-punctuation"
                  placeholder="e.g. 10 or 2,5"
                  placeholderTextColor={color.inkMuted}
                  style={inputStyle(Boolean(lotErr.shares), true)}
                />
                {lotErr.sharesChoices ? (
                  <AmbiguousNumberChoices
                    raw={lot.shares}
                    choices={lotErr.sharesChoices}
                    onPick={(confirmed) => {
                      updateLot(lot.id, { sharesConfirmed: confirmed });
                      setErrors((prev) => ({
                        ...prev,
                        lots: { ...prev.lots, [lot.id]: { ...prev.lots[lot.id], shares: undefined, sharesChoices: undefined } },
                      }));
                    }}
                  />
                ) : lotErr.shares ? (
                  <Text variant="small" tone="loss">
                    {lotErr.shares}
                  </Text>
                ) : null}
              </View>

              <View style={{ gap: 6 }}>
                <Text variant="secondary" weight="medium">
                  Price paid per share ({draft.currency || 'currency'}, fees included)
                </Text>
                <TextInput
                  accessibilityLabel={`Purchase ${index + 1} price paid per share`}
                  value={lot.price}
                  onChangeText={(price) => updateLot(lot.id, { price, priceConfirmed: null })}
                  keyboardType="numbers-and-punctuation"
                  placeholder="e.g. 180.50 or 1.234,56"
                  placeholderTextColor={color.inkMuted}
                  style={inputStyle(Boolean(lotErr.price), true)}
                />
                {lotErr.priceChoices ? (
                  <AmbiguousNumberChoices
                    raw={lot.price}
                    choices={lotErr.priceChoices}
                    onPick={(confirmed) => {
                      updateLot(lot.id, { priceConfirmed: confirmed });
                      setErrors((prev) => ({
                        ...prev,
                        lots: { ...prev.lots, [lot.id]: { ...prev.lots[lot.id], price: undefined, priceChoices: undefined } },
                      }));
                    }}
                  />
                ) : lotErr.price ? (
                  <Text variant="small" tone="loss">
                    {lotErr.price}
                  </Text>
                ) : null}
              </View>

              <View style={{ gap: 6 }}>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <Text variant="secondary" weight="medium">
                    Purchase date (optional)
                  </Text>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Use today ${todayIso} for purchase ${index + 1}`}
                    onPress={() => updateLot(lot.id, { boughtOn: todayIso })}
                    style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 8 }}
                  >
                    <Text variant="small" weight="semibold" tone="accent">
                      Use today ({todayIso})
                    </Text>
                  </Pressable>
                </View>
                <TextInput
                  accessibilityLabel={`Purchase ${index + 1} purchase date YYYY-MM-DD`}
                  value={lot.boughtOn}
                  onChangeText={(boughtOn) => updateLot(lot.id, { boughtOn })}
                  keyboardType="numbers-and-punctuation"
                  placeholder="YYYY-MM-DD, e.g. 2025-08-14"
                  placeholderTextColor={color.inkMuted}
                  autoCorrect={false}
                  style={inputStyle(Boolean(lotErr.boughtOn), true)}
                />
                {lotErr.boughtOn && (
                  <Text variant="small" tone="loss">
                    {lotErr.boughtOn}
                  </Text>
                )}
              </View>
            </View>
          );
        })}

        <Pressable
          accessibilityRole="button"
          onPress={() => {
            setDirty(true);
            setDraft((prev) => ({ ...prev, lots: [...prev.lots, makeLotDraft()] }));
          }}
          style={({ pressed }) => ({
            minHeight: 46,
            borderRadius: radius.round,
            borderWidth: 1,
            borderColor: color.line,
            backgroundColor: color.surface,
            alignItems: 'center',
            justifyContent: 'center',
            paddingHorizontal: 16,
            opacity: pressed ? 0.75 : 1,
          })}
        >
          <Text variant="secondary" weight="semibold" tone="accent">
            + Add another purchase of this stock
          </Text>
        </Pressable>

        {lotTotals.valid >= 2 && lotTotals.shares > 0 && (
          <Text variant="small" tone="inkMuted">
            Combined: {number(lotTotals.shares, 4)} shares · weighted average{' '}
            {draft.currency.length === 3 ? money(lotTotals.cost / lotTotals.shares, draft.currency) : number(lotTotals.cost / lotTotals.shares, 2)}
          </Text>
        )}
      </View>

      {saveError && (
        <View
          accessibilityRole="alert"
          style={{
            backgroundColor: flagPalette.high.bg,
            borderRadius: radius.row,
            padding: 14,
            gap: 4,
          }}
        >
          <Text variant="secondary" weight="semibold" tone={flagPalette.high.fg}>
            Couldn’t save right now
          </Text>
          <Text variant="small" weight="regular" tone={flagPalette.high.fg}>
            {saveError} Everything you typed is still here on screen.
          </Text>
        </View>
      )}

      <Button
        label={saving ? 'Saving…' : isEditingExisting ? 'Save changes to holding' : 'Save holding'}
        disabled={saving}
        onPress={submit}
      />
    </View>
  );
}

function inputStyle(hasError: boolean, onSunken = false) {
  return {
    minHeight: 48,
    backgroundColor: onSunken ? color.surface : color.sunken,
    borderRadius: radius.control,
    borderWidth: 1,
    borderColor: hasError ? color.loss : color.line,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontFamily: font.regular,
    fontSize: 16,
    color: color.ink,
  } as const;
}
