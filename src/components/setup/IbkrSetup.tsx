import { useQueryClient } from '@tanstack/react-query';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useRef, useState } from 'react';
import { Pressable, View } from 'react-native';
import { NotAvailableError } from '@/api/errors';
import { connections } from '@/book/current';
import { brokerInfo } from '@/brokers/info';
import type { Credentials } from '@/brokers/types';
import { Icon } from '@/components/Icon';
import { Text } from '@/components/Text';
import {
  canTestCredentials,
  describeConnectProblem,
  normalizeCredentials,
  sameCredentials,
  type ProblemGuidance,
} from '@/logic/connect-problems';
import { color, radius } from '@/theme/tokens';
import { SecretField, SetupScaffold } from './SetupParts';

const requiredSections: { name: string; detail: string; fields: string }[] = [
  {
    name: 'Open Positions',
    detail: 'Set Level of detail to Lot',
    fields: 'Symbol, ISIN, Asset Class, Quantity, Multiplier, Mark Price, Position Value, Cost Basis Money, Open Price, Open Date Time, Currency, FX Rate to Base',
  },
  {
    name: 'Cash Report',
    detail: 'Cash per currency',
    fields: 'Currency, Starting Cash, Ending Cash, Dividends, Withholding Tax, Deposits, Withdrawals',
  },
  {
    name: 'Trades',
    detail: 'Tick Executions and Closed Lots',
    fields: 'Symbol, ISIN, Asset Class, Buy/Sell, Open/Close Indicator, Quantity, Trade Price, Trade Date, Open Date Time, Proceeds, Cost Basis, Realized PNL, IB Commission, Taxes, Currency, FX Rate to Base, Strike, Expiry, Put/Call, Multiplier',
  },
  {
    name: 'Cash Transactions',
    detail: 'Tick the dividend and withholding types',
    fields: 'Type, Amount, Date/Time, Symbol, ISIN, Currency, FX Rate to Base',
  },
  {
    name: 'Open Dividend Accruals',
    detail: 'Dividends announced and not yet paid',
    fields: 'Symbol, ISIN, Ex Date, Pay Date, Quantity, Gross Rate, Gross Amount, Tax, Net Amount',
  },
  {
    name: 'Financial Instrument Information',
    detail: 'ISINs and option terms',
    fields: 'Symbol, ISIN, Conid, Listing Exchange, Asset Class, Multiplier, Strike, Expiry, Type, Underlying Symbol',
  },
  {
    name: 'Account Information',
    detail: 'Tick Currency only — leave out your name and address',
    fields: 'Currency',
  },
  {
    name: 'Currency Conversion Rate',
    detail: 'Exchange rates on report dates',
    fields: 'Date/Time, From Currency, To Currency, Rate',
  },
];

/** Guided connection to Interactive Brokers via Flex Web Service v3, with "Test the connection" first. */
export function IbkrSetup() {
  const queryClient = useQueryClient();
  const [queryNumber, setQueryNumber] = useState('');
  const [token, setToken] = useState('');
  const [showFields, setShowFields] = useState(false);
  const [tested, setTested] = useState<Credentials | null>(null);
  const [busyAction, setBusyAction] = useState<'testing' | 'connecting' | null>(null);
  const [problem, setProblem] = useState<ProblemGuidance | null>(null);
  const [unavailable, setUnavailable] = useState<string | null>(null);
  const busyLock = useRef(false);

  const clearAll = useCallback(() => {
    setQueryNumber('');
    setToken('');
    setTested(null);
    setProblem(null);
    setUnavailable(null);
  }, []);

  // Clear keys and state whenever leaving this screen; never read or keep navigation parameters
  useFocusEffect(
    useCallback(() => {
      return () => {
        clearAll();
      };
    }, [clearAll]),
  );

  const current: Credentials = useMemo(() => ({ broker: 'ibkr', queryNumber, token }), [queryNumber, token]);
  const canTest = canTestCredentials(current);
  const isTested = sameCredentials(tested, current);

  async function handleTest() {
    if (busyLock.current || !canTest) return;
    busyLock.current = true;
    setBusyAction('testing');
    setProblem(null);
    setUnavailable(null);
    const snapshot = normalizeCredentials(current);
    try {
      const outcome = await connections.open(snapshot).test();
      if (outcome.ok) {
        setTested(snapshot);
      } else {
        setTested(null);
        setProblem(describeConnectProblem('ibkr', outcome.problem));
      }
    } catch (err) {
      setTested(null);
      setUnavailable(
        err instanceof NotAvailableError
          ? err.message
          : 'Couldn’t test the connection right now. Please try again.',
      );
    } finally {
      setBusyAction(null);
      busyLock.current = false;
    }
  }

  async function handleConnect() {
    if (busyLock.current || !isTested) return;
    busyLock.current = true;
    setBusyAction('connecting');
    setProblem(null);
    setUnavailable(null);
    const snapshot = normalizeCredentials(current);
    try {
      const outcome = await connections.connect(snapshot);
      if (outcome.ok) {
        clearAll();
        await queryClient.invalidateQueries();
        if (router.canGoBack()) router.back();
        else router.replace('/(tabs)/brokers');
        return;
      }
      setProblem(describeConnectProblem('ibkr', outcome.problem));
    } catch (err) {
      setUnavailable(
        err instanceof NotAvailableError
          ? err.message
          : 'Couldn’t save the connection right now. Nothing was changed.',
      );
    } finally {
      setBusyAction(null);
      busyLock.current = false;
    }
  }

  const steps = [
    <Text key="1" variant="secondary">
      Sign in to Interactive Brokers Client Portal, open{' '}
      <Text variant="secondary" weight="semibold">
        Performance & Reports {'>'} Flex Queries
      </Text>
      , and create a new{' '}
      <Text variant="secondary" weight="semibold">
        Activity
      </Text>{' '}
      Flex Query.
    </Text>,
    <View key="2" style={{ gap: 8 }}>
      <Text variant="secondary">
        Tick these eight sections (selecting all fields in each is the safest choice, except Account Information where you only tick Currency):
      </Text>
      <View style={{ backgroundColor: color.sunken, borderRadius: radius.control, padding: 12, gap: 8 }}>
        {requiredSections.map((s) => (
          <View key={s.name} style={{ gap: 2 }}>
            <Text variant="small" weight="semibold">
              • {s.name}
            </Text>
            <Text variant="small" weight="regular" tone="inkMuted" style={{ paddingLeft: 10 }}>
              {s.detail}
            </Text>
          </View>
        ))}
      </View>
    </View>,
    <Text key="3" variant="secondary">
      Save the Activity Flex Query and note its{' '}
      <Text variant="secondary" weight="semibold">
        Query ID
      </Text>{' '}
      (query number).
    </Text>,
    <Text key="4" variant="secondary">
      Open{' '}
      <Text variant="secondary" weight="semibold">
        Performance & Reports {'>'} Flex Queries {'>'} Flex Web Service Configuration
      </Text>
      , tick the status box, press{' '}
      <Text variant="secondary" weight="semibold">
        Save
      </Text>
      , then press{' '}
      <Text variant="secondary" weight="semibold">
        Generate New Token
      </Text>
      .
    </Text>,
    <Text key="5" variant="secondary">
      Under{' '}
      <Text variant="secondary" weight="semibold">
        “Should Expire After”
      </Text>
      , choose the longest time it offers (otherwise a token lasts only 6 hours). Leave{' '}
      <Text variant="secondary" weight="semibold">
        “Valid For IP Address”
      </Text>{' '}
      empty because a phone’s address changes, then copy the token.
    </Text>,
  ];

  const extraGuide = (
    <View style={{ borderTopWidth: 1, borderTopColor: color.line, paddingTop: 10, gap: 10 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: showFields }}
        onPress={() => setShowFields((v) => !v)}
        style={({ pressed }) => ({
          minHeight: 44,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          opacity: pressed ? 0.7 : 1,
        })}
      >
        <Text variant="secondary" weight="medium" tone="accent">
          {showFields ? 'Hide field list per section' : 'Show exact fields for each section'}
        </Text>
        <View style={{ transform: [{ rotate: showFields ? '180deg' : '0deg' }] }}>
          <Icon name="chevron-down" size={18} tint={color.accent} />
        </View>
      </Pressable>
      {showFields && (
        <View style={{ gap: 10 }}>
          {requiredSections.map((s) => (
            <View key={s.name} style={{ gap: 2 }}>
              <Text variant="small" weight="semibold">
                {s.name}
              </Text>
              <Text variant="small" weight="regular" tone="inkMuted">
                {s.fields}
              </Text>
            </View>
          ))}
        </View>
      )}
    </View>
  );

  return (
    <SetupScaffold
      broker={brokerInfo.ibkr}
      intro="Flex Web Service v3 downloads your Activity report straight to this phone: holdings with purchase lots, cash, trades and dividends. Reports cover up to the last finished day."
      steps={steps}
      extraGuide={extraGuide}
      canTest={canTest}
      isTested={isTested}
      busyAction={busyAction}
      problem={problem}
      unavailableMessage={unavailable}
      onTest={handleTest}
      onConnect={handleConnect}
      onTypeInstead={() => {
        clearAll();
        router.replace({ pathname: '/account/[broker]', params: { broker: 'ibkr' } });
      }}
      fields={
        <>
          <SecretField
            label="Activity Query number (Query ID)"
            hint="The number assigned to your Activity Flex Query."
            value={queryNumber}
            onChangeText={(text) => {
              setQueryNumber(text);
              setProblem(null);
              setUnavailable(null);
            }}
            placeholder="Query ID"
            masked
            editable={busyAction === null}
          />
          <SecretField
            label="Flex Web Service token"
            hint="Generating a new token cancels any earlier token."
            value={token}
            onChangeText={(text) => {
              setToken(text);
              setProblem(null);
              setUnavailable(null);
            }}
            placeholder="Paste token"
            masked
            editable={busyAction === null}
          />
        </>
      }
    />
  );
}
