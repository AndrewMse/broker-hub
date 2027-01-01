import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { NotAvailableError } from '@/api/errors';
import { useDataMode } from '@/api/mode';
import { useBrokerAccounts, useConnectionStatus } from '@/api/queries';
import type { Broker, BrokerAccount, BrokerId, Currency } from '@/api/types';
import { book, connections } from '@/book/current';
import { brokerInfo } from '@/brokers/info';
import type { Connected, ConnectProblem } from '@/brokers/types';
import { BrokerDisc } from '@/components/BrokerDisc';
import { Button } from '@/components/Button';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { Icon } from '@/components/Icon';
import { ScreenHeader } from '@/components/ScreenHeader';
import { LoadError, Loading } from '@/components/States';
import { Text } from '@/components/Text';
import { dataDate, money, moneyOrUnknown } from '@/lib/format';
import { describeConnectProblem } from '@/logic/connect-problems';
import { calendarDaysOld, isBrokerDataStale, leftOutText, subtotalOf } from '@/logic/overview';
import { useSettings } from '@/state/settings';
import { color, flagPalette, radius, space } from '@/theme/tokens';

const allBrokerIds: BrokerId[] = ['ibkr', 'etoro', 'xtb'];
const isConnectable = (id: BrokerId): id is Connected => id === 'ibkr' || id === 'etoro';

const matrix: { label: string; has: (b: Broker) => boolean }[] = [
  { label: 'Shares', has: (b) => b.forms.includes('share') },
  { label: 'ETFs', has: (b) => b.forms.includes('etf') },
  { label: 'CFDs', has: (b) => b.forms.includes('cfd') },
  { label: 'Options', has: (b) => b.forms.includes('option') },
  { label: 'Futures', has: (b) => b.forms.includes('future') },
  { label: 'Forex spot', has: (b) => b.forms.includes('spot') },
  { label: 'Crypto', has: (b) => b.forms.includes('crypto') },
  { label: 'Bonds', has: (b) => b.forms.includes('bond') },
  { label: 'Fractional shares', has: (b) => b.features.includes('fractional') },
  { label: 'Short selling', has: (b) => b.features.includes('shorting') },
  { label: 'Margin', has: (b) => b.features.includes('margin') },
  { label: 'Copy trading', has: (b) => b.features.includes('copyTrading') },
];

export default function Brokers() {
  const insets = useSafeAreaInsets();
  const { fontScale } = useWindowDimensions();
  const stacked = fontScale >= 1.35;
  const { currency } = useSettings();
  const mode = useDataMode();
  const queryClient = useQueryClient();

  const accounts = useBrokerAccounts();
  const ibkrStatus = useConnectionStatus('ibkr');
  const etoroStatus = useConnectionStatus('etoro');

  const [updating, setUpdating] = useState<Record<string, boolean>>({});
  const [localProblems, setLocalProblems] = useState<Partial<Record<Connected, ConnectProblem | null>>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [pullRefreshing, setPullRefreshing] = useState(false);
  const [disconnectTarget, setDisconnectTarget] = useState<Broker | null>(null);
  const [removeTypedTarget, setRemoveTypedTarget] = useState<Broker | null>(null);
  const [dialogBusy, setDialogBusy] = useState(false);

  const actionLocks = useRef<Record<string, boolean>>({});

  const list = accounts.data ?? [];
  const realList = mode === 'sample' ? [] : list;
  const foreignAccounts = list.filter((a) => !a.broker.taxedHere);
  const localAccounts = list.filter((a) => a.broker.taxedHere);
  const addedIds = new Set<BrokerId>(realList.map((a) => a.broker.id));
  const addableBrokers = allBrokerIds.filter((id) => !addedIds.has(id)).map((id) => brokerInfo[id]);

  const connectionReadyFor = (id: BrokerId): boolean => {
    if (!isConnectable(id)) return false;
    const status = id === 'ibkr' ? ibkrStatus.data : etoroStatus.data;
    return status ? status.connected : true;
  };

  const problemFor = (id: BrokerId): ConnectProblem | null => {
    if (!isConnectable(id) || !connectionReadyFor(id)) return null;
    if (id in localProblems) return localProblems[id] ?? null;
    return (id === 'ibkr' ? ibkrStatus.data?.problem : etoroStatus.data?.problem) ?? null;
  };

  async function convertRestoredToTyped(id: Connected) {
    if (actionLocks.current[id]) return;
    actionLocks.current[id] = true;
    try {
      // Only a restored copy, which has no key here: a connected account stays connected
      if (!(await connections.status(id)).connected) {
        await book.update(id, (before) => (before?.source === 'connected' ? { account: { ...before, source: 'typed' } } : null));
        await accounts.refetch();
      }
      router.push({ pathname: '/account/[broker]', params: { broker: id } });
    } catch {
      setNotice('Couldn’t open that account for editing right now.');
    } finally {
      actionLocks.current[id] = false;
    }
  }

  async function handleUpdate(id: Connected) {
    if (actionLocks.current[id]) return;
    actionLocks.current[id] = true;
    setUpdating((u) => ({ ...u, [id]: true }));
    setNotice(null);
    try {
      const outcome = await connections.refresh(id);
      setLocalProblems((prev) => ({ ...prev, [id]: outcome.ok ? null : outcome.problem }));
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: [mode, 'connection', id] }),
        accounts.refetch(),
      ]);
    } catch (err) {
      if (err instanceof NotAvailableError) {
        setNotice('Live broker updates aren’t available yet in this build.');
      } else {
        setNotice('Couldn’t save the update on this phone. Your last figures are still here. Try again.');
      }
    } finally {
      setUpdating((u) => ({ ...u, [id]: false }));
      actionLocks.current[id] = false;
    }
  }

  async function handlePullRefresh() {
    if (actionLocks.current.pull) return;
    actionLocks.current.pull = true;
    setPullRefreshing(true);
    try {
      if (mode === 'real') {
        for (const a of realList) {
          if (a.source === 'connected' && isConnectable(a.broker.id) && connectionReadyFor(a.broker.id)) {
            await handleUpdate(a.broker.id);
          }
        }
      }
      await accounts.refetch();
    } finally {
      setPullRefreshing(false);
      actionLocks.current.pull = false;
    }
  }

  async function confirmDisconnect(removeHoldings: boolean) {
    if (!disconnectTarget || !isConnectable(disconnectTarget.id) || dialogBusy) return;
    const brokerId = disconnectTarget.id;
    setDialogBusy(true);
    setNotice(null);
    try {
      await connections.disconnect(brokerId, removeHoldings);
      setLocalProblems((prev) => ({ ...prev, [brokerId]: null }));
      setDisconnectTarget(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: [mode, 'connection', brokerId] }),
        accounts.refetch(),
      ]);
    } catch (err) {
      setDisconnectTarget(null);
      setNotice(err instanceof NotAvailableError ? err.message : 'Couldn’t disconnect right now. Nothing was changed.');
    } finally {
      setDialogBusy(false);
    }
  }

  async function confirmRemoveTyped() {
    if (!removeTypedTarget || dialogBusy) return;
    setDialogBusy(true);
    setNotice(null);
    try {
      await book.remove(removeTypedTarget.id);
      setRemoveTypedTarget(null);
      await accounts.refetch();
    } catch (err) {
      setRemoveTypedTarget(null);
      setNotice(err instanceof NotAvailableError ? err.message : 'Couldn’t remove that account right now. Nothing was lost.');
    } finally {
      setDialogBusy(false);
    }
  }

  const tradesMissing = (id: BrokerId) =>
    isConnectable(id) && Boolean((id === 'ibkr' ? ibkrStatus.data : etoroStatus.data)?.tradesIncomplete);

  const now = new Date();
  const comparisonBrokers = allBrokerIds.map((id) => brokerInfo[id]);

  return (
    <ScrollView
      contentContainerStyle={{ paddingTop: insets.top + 8, paddingHorizontal: space.gutter, paddingBottom: 36, gap: space.xl }}
      refreshControl={
        <RefreshControl refreshing={pullRefreshing || accounts.isRefetching} onRefresh={handlePullRefresh} tintColor={color.accent} />
      }
    >
      <ScreenHeader title="Brokers" />

      {notice && (
        <View style={{ backgroundColor: flagPalette.warn.bg, borderRadius: radius.row, padding: 14 }}>
          <Text variant="secondary" tone={flagPalette.warn.fg}>
            {notice}
          </Text>
        </View>
      )}

      {mode === 'sample' && (
        <View
          style={{
            backgroundColor: color.surface,
            borderRadius: radius.panel,
            borderWidth: 1,
            borderColor: color.accentMid,
            padding: 16,
            gap: 6,
          }}
        >
          <Text variant="body" weight="semibold">
            Sample accounts
          </Text>
          <Text variant="secondary" tone="inkMuted">
            The cards below show sample figures. Choose a broker under “Add an account” to connect or type in your own portfolio.
          </Text>
        </View>
      )}

      {accounts.isPending && <Loading />}
      {accounts.isError && <LoadError what="your brokers" error={accounts.error} onRetry={() => accounts.refetch()} />}

      {!accounts.isPending && !accounts.isError && (
        <>
          <BrokerGroupSection
            title="Foreign brokers"
            subtitle="You declare the tax yourself"
            accounts={foreignAccounts}
            currency={currency}
            stacked={stacked}
            now={now}
            updating={updating}
            connectionReadyFor={connectionReadyFor}
            problemFor={problemFor}
            tradesMissing={tradesMissing}
            onUpdate={handleUpdate}
            onConvertRestoredToTyped={convertRestoredToTyped}
            onDisconnect={setDisconnectTarget}
            onRemoveTyped={setRemoveTypedTarget}
          />

          <BrokerGroupSection
            title="Local brokers"
            subtitle="Tax is withheld at the broker"
            accounts={localAccounts}
            currency={currency}
            stacked={stacked}
            now={now}
            updating={updating}
            connectionReadyFor={connectionReadyFor}
            problemFor={problemFor}
            tradesMissing={tradesMissing}
            onUpdate={handleUpdate}
            onConvertRestoredToTyped={convertRestoredToTyped}
            onDisconnect={setDisconnectTarget}
            onRemoveTyped={setRemoveTypedTarget}
          />

          {addableBrokers.length > 0 && (
            <View style={{ gap: space.m }}>
              <View style={{ gap: 2 }}>
                <Text variant="title" accessibilityRole="header">
                  Add an account
                </Text>
                <Text variant="secondary" tone="inkMuted">
                  Connect read-only or type in your holdings by hand.
                </Text>
              </View>

              {addableBrokers.map((b) => (
                <AddAccountCard key={b.id} broker={b} stacked={stacked} />
              ))}
            </View>
          )}

          <View style={{ gap: space.m }}>
            <Text variant="title" accessibilityRole="header">
              What each broker offers
            </Text>
            <ComparisonMatrix brokers={comparisonBrokers} stacked={stacked} />
          </View>
        </>
      )}

      <ConfirmDialog
        visible={disconnectTarget !== null}
        title={disconnectTarget ? `Disconnect ${disconnectTarget.name}?` : ''}
        message="This deletes the saved key from your phone’s Keychain. Do you want to keep your holdings on this phone (so you can edit them by hand or reconnect later), or remove the holdings too?"
        busy={dialogBusy}
        onCancel={() => setDisconnectTarget(null)}
        choices={[
          {
            label: 'Disconnect and keep holdings',
            tone: 'primary',
            onPress: () => confirmDisconnect(false),
          },
          {
            label: 'Disconnect and remove holdings',
            tone: 'danger',
            onPress: () => confirmDisconnect(true),
          },
        ]}
      />

      <ConfirmDialog
        visible={removeTypedTarget !== null}
        title={removeTypedTarget ? `Remove ${removeTypedTarget.name}?` : ''}
        message="This removes the typed-in holdings and cash for this broker from your phone."
        busy={dialogBusy}
        onCancel={() => setRemoveTypedTarget(null)}
        choices={[
          {
            label: 'Remove account',
            tone: 'danger',
            onPress: confirmRemoveTyped,
          },
        ]}
      />
    </ScrollView>
  );
}

function BrokerGroupSection({
  title,
  subtitle,
  accounts,
  currency,
  stacked,
  now,
  updating,
  connectionReadyFor,
  problemFor,
  tradesMissing,
  onUpdate,
  onConvertRestoredToTyped,
  onDisconnect,
  onRemoveTyped,
}: {
  title: string;
  subtitle: string;
  accounts: BrokerAccount[];
  currency: Currency;
  stacked: boolean;
  now: Date;
  updating: Record<string, boolean>;
  connectionReadyFor: (id: BrokerId) => boolean;
  problemFor: (id: BrokerId) => ConnectProblem | null;
  tradesMissing: (id: BrokerId) => boolean;
  onUpdate: (id: Connected) => void;
  onConvertRestoredToTyped: (id: Connected) => void;
  onDisconnect: (broker: Broker) => void;
  onRemoveTyped: (broker: Broker) => void;
}) {
  const hasAccounts = accounts.length > 0;
  const subtotalBase = hasAccounts ? subtotalOf(accounts) : null;
  const missing = (of: 'holdings' | 'cash') => accounts.reduce((n, a) => n + (a.baseLeftOut?.[of] ?? 0), 0);
  const notCounted = leftOutText(missing('holdings'), missing('cash'));

  return (
    <View style={{ gap: space.m }}>
      <View
        style={{
          flexDirection: stacked ? 'column' : 'row',
          justifyContent: 'space-between',
          alignItems: stacked ? 'flex-start' : 'baseline',
          gap: 6,
        }}
      >
        <View style={{ gap: 2, flexShrink: 1 }}>
          <Text variant="title" accessibilityRole="header">
            {title}
          </Text>
          <Text variant="small" weight="regular" tone="inkMuted">
            {subtitle}
          </Text>
        </View>
        {hasAccounts && <Text variant="title">{moneyOrUnknown(subtotalBase, currency)}</Text>}
      </View>
      {notCounted !== '' && (
        <Text variant="small" weight="regular" tone="loss">
          Not in this subtotal: {notCounted}.
        </Text>
      )}

      {!hasAccounts ? (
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
            No account added in this group yet.
          </Text>
        </View>
      ) : (
        <View style={{ gap: space.m }}>
          {accounts.map((a) => (
            <BrokerAccountCard
              key={a.broker.id}
              account={a}
              displayCurrency={currency}
              stacked={stacked}
              now={now}
              isUpdating={Boolean(updating[a.broker.id])}
              connectionReady={connectionReadyFor(a.broker.id)}
              problem={problemFor(a.broker.id)}
              tradesMissing={tradesMissing(a.broker.id)}
              onUpdate={onUpdate}
              onConvertRestoredToTyped={onConvertRestoredToTyped}
              onDisconnect={onDisconnect}
              onRemoveTyped={onRemoveTyped}
            />
          ))}
        </View>
      )}
    </View>
  );
}

function BrokerAccountCard({
  account: a,
  displayCurrency,
  stacked,
  now,
  isUpdating,
  connectionReady,
  problem,
  tradesMissing,
  onUpdate,
  onConvertRestoredToTyped,
  onDisconnect,
  onRemoveTyped,
}: {
  account: BrokerAccount;
  displayCurrency: Currency;
  stacked: boolean;
  now: Date;
  isUpdating: boolean;
  connectionReady: boolean;
  problem: ConnectProblem | null;
  tradesMissing: boolean;
  onUpdate: (id: Connected) => void;
  onConvertRestoredToTyped: (id: Connected) => void;
  onDisconnect: (broker: Broker) => void;
  onRemoveTyped: (broker: Broker) => void;
}) {
  const brokerId = a.broker.id;
  const stale = isBrokerDataStale(a, now);
  const ageDays = calendarDaysOld(a.asOf, now);
  const connectable = isConnectable(brokerId);
  const restoredNeedsKey = a.source === 'connected' && connectable && !connectionReady;
  const problemInfo = connectable && !restoredNeedsKey && problem ? describeConnectProblem(brokerId, problem) : null;

  const sourceLine =
    a.source === 'sample'
      ? `Sample · ${dataDate(a.asOf)}`
      : restoredNeedsKey
        ? `Restored copy · Data from ${dataDate(a.asOf)}`
        : `${a.source === 'typed' ? 'Typed in' : 'Connected'} · Data from ${dataDate(a.asOf)}`;

  const openSetup = () => {
    if (a.broker.id === 'ibkr') router.push('/connect/ibkr');
    else if (a.broker.id === 'etoro') router.push('/connect/etoro');
  };

  const openTypedEdit = () => {
    router.push({ pathname: '/account/[broker]', params: { broker: a.broker.id } });
  };

  return (
    <View
      style={{
        backgroundColor: color.surface,
        borderRadius: radius.panel,
        borderWidth: 1,
        borderColor: problemInfo ? color.loss : stale ? flagPalette.warn.dot : color.line,
        padding: 18,
        gap: 16,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <BrokerDisc broker={a.broker} size={40} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="body" weight="semibold">
            {a.broker.name}
          </Text>
          <Text
            variant="small"
            tone={a.source === 'sample' ? 'inkMuted' : restoredNeedsKey || stale ? flagPalette.warn.fg : 'gain'}
          >
            {sourceLine}
          </Text>
        </View>
      </View>

      {restoredNeedsKey && (
        <View style={{ backgroundColor: flagPalette.warn.bg, borderRadius: radius.control, padding: 14, gap: 6 }}>
          <Text variant="secondary" weight="semibold" tone={flagPalette.warn.fg}>
            Connect again to update
          </Text>
          <Text variant="small" weight="regular" tone={flagPalette.warn.fg}>
            Backup copies leave out keys for safety, so this phone doesn’t have a saved key for {a.broker.name} yet.
          </Text>
        </View>
      )}

      {stale && (
        <View style={{ backgroundColor: flagPalette.warn.bg, borderRadius: radius.control, padding: 12, gap: 2 }}>
          <Text variant="small" weight="semibold" tone={flagPalette.warn.fg}>
            Data is {ageDays} days old
          </Text>
          <Text variant="small" weight="regular" tone={flagPalette.warn.fg}>
            {a.source === 'typed'
              ? 'Open Edit to check that your shares and cash are still up to date.'
              : 'Tap Update below to load your latest figures.'}
          </Text>
        </View>
      )}

      {problemInfo && (
        <View
          style={{
            backgroundColor: flagPalette.high.bg,
            borderRadius: radius.control,
            padding: 14,
            gap: 10,
          }}
        >
          <View style={{ gap: 4 }}>
            <Text variant="secondary" weight="semibold" tone={flagPalette.high.fg}>
              Last update failed: {problemInfo.title}
            </Text>
            <Text variant="small" weight="regular" tone={flagPalette.high.fg}>
              {problemInfo.nextStep}
            </Text>
          </View>
          {problemInfo.needsSetup && <Pressable
            accessibilityRole="button"
            onPress={openSetup}
            style={({ pressed }) => ({
              minHeight: 44,
              alignSelf: 'flex-start',
              justifyContent: 'center',
              paddingHorizontal: 14,
              borderRadius: radius.round,
              backgroundColor: color.surface,
              borderWidth: 1,
              borderColor: 'rgba(194, 58, 77, 0.3)',
              opacity: pressed ? 0.8 : 1,
            })}
          >
            <Text variant="secondary" weight="semibold" tone={flagPalette.high.fg}>
              {a.broker.id === 'ibkr' ? 'Enter a new token' : 'Enter a new key'}
            </Text>
          </Pressable>}
        </View>
      )}

      {tradesMissing && connectionReady && (
        <View style={{ backgroundColor: flagPalette.warn.bg, borderRadius: radius.control, padding: 12, gap: 2 }}>
          <Text variant="small" weight="semibold" tone={flagPalette.warn.fg}>
            Your list of past trades isn’t complete
          </Text>
          <Text variant="small" weight="regular" tone={flagPalette.warn.fg}>
            There were too many closed trades to read them all. What you hold and your cash are complete.
          </Text>
        </View>
      )}

      <View style={{ gap: 2 }}>
        <Text variant="value" numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>
          {moneyOrUnknown(a.value, a.currency)}
        </Text>
        {a.currency !== displayCurrency && a.valueBase !== null && (
          <Text variant="secondary" tone="inkMuted">
            About {money(a.valueBase, displayCurrency)}
            {(a.baseLeftOut?.holdings ?? 0) > a.leftOut || (a.baseLeftOut?.cash ?? 0) > (a.cashLeftOut ?? 0) ? ', without what has no exchange rate' : ''}
          </Text>
        )}
        {a.leftOut > 0 && (
          <Text variant="secondary" tone="loss">
            {a.leftOut === 1 ? '1 holding without a known value isn’t counted.' : `${a.leftOut} holdings without a known value aren’t counted.`}
          </Text>
        )}
        {!!a.cashLeftOut && (
          <Text variant="secondary" tone="loss">
            {a.cashLeftOut === 1 ? '1 cash balance without an exchange rate isn’t counted.' : `${a.cashLeftOut} cash balances without an exchange rate aren’t counted.`}
          </Text>
        )}
      </View>

      <View style={{ flexDirection: stacked ? 'column' : 'row', gap: 8 }}>
        <StatBox label="Holdings" value={String(a.holdingsCount)} />
        <StatBox label="Cash" value={moneyOrUnknown(a.cash, a.currency, { decimals: 0 })} />
      </View>

      {a.source === 'connected' && connectable && restoredNeedsKey && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
          <ActionChip label="Connect again" primary onPress={openSetup} />
          <ActionChip label="Edit by hand" onPress={() => onConvertRestoredToTyped(brokerId)} />
          <ActionChip label="Remove" danger onPress={() => onRemoveTyped(a.broker)} />
        </View>
      )}

      {a.source === 'connected' && connectable && !restoredNeedsKey && (
        <View style={{ gap: 10 }}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
            <ActionChip
              label={isUpdating ? 'Updating…' : 'Update'}
              primary
              disabled={isUpdating}
              onPress={() => onUpdate(brokerId)}
            />
            <ActionChip
              label={brokerId === 'ibkr' ? 'New token' : 'New key'}
              onPress={openSetup}
              disabled={isUpdating}
            />
            <ActionChip
              label="Disconnect"
              danger
              disabled={isUpdating}
              onPress={() => onDisconnect(a.broker)}
            />
          </View>
        </View>
      )}

      {a.source === 'typed' && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
          <ActionChip label="Edit" primary onPress={openTypedEdit} />
          {connectable && <ActionChip label="Connect instead" onPress={openSetup} />}
          <ActionChip label="Remove" danger onPress={() => onRemoveTyped(a.broker)} />
        </View>
      )}
    </View>
  );
}

function AddAccountCard({ broker, stacked }: { broker: Broker; stacked: boolean }) {
  const connectable = isConnectable(broker.id);
  const openConnect = () => {
    if (broker.id === 'ibkr') router.push('/connect/ibkr');
    else if (broker.id === 'etoro') router.push('/connect/etoro');
  };
  const openTyped = () => router.push({ pathname: '/account/[broker]', params: { broker: broker.id } });

  const description =
    broker.id === 'ibkr'
      ? 'Foreign broker · Read-only Activity Flex report with holdings, purchase lots, cash, trades and dividends.'
      : broker.id === 'etoro'
        ? 'Foreign broker · Read-only key for holdings, copied portfolios, cash and closed trades.'
        : 'Local broker (withholds Romanian tax) · XTB closed its connection service, so holdings and cash are typed in.';

  return (
    <View
      style={{
        backgroundColor: color.surface,
        borderRadius: radius.panel,
        borderWidth: 1,
        borderColor: color.line,
        padding: 16,
        gap: 14,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12 }}>
        <BrokerDisc broker={broker} size={38} />
        <View style={{ flex: 1, gap: 4 }}>
          <Text variant="body" weight="semibold">
            {broker.name}
          </Text>
          <Text variant="secondary" tone="inkMuted">
            {description}
          </Text>
        </View>
      </View>

      {connectable ? (
        <View style={{ flexDirection: stacked ? 'column' : 'row', flexWrap: 'wrap', gap: 10 }}>
          <Button label="Connect" onPress={openConnect} style={{ flex: stacked ? undefined : 1, paddingHorizontal: 18 }} />
          <Button
            label="Type in by hand"
            kind="secondary"
            onPress={openTyped}
            style={{ flex: stacked ? undefined : 1, paddingHorizontal: 18 }}
          />
        </View>
      ) : (
        <Button label="Type in account" onPress={openTyped} />
      )}
    </View>
  );
}

function ActionChip({
  label,
  onPress,
  primary = false,
  danger = false,
  disabled = false,
}: {
  label: string;
  onPress: () => void;
  primary?: boolean;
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
        minHeight: 46,
        minWidth: 96,
        flexGrow: 1,
        paddingHorizontal: 16,
        paddingVertical: 10,
        borderRadius: radius.round,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: primary ? color.accent : danger ? flagPalette.high.bg : color.sunken,
        borderWidth: primary ? 0 : 1,
        borderColor: danger ? 'rgba(194, 58, 77, 0.25)' : color.line,
        opacity: disabled ? 0.45 : pressed ? 0.8 : 1,
      })}
    >
      <Text variant="secondary" weight="semibold" tone={primary ? '#FFFFFF' : danger ? flagPalette.high.fg : 'ink'}>
        {label}
      </Text>
    </Pressable>
  );
}

function StatBox({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ flex: 1, backgroundColor: color.sunken, borderRadius: radius.control, padding: 12, gap: 2 }}>
      <Text variant="small" tone="inkMuted">
        {label}
      </Text>
      <Text variant="body" weight="medium" numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>
        {value}
      </Text>
    </View>
  );
}

function ComparisonMatrix({ brokers, stacked }: { brokers: Broker[]; stacked: boolean }) {
  if (stacked) {
    return (
      <View
        style={{
          backgroundColor: color.surface,
          borderRadius: radius.panel,
          borderWidth: 1,
          borderColor: color.line,
          paddingHorizontal: 16,
          paddingVertical: 6,
        }}
      >
        {matrix.map((row, i) => {
          const supported = brokers.filter((b) => row.has(b));
          return (
            <View
              key={row.label}
              style={{
                paddingVertical: 12,
                gap: 8,
                borderBottomWidth: i < matrix.length - 1 ? 1 : 0,
                borderBottomColor: color.line,
              }}
            >
              <Text variant="secondary" weight="medium">
                {row.label}
              </Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {supported.map((b) => (
                  <View
                    key={b.id}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 6,
                      backgroundColor: color.sunken,
                      borderRadius: radius.round,
                      paddingHorizontal: 10,
                      paddingVertical: 4,
                    }}
                  >
                    <BrokerDisc broker={b} size={20} />
                    <Text variant="small">{b.shortName}</Text>
                  </View>
                ))}
              </View>
            </View>
          );
        })}
      </View>
    );
  }

  return (
    <View
      style={{
        backgroundColor: color.surface,
        borderRadius: radius.panel,
        borderWidth: 1,
        borderColor: color.line,
        paddingHorizontal: 16,
        paddingVertical: 6,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: color.line, gap: 6 }}>
        <View style={{ flex: 1 }} />
        {brokers.map((b) => (
          <View key={b.id} style={{ width: 58, alignItems: 'center', gap: 4 }}>
            <BrokerDisc broker={b} size={24} />
            <Text variant="small" tone="inkMuted" numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>
              {b.shortName}
            </Text>
          </View>
        ))}
      </View>
      {matrix.map((row, i) => (
        <View
          key={row.label}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            paddingVertical: 11,
            gap: 6,
            borderBottomWidth: i < matrix.length - 1 ? 1 : 0,
            borderBottomColor: color.line,
          }}
        >
          <Text variant="secondary" style={{ flex: 1 }}>
            {row.label}
          </Text>
          {brokers.map((b) => {
            const yes = row.has(b);
            return (
              <View
                key={b.id}
                style={{ width: 58, alignItems: 'center' }}
                accessibilityLabel={`${row.label} at ${b.name}: ${yes ? 'yes' : 'no'}`}
              >
                {yes ? (
                  <View
                    style={{
                      width: 22,
                      height: 22,
                      borderRadius: 11,
                      backgroundColor: color.accentSoft,
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <Icon name="check" size={14} tint={color.accent} strokeWidth={2.4} />
                  </View>
                ) : (
                  <Text variant="secondary" tone="inkMuted">
                    –
                  </Text>
                )}
              </View>
            );
          })}
        </View>
      ))}
    </View>
  );
}
