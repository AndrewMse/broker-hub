import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, TextInput, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { NotAvailableError } from '@/api/errors';
import { useDataMode } from '@/api/mode';
import { useBookAccounts, useConnectionStatus } from '@/api/queries';
import type { BrokerId } from '@/api/types';
import { book, connections } from '@/book/current';
import { changeByHand, type HandChange } from '@/book/hand-change';
import { checkSplits } from '@/book/split-actions';
import type { BookAccount, BookHolding } from '@/book/types';
import type { Connected } from '@/brokers/types';
import { brokerInfo } from '@/brokers/info';
import { BrokerDisc } from '@/components/BrokerDisc';
import { Button } from '@/components/Button';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { FormPill } from '@/components/Pill';
import { SplitQuestionCard } from '@/components/SplitQuestionCard';
import { LoadError, Loading } from '@/components/States';
import { Text } from '@/components/Text';
import { dataDate, money, number, optionLabel, price as formatPrice } from '@/lib/format';
import { draftFromHolding, editProblem, localIsoDate, validateCashEntry, type HoldingDraft } from '@/logic/hand-account';
import type { ConfirmedNumber } from '@/logic/numbers';
import { color, flagPalette, font, radius, space } from '@/theme/tokens';
import { AmbiguousNumberChoices, CurrencyPicker, emptyHoldingDraft, HoldingEditor } from './HoldingEditor';

const isBrokerId = (value: string | undefined): value is BrokerId => value === 'xtb' || value === 'ibkr' || value === 'etoro';

/** Adding and editing an account by hand (`broker` route parameter). */
export function HandAccount() {
  const params = useLocalSearchParams<{ broker?: string }>();
  const brokerParam = Array.isArray(params.broker) ? params.broker[0] : params.broker;

  if (!isBrokerId(brokerParam)) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', padding: space.gutter, gap: 16 }}>
        <Text variant="title" align="center">
          Unknown broker
        </Text>
        <Button label="Back to Brokers" kind="secondary" onPress={() => router.replace('/(tabs)/brokers')} />
      </View>
    );
  }

  return <HandAccountLoader brokerId={brokerParam} />;
}

function HandAccountLoader({ brokerId }: { brokerId: BrokerId }) {
  const broker = brokerInfo[brokerId];
  const bookAccounts = useBookAccounts();

  if (bookAccounts.isPending) {
    return (
      <View style={{ flex: 1, paddingHorizontal: space.gutter, paddingTop: 12 }}>
        <Stack.Screen options={{ title: broker.shortName }} />
        <Loading />
      </View>
    );
  }

  if (bookAccounts.isError) {
    return (
      <View style={{ flex: 1, paddingHorizontal: space.gutter, paddingTop: 12 }}>
        <Stack.Screen options={{ title: broker.shortName }} />
        <LoadError what="your saved account" error={bookAccounts.error} onRetry={() => bookAccounts.refetch()} />
      </View>
    );
  }

  const existing = bookAccounts.data.find((a) => a.broker === brokerId) ?? null;
  // XTB can't be connected, so its account is always a typed one
  if (existing?.source === 'connected' && brokerId !== 'xtb') return <ConnectedAccount brokerId={brokerId} />;
  return <HandAccountScreen key={brokerId} brokerId={brokerId} account={existing} />;
}

/** An account that updates from the broker, opened here directly. Nothing on this screen changes it by itself. */
function ConnectedAccount({ brokerId }: { brokerId: Connected }) {
  const broker = brokerInfo[brokerId];
  const queryClient = useQueryClient();
  const status = useConnectionStatus(brokerId);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  // A restored copy has no key on this phone, so it may be typed from now on, if the owner says so
  async function typeFromNowOn() {
    setBusy(true);
    setFailed(false);
    try {
      if (!(await connections.status(brokerId)).connected) {
        await book.update(brokerId, (before) => (before?.source === 'connected' ? { account: { ...before, source: 'typed' } } : null));
      }
      await queryClient.invalidateQueries();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <ScrollView contentContainerStyle={{ paddingHorizontal: space.gutter, paddingTop: 12, paddingBottom: 40, gap: 16 }}>
      <Stack.Screen options={{ title: `${broker.shortName} account` }} />
      {status.isPending ? (
        <Loading />
      ) : status.isError ? (
        <LoadError what="your connection" error={status.error} onRetry={() => status.refetch()} />
      ) : status.data.connected ? (
        <>
          <Text variant="title" accessibilityRole="header">
            {broker.name} is connected
          </Text>
          <Text variant="secondary" tone="inkMuted">
            Its holdings and cash update by themselves, so they aren’t typed in here. To type them in yourself, choose Disconnect in Brokers and keep your holdings.
          </Text>
          <Button label="Open Brokers" onPress={() => router.replace('/(tabs)/brokers')} />
        </>
      ) : (
        <>
          <Text variant="title" accessibilityRole="header">
            {broker.name} needs connecting again
          </Text>
          <Text variant="secondary" tone="inkMuted">
            These holdings came from a saved copy, which never holds keys. Connect again to keep them up to date, or type them in yourself from now on.
          </Text>
          {failed && (
            <Text variant="secondary" tone="loss">
              Couldn’t change that account right now. Nothing was changed.
            </Text>
          )}
          <Button label="Connect again" onPress={() => router.replace(brokerId === 'ibkr' ? '/connect/ibkr' : '/connect/etoro')} />
          <Button label={busy ? 'Saving…' : 'Type it in from now on'} kind="secondary" disabled={busy} onPress={typeFromNowOn} />
        </>
      )}
    </ScrollView>
  );
}

function HandAccountScreen({ brokerId, account }: { brokerId: BrokerId; account: BookAccount | null }) {
  const insets = useSafeAreaInsets();
  const { fontScale } = useWindowDimensions();
  const stacked = fontScale >= 1.35;
  const queryClient = useQueryClient();
  const mode = useDataMode();
  const broker = brokerInfo[brokerId];
  const existing = account;
  // Shown from the saved account, so that a change made on another screen is here too
  const holdings = account?.holdings ?? [];
  const cash = account?.cash ?? [];
  const asOf = account?.asOf ?? localIsoDate(new Date());
  const [dismissedSplits, setDismissedSplits] = useState<Record<string, boolean>>({});

  const splitsQuery = useQuery({
    queryKey: [mode, 'pendingSplits', brokerId, holdings.map((h) => `${h.id}:${h.qty}`).join(',')],
    queryFn: () => checkSplits(brokerId),
    enabled: Boolean(account),
  });
  const activeSplits = (splitsQuery.data?.pending ?? []).filter((s) => !dismissedSplits[`${s.holding}:${s.date}`]);
  const awaitingSplitAnswer = activeSplits.length > 0;

  // Holding editor state
  const [editorDraft, setEditorDraft] = useState<HoldingDraft | null>(() =>
    !account || account.holdings.length === 0 ? emptyHoldingDraft(broker.accountCurrency) : null,
  );
  const [editingExistingHolding, setEditingExistingHolding] = useState(false);
  const [pendingHoldingEdit, setPendingHoldingEdit] = useState<BookHolding | null>(null);
  const [discardTarget, setDiscardTarget] = useState<'holding' | 'cash' | null>(null);
  const [deleteHoldingTarget, setDeleteHoldingTarget] = useState<BookHolding | null>(null);

  // Cash editor state
  const [cashEditorOpen, setCashEditorOpen] = useState(false);
  const [editingCashOriginalCurrency, setEditingCashOriginalCurrency] = useState<string | null>(null);
  const [cashCurrency, setCashCurrency] = useState<string>(broker.accountCurrency);
  const [cashAmount, setCashAmount] = useState<string>('');
  const [cashConfirmed, setCashConfirmed] = useState<ConfirmedNumber | null>(null);
  const [cashCurrencyError, setCashCurrencyError] = useState<string | undefined>();
  const [cashAmountError, setCashAmountError] = useState<string | undefined>();
  const [cashAmountChoices, setCashAmountChoices] = useState<[number, number] | undefined>();
  const [cashDirty, setCashDirty] = useState(false);
  const [pendingCashEdit, setPendingCashEdit] = useState<{ currency: string; amount: number } | null>(null);
  const [deleteCashTarget, setDeleteCashTarget] = useState<{ currency: string; amount: number } | null>(null);

  // Persistence state
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedBanner, setSavedBanner] = useState<string | null>(null);
  const saveLock = useRef(false);

  async function persist(change: HandChange, message: string): Promise<boolean> {
    if (saveLock.current) return false;
    saveLock.current = true;
    setSaving(true);
    setSaveError(null);
    setSavedBanner(null);
    const looked = splitsQuery.data?.complete === true && !awaitingSplitAnswer;
    const refused: { why?: 'connected' | 'gone' } = {};
    try {
      await book.update(brokerId, (before) => {
        const next = changeByHand(before, brokerId, change, { today: localIsoDate(new Date()), checked: looked ? holdings.map((h) => h.id) : null });
        if (typeof next !== 'string') return { account: next };
        refused.why = next;
        return null;
      });
      await queryClient.invalidateQueries();
      if (refused.why) {
        setSaveError(
          refused.why === 'connected'
            ? `This account now updates from ${broker.name}, so it can’t be changed by hand.`
            : 'That changed while you were editing it. Cancel and open it again.',
        );
        return false;
      }
      setSavedBanner(message);
      return true;
    } catch (err) {
      setSaveError(
        err instanceof NotAvailableError
          ? 'Saving to device storage isn’t available yet in this build.'
          : 'Couldn’t save your changes right now. Please try again.',
      );
      return false;
    } finally {
      setSaving(false);
      saveLock.current = false;
    }
  }

  async function applyHoldingSave(holding: BookHolding) {
    const ok = await persist(
      { kind: 'saveHolding', holding, editing: editingExistingHolding },
      editingExistingHolding ? `Updated ${holding.name}.` : `Saved ${holding.name}.`,
    );
    setPendingHoldingEdit(null);
    if (ok) {
      setEditorDraft(null);
      setEditingExistingHolding(false);
    }
  }

  function handleHoldingValidated(holding: BookHolding) {
    if (editingExistingHolding) {
      setPendingHoldingEdit(holding);
      return;
    }
    applyHoldingSave(holding);
  }

  async function confirmDeleteHolding() {
    if (!deleteHoldingTarget) return;
    const target = deleteHoldingTarget;
    const ok = await persist({ kind: 'removeHolding', id: target.id }, `Removed ${target.name}.`);
    if (ok) {
      setDeleteHoldingTarget(null);
      if (editorDraft?.id === target.id) {
        setEditorDraft(null);
        setEditingExistingHolding(false);
      }
    } else {
      setDeleteHoldingTarget(null);
    }
  }

  function openNewCash() {
    setSaveError(null);
    setCashEditorOpen(true);
    setEditingCashOriginalCurrency(null);
    setCashCurrency(broker.accountCurrency);
    setCashAmount('');
    setCashConfirmed(null);
    setCashCurrencyError(undefined);
    setCashAmountError(undefined);
    setCashAmountChoices(undefined);
    setCashDirty(false);
  }

  function openEditCash(entry: { currency: string; amount: number }) {
    setSaveError(null);
    setCashEditorOpen(true);
    setEditingCashOriginalCurrency(entry.currency);
    setCashCurrency(entry.currency);
    setCashAmount(String(entry.amount));
    // Saved as it is shown, so it isn't asked which number was meant
    setCashConfirmed({ forText: String(entry.amount), value: entry.amount });
    setCashCurrencyError(undefined);
    setCashAmountError(undefined);
    setCashAmountChoices(undefined);
    setCashDirty(false);
  }

  async function applyCashSave(entry: { currency: string; amount: number }) {
    const ok = await persist({ kind: 'saveCash', entry, replaces: editingCashOriginalCurrency }, `Saved ${money(entry.amount, entry.currency)} cash.`);
    setPendingCashEdit(null);
    if (ok) {
      setCashEditorOpen(false);
      setEditingCashOriginalCurrency(null);
    }
  }

  function submitCashForm() {
    const checked = validateCashEntry(cashCurrency, cashAmount, cashConfirmed);
    if (!checked.ok) {
      setCashCurrencyError(checked.currencyError);
      setCashAmountError(checked.amountError);
      setCashAmountChoices(checked.amountChoices);
      return;
    }
    setCashCurrencyError(undefined);
    setCashAmountError(undefined);
    setCashAmountChoices(undefined);

    const overwritesExisting =
      editingCashOriginalCurrency !== null || cash.some((c) => c.currency === checked.entry.currency);
    // Borrowed money is asked about, so that a stray minus sign isn't saved
    if (overwritesExisting || checked.entry.amount < 0) {
      setPendingCashEdit(checked.entry);
      return;
    }
    applyCashSave(checked.entry);
  }

  async function confirmDeleteCash() {
    if (!deleteCashTarget) return;
    const target = deleteCashTarget;
    const ok = await persist({ kind: 'removeCash', currency: target.currency }, `Removed ${target.currency} cash.`);
    if (ok) {
      setDeleteCashTarget(null);
      if (editingCashOriginalCurrency === target.currency) {
        setCashEditorOpen(false);
      }
    } else {
      setDeleteCashTarget(null);
    }
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Stack.Screen options={{ title: existing ? `${broker.shortName} account` : `Add ${broker.shortName}` }} />
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          paddingHorizontal: space.gutter,
          paddingTop: 12,
          paddingBottom: insets.bottom + 40,
          gap: space.xl,
        }}
      >
        <View
          style={{
            backgroundColor: color.surface,
            borderRadius: radius.panel,
            borderWidth: 1,
            borderColor: color.line,
            padding: 16,
            gap: 10,
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <BrokerDisc broker={broker} size={40} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text variant="body" weight="semibold">
                {broker.name}
              </Text>
              <Text variant="small" tone="inkMuted">
                {broker.taxedHere
                  ? 'Local broker · Tax is withheld at the broker'
                  : 'Foreign broker · Typed in by hand'}
              </Text>
            </View>
          </View>
          {existing && (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <Text variant="small" tone="inkMuted">
                Up to date on {dataDate(asOf)}
              </Text>
              <Pressable
                accessibilityRole="button"
                disabled={saving || awaitingSplitAnswer}
                onPress={() => persist({ kind: 'upToDate' }, `Marked ${broker.shortName} up to date today.`)}
                style={({ pressed }) => ({
                  minHeight: 44,
                  paddingHorizontal: 12,
                  borderRadius: radius.round,
                  backgroundColor: color.sunken,
                  borderWidth: 1,
                  borderColor: color.line,
                  justifyContent: 'center',
                  opacity: saving || awaitingSplitAnswer ? 0.45 : pressed ? 0.75 : 1,
                })}
              >
                <Text variant="small" weight="semibold" tone="accent">
                  Mark up to date today
                </Text>
              </Pressable>
            </View>
          )}
        </View>

        {activeSplits.length > 0 && (
          <View style={{ gap: space.m }}>
            <Text variant="secondary" weight="semibold">
              Confirm stock splits before editing
            </Text>
            {activeSplits.map((pending) => {
              const oldId = pending.holding;
              const match = holdings.find((h) => h.id === oldId);
              return (
                <SplitQuestionCard
                  key={`${pending.broker}:${pending.holding}:${pending.date}`}
                  pending={pending}
                  holding={match}
                  onApplied={async () => {
                    if (editorDraft && editorDraft.id === oldId) {
                      const refreshed = (await book.accounts()).find((a) => a.broker === brokerId);
                      const updated = refreshed?.holdings.find((h) => h.id.startsWith(oldId.replace(/~\d{4}-\d{2}-\d{2}$/, '')));
                      if (updated) setEditorDraft(draftFromHolding(updated));
                    }
                    await queryClient.invalidateQueries();
                  }}
                  onDismiss={() => setDismissedSplits((prev) => ({ ...prev, [`${pending.holding}:${pending.date}`]: true }))}
                />
              );
            })}
          </View>
        )}

        {savedBanner && (
          <View style={{ backgroundColor: '#DDF4F4', borderRadius: radius.row, padding: 12 }}>
            <Text variant="secondary" weight="medium" tone="gain">
              {savedBanner}
            </Text>
          </View>
        )}

        {saveError && !editorDraft && !cashEditorOpen && (
          <View style={{ backgroundColor: flagPalette.high.bg, borderRadius: radius.row, padding: 14 }}>
            <Text variant="secondary" tone={flagPalette.high.fg}>
              {saveError} Nothing was lost.
            </Text>
          </View>
        )}

        <>
            {/* Saved holdings list */}
            <View style={{ gap: space.m }}>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <Text variant="title" accessibilityRole="header">
                  Holdings ({holdings.length})
                </Text>
                {!editorDraft && !awaitingSplitAnswer && (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => {
                      setSaveError(null);
                      setEditingExistingHolding(false);
                      setEditorDraft(emptyHoldingDraft(broker.accountCurrency));
                    }}
                    style={({ pressed }) => ({
                      minHeight: 44,
                      paddingHorizontal: 14,
                      borderRadius: radius.round,
                      backgroundColor: color.accent,
                      justifyContent: 'center',
                      opacity: pressed ? 0.85 : 1,
                    })}
                  >
                    <Text variant="secondary" weight="semibold" tone="#FFFFFF">
                      + Add holding
                    </Text>
                  </Pressable>
                )}
              </View>

              {holdings.length === 0 && !editorDraft && (
                <View
                  style={{
                    backgroundColor: color.surface,
                    borderRadius: radius.panel,
                    borderWidth: 1,
                    borderColor: color.line,
                    padding: 16,
                    gap: 8,
                  }}
                >
                  <Text variant="secondary" tone="inkMuted">
                    No holdings added yet. Tap “+ Add holding” to search for a stock or type one in.
                  </Text>
                </View>
              )}

              {holdings.map((h) => (
                <SavedHoldingCard
                  key={h.id}
                  holding={h}
                  stacked={stacked}
                  disabled={saving || awaitingSplitAnswer}
                  onEdit={() => {
                    setSaveError(null);
                    setEditingExistingHolding(true);
                    setEditorDraft(draftFromHolding(h));
                  }}
                  onDelete={() => setDeleteHoldingTarget(h)}
                />
              ))}

              {editorDraft && !awaitingSplitAnswer && (
                <HoldingEditor
                  key={editorDraft.id + (editingExistingHolding ? ':edit' : ':new')}
                  broker={brokerId}
                  initialDraft={editorDraft}
                  isEditingExisting={editingExistingHolding}
                  saving={saving}
                  saveError={saveError}
                  onSave={handleHoldingValidated}
                  onCancel={(isDirty) => {
                    if (isDirty) {
                      setDiscardTarget('holding');
                      return;
                    }
                    setEditorDraft(null);
                    setEditingExistingHolding(false);
                    setSaveError(null);
                  }}
                />
              )}
            </View>

            {/* Cash in several currencies */}
            <View style={{ gap: space.m }}>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <View style={{ gap: 2 }}>
                  <Text variant="title" accessibilityRole="header">
                    Cash ({cash.length})
                  </Text>
                  <Text variant="small" weight="regular" tone="inkMuted">
                    Add uninvested cash in each currency you hold at {broker.shortName}.
                  </Text>
                </View>
                {!cashEditorOpen && (
                  <Pressable
                    accessibilityRole="button"
                    onPress={openNewCash}
                    style={({ pressed }) => ({
                      minHeight: 44,
                      paddingHorizontal: 14,
                      borderRadius: radius.round,
                      backgroundColor: color.surface,
                      borderWidth: 1,
                      borderColor: color.line,
                      justifyContent: 'center',
                      opacity: pressed ? 0.75 : 1,
                    })}
                  >
                    <Text variant="secondary" weight="semibold" tone="accent">
                      + Add cash
                    </Text>
                  </Pressable>
                )}
              </View>

              {cash.length === 0 && !cashEditorOpen && (
                <View
                  style={{
                    backgroundColor: color.surface,
                    borderRadius: radius.panel,
                    borderWidth: 1,
                    borderColor: color.line,
                    padding: 16,
                  }}
                >
                  <Text variant="secondary" tone="inkMuted">
                    No cash balances added yet.
                  </Text>
                </View>
              )}

              {cash.map((entry) => (
                <View
                  key={entry.currency}
                  style={{
                    backgroundColor: color.surface,
                    borderRadius: radius.row,
                    borderWidth: 1,
                    borderColor: color.line,
                    padding: 14,
                    gap: 10,
                  }}
                >
                  <View
                    style={{
                      flexDirection: stacked ? 'column' : 'row',
                      justifyContent: 'space-between',
                      alignItems: stacked ? 'flex-start' : 'center',
                      gap: 8,
                    }}
                  >
                    <View style={{ gap: 2 }}>
                      <Text variant="body" weight="semibold">
                        {money(entry.amount, entry.currency)}
                      </Text>
                      <Text variant="small" tone="inkMuted">
                        {entry.currency} cash
                      </Text>
                    </View>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                      <SmallRowButton label="Edit" onPress={() => openEditCash(entry)} disabled={saving} />
                      <SmallRowButton label="Delete" danger onPress={() => setDeleteCashTarget(entry)} disabled={saving} />
                    </View>
                  </View>
                </View>
              ))}

              {cashEditorOpen && (
                <View
                  style={{
                    backgroundColor: color.surface,
                    borderRadius: radius.panel,
                    borderWidth: 1,
                    borderColor: color.accentMid,
                    padding: 16,
                    gap: 14,
                  }}
                >
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                    <Text variant="body" weight="semibold">
                      {editingCashOriginalCurrency ? `Edit ${editingCashOriginalCurrency} cash` : 'Add cash balance'}
                    </Text>
                    <Pressable
                      accessibilityRole="button"
                      disabled={saving}
                      onPress={() => {
                        if (cashDirty) {
                          setDiscardTarget('cash');
                          return;
                        }
                        setCashEditorOpen(false);
                        setSaveError(null);
                      }}
                      style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 10 }}
                    >
                      <Text variant="secondary" tone="inkMuted">
                        Cancel
                      </Text>
                    </Pressable>
                  </View>

                  <CurrencyPicker
                    value={cashCurrency}
                    onChange={(code) => {
                      setCashDirty(true);
                      setCashCurrency(code);
                      setCashCurrencyError(undefined);
                    }}
                    error={cashCurrencyError}
                  />

                  <View style={{ gap: 6 }}>
                    <Text variant="secondary" weight="semibold">
                      Cash amount ({cashCurrency || 'currency'})
                    </Text>
                    <TextInput
                      accessibilityLabel="Cash amount"
                      value={cashAmount}
                      onChangeText={(val) => {
                        setCashDirty(true);
                        setCashAmount(val);
                        setCashConfirmed(null);
                      }}
                      keyboardType="numbers-and-punctuation"
                      placeholder="e.g. 900 or 1.234,56"
                      placeholderTextColor={color.inkMuted}
                      style={{
                        minHeight: 48,
                        backgroundColor: color.sunken,
                        borderRadius: radius.control,
                        borderWidth: 1,
                        borderColor: cashAmountError ? color.loss : color.line,
                        paddingHorizontal: 14,
                        paddingVertical: 12,
                        fontFamily: font.regular,
                        fontSize: 16,
                        color: color.ink,
                      }}
                    />
                    {cashAmountChoices ? (
                      <AmbiguousNumberChoices
                        raw={cashAmount}
                        choices={cashAmountChoices}
                        onPick={(confirmed) => {
                          setCashConfirmed(confirmed);
                          setCashAmountError(undefined);
                          setCashAmountChoices(undefined);
                        }}
                      />
                    ) : cashAmountError ? (
                      <Text variant="small" tone="loss">
                        {cashAmountError}
                      </Text>
                    ) : null}
                  </View>

                  {saveError && (
                    <View style={{ backgroundColor: flagPalette.high.bg, borderRadius: radius.row, padding: 12 }}>
                      <Text variant="small" tone={flagPalette.high.fg}>
                        {saveError} Your typed cash figure is still here.
                      </Text>
                    </View>
                  )}

                  <Button
                    label={saving ? 'Saving…' : editingCashOriginalCurrency ? 'Save cash changes' : 'Save cash'}
                    disabled={saving}
                    onPress={submitCashForm}
                  />
                </View>
              )}
            </View>

            {(holdings.length > 0 || cash.length > 0) && !editorDraft && !cashEditorOpen && (
              <Button
                label="Done"
                kind="secondary"
                onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)/brokers'))}
              />
            )}
          </>
      </ScrollView>

      {/* Confirm editing an existing holding */}
      <ConfirmDialog
        visible={pendingHoldingEdit !== null}
        title={pendingHoldingEdit ? `Save changes to ${pendingHoldingEdit.name}?` : ''}
        message={
          pendingHoldingEdit
            ? `This replaces your saved ${pendingHoldingEdit.name} entry (${number(Math.abs(pendingHoldingEdit.qty), 4)} shares across ${pendingHoldingEdit.lots.length} ${pendingHoldingEdit.lots.length === 1 ? 'purchase' : 'purchases'}).`
            : ''
        }
        busy={saving}
        onCancel={() => setPendingHoldingEdit(null)}
        cancelLabel="Keep editing"
        choices={[
          {
            label: 'Save changes',
            tone: 'primary',
            onPress: () => pendingHoldingEdit && applyHoldingSave(pendingHoldingEdit),
          },
        ]}
      />

      {/* Confirm deleting a holding */}
      <ConfirmDialog
        visible={deleteHoldingTarget !== null}
        title={deleteHoldingTarget ? `Delete ${deleteHoldingTarget.name}?` : ''}
        message={
          deleteHoldingTarget
            ? `This removes ${deleteHoldingTarget.name} from your ${broker.name} account.`
            : ''
        }
        busy={saving}
        onCancel={() => setDeleteHoldingTarget(null)}
        choices={[
          {
            label: 'Delete holding',
            tone: 'danger',
            onPress: confirmDeleteHolding,
          },
        ]}
      />

      {/* Confirm overwriting an existing cash balance */}
      <ConfirmDialog
        visible={pendingCashEdit !== null}
        title={
          pendingCashEdit ? (pendingCashEdit.amount < 0 ? `Save borrowed ${pendingCashEdit.currency}?` : `Save ${pendingCashEdit.currency} cash balance?`) : ''
        }
        message={
          pendingCashEdit
            ? pendingCashEdit.amount < 0
              ? `This is borrowed money: you owe ${broker.name} ${money(-pendingCashEdit.amount, pendingCashEdit.currency)}. It makes your total smaller.`
              : `This sets your ${pendingCashEdit.currency} cash at ${broker.name} to ${money(pendingCashEdit.amount, pendingCashEdit.currency)}.`
            : ''
        }
        busy={saving}
        onCancel={() => setPendingCashEdit(null)}
        cancelLabel="Keep editing"
        choices={[
          {
            label: 'Save cash balance',
            tone: 'primary',
            onPress: () => pendingCashEdit && applyCashSave(pendingCashEdit),
          },
        ]}
      />

      {/* Confirm deleting a cash balance */}
      <ConfirmDialog
        visible={deleteCashTarget !== null}
        title={deleteCashTarget ? `Delete ${deleteCashTarget.currency} cash?` : ''}
        message={
          deleteCashTarget
            ? `This removes ${money(deleteCashTarget.amount, deleteCashTarget.currency)} from your ${broker.name} account.`
            : ''
        }
        busy={saving}
        onCancel={() => setDeleteCashTarget(null)}
        choices={[
          {
            label: 'Delete cash',
            tone: 'danger',
            onPress: confirmDeleteCash,
          },
        ]}
      />

      {/* Confirm discarding unsaved form edits */}
      <ConfirmDialog
        visible={discardTarget !== null}
        title="Discard unsaved changes?"
        message="What you typed in this form hasn’t been saved yet."
        onCancel={() => setDiscardTarget(null)}
        cancelLabel="Keep editing"
        choices={[
          {
            label: 'Discard changes',
            tone: 'danger',
            onPress: () => {
              if (discardTarget === 'holding') {
                setEditorDraft(null);
                setEditingExistingHolding(false);
              } else if (discardTarget === 'cash') {
                setCashEditorOpen(false);
              }
              setSaveError(null);
              setDiscardTarget(null);
            },
          },
        ]}
      />
    </KeyboardAvoidingView>
  );
}

function SavedHoldingCard({
  holding: h,
  stacked,
  disabled,
  onEdit,
  onDelete,
}: {
  holding: BookHolding;
  stacked: boolean;
  disabled: boolean;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const isOption = h.form === 'option' && h.option !== null;
  const isShort = h.qty < 0;
  const problem = editProblem(h, localIsoDate(new Date()));
  const qtyText = isOption
    ? `${isShort ? 'Short' : 'Long'} ${Math.abs(h.qty)} × ${optionLabel({ right: h.option!.kind, strike: h.option!.strike, expiry: h.option!.expiry }, h.currency)}`
    : `${isShort ? 'Sold short ' : ''}${number(Math.abs(h.qty), 4)} ${h.form === 'crypto' ? 'coins' : 'shares'}`;

  return (
    <View
      style={{
        backgroundColor: color.surface,
        borderRadius: radius.row,
        borderWidth: 1,
        borderColor: color.line,
        padding: 14,
        gap: 10,
      }}
    >
      <View
        style={{
          flexDirection: stacked ? 'column' : 'row',
          justifyContent: 'space-between',
          alignItems: stacked ? 'flex-start' : 'center',
          gap: 10,
        }}
      >
        <View style={{ flex: 1, gap: 4 }}>
          <Text variant="body" weight="semibold" numberOfLines={2}>
            {h.name}
          </Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
            {h.code && (
              <Text variant="small" weight="semibold" tone="inkMuted">
                {h.code}
              </Text>
            )}
            <Text variant="small" tone="inkMuted">
              {qtyText} · {h.currency}
            </Text>
            <FormPill form={h.form} />
          </View>
          {h.form === 'cfd' && h.moneyIn !== null && (
            <Text variant="small" tone="inkMuted">
              Money put in: {money(h.moneyIn, h.currency)}
            </Text>
          )}
          {h.stated === null && (
            <Text variant="small" tone="loss">
              Saved without a live price
            </Text>
          )}
        </View>

        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {!problem && <SmallRowButton label="Edit" onPress={onEdit} disabled={disabled} />}
          <SmallRowButton label="Delete" danger onPress={onDelete} disabled={disabled} />
        </View>
      </View>

      {problem && (
        <Text variant="small" weight="regular" tone="inkMuted">
          {problem} You can only remove it.
        </Text>
      )}

      {h.lots.length > 0 && (
        <View style={{ borderTopWidth: 1, borderTopColor: color.line, paddingTop: 8, gap: 4 }}>
          {h.lots.map((lot, i) => (
            <Text key={i} variant="small" weight="regular" tone="inkMuted">
              {number(Math.abs(lot.qty), 4)} @ {formatPrice(lot.price, h.currency)}
              {lot.boughtOn ? ` · bought ${dataDate(lot.boughtOn)}` : ' · date not recorded'}
            </Text>
          ))}
        </View>
      )}
    </View>
  );
}

function SmallRowButton({
  label,
  onPress,
  danger = false,
  disabled = false,
}: {
  label: string;
  onPress: () => void;
  danger?: boolean;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 44,
        minWidth: 68,
        paddingHorizontal: 14,
        borderRadius: radius.round,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: danger ? flagPalette.high.bg : color.sunken,
        borderWidth: 1,
        borderColor: danger ? 'rgba(194, 58, 77, 0.25)' : color.line,
        opacity: disabled ? 0.45 : pressed ? 0.75 : 1,
      })}
    >
      <Text variant="small" weight="semibold" tone={danger ? flagPalette.high.fg : 'ink'}>
        {label}
      </Text>
    </Pressable>
  );
}
