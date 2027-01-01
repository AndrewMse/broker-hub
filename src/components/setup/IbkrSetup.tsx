import { useQueryClient } from '@tanstack/react-query';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import { NotAvailableError } from '@/api/errors';
import { useConnectionStatus } from '@/api/queries';
import { connections } from '@/book/current';
import { brokerInfo } from '@/brokers/info';
import type { Credentials } from '@/brokers/types';
import { Text } from '@/components/Text';
import {
  canTestCredentials,
  describeConnectProblem,
  normalizeCredentials,
  sameCredentials,
  type ProblemGuidance,
} from '@/logic/connect-problems';
import { color, flagPalette, radius } from '@/theme/tokens';
import { SecretField, SetupScaffold } from './SetupParts';

const requiredSections: { name: string; detail: string }[] = [
  {
    name: 'Open Positions',
    detail: 'Set Level of detail to Lot, tick All fields, and make sure the “Level of detail” field itself is ticked',
  },
  {
    name: 'Cash Report',
    detail: 'Per currency (not Base Currency Summary only), with All fields ticked',
  },
  {
    name: 'Trades',
    detail: 'Tick Executions, with All fields ticked',
  },
  {
    name: 'Cash Transactions',
    detail: 'Tick All fields (covers dividends and withholding tax)',
  },
];

/** Guided connection to Interactive Brokers via Flex Web Service v3, with "Test the connection" first. */
export function IbkrSetup() {
  const queryClient = useQueryClient();
  const status = useConnectionStatus('ibkr');
  const [queryNumber, setQueryNumber] = useState('');
  const [token, setToken] = useState('');
  const [tested, setTested] = useState<Credentials | null>(null);
  const [busyAction, setBusyAction] = useState<'testing' | 'connecting' | null>(null);
  const [problem, setProblem] = useState<ProblemGuidance | null>(null);
  const [saveFailedMessage, setSaveFailedMessage] = useState<string | null>(null);
  const busyLock = useRef(false);

  const clearAll = useCallback(() => {
    setQueryNumber('');
    setToken('');
    setTested(null);
    setProblem(null);
    setSaveFailedMessage(null);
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
    setSaveFailedMessage(null);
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
      setSaveFailedMessage(
        err instanceof NotAvailableError
          ? err.message
          : 'Couldn’t test the connection right now. What you typed is still here — please try again.',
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
    setSaveFailedMessage(null);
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
      // Keep what was typed (and its passed test) in memory until the owner leaves
      setSaveFailedMessage(
        err instanceof NotAvailableError
          ? err.message
          : 'This phone couldn’t save your account right now. What you typed is still here — check free storage and device lock, then tap Connect again.',
      );
    } finally {
      setBusyAction(null);
      busyLock.current = false;
    }
  }

  const steps = [
    <Text key="1" variant="secondary">
      In Interactive Brokers Client Portal, open{' '}
      <Text variant="secondary" weight="semibold">
        Performance & Reports {'>'} Flex Queries
      </Text>{' '}
      and create one{' '}
      <Text variant="secondary" weight="semibold">
        Activity
      </Text>{' '}
      Flex Query.
    </Text>,
    <View key="2" style={{ gap: 8 }}>
      <Text variant="secondary">
        Include these four sections with{' '}
        <Text variant="secondary" weight="semibold">
          all fields
        </Text>{' '}
        ticked in each (Financial Instrument Information is optional for full names and ISINs; leave out Account Information so your name and address aren’t included):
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
      Set{' '}
      <Text variant="secondary" weight="semibold">
        Period
      </Text>{' '}
      to{' '}
      <Text variant="secondary" weight="semibold">
        Last 365 Calendar Days
      </Text>
      , and set{' '}
      <Text variant="secondary" weight="semibold">
        Date Format
      </Text>{' '}
      to{' '}
      <Text variant="secondary" weight="semibold">
        yyyyMMdd
      </Text>{' '}
      (dates with slashes such as MM/dd/yyyy or dd/MM/yyyy are refused). Save the query and copy its{' '}
      <Text variant="secondary" weight="semibold">
        Query ID
      </Text>
      .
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
      , choose the longest time it can last (otherwise a token expires after 6 hours). Leave{' '}
      <Text variant="secondary" weight="semibold">
        “Valid For IP Address”
      </Text>{' '}
      empty because a phone’s address changes, then copy the token.
    </Text>,
  ];

  const extraGuide = (
    <View
      style={{
        backgroundColor: flagPalette.info.bg,
        borderRadius: radius.control,
        padding: 12,
        gap: 4,
      }}
    >
      <Text variant="small" weight="semibold" tone={flagPalette.info.fg}>
        If the app says the report is incomplete, check:
      </Text>
      <Text variant="small" weight="regular" tone={flagPalette.info.fg}>
        1. Open Positions is set to Lot and has the “Level of detail” field ticked.{'\n'}
        2. Cash Report includes per-currency rows (not Base Summary alone), Trades includes Executions, and Cash Transactions is ticked, with all fields in each.{'\n'}
        3. Period is “Last 365 Calendar Days” and Date Format is “yyyyMMdd” without slashes.
      </Text>
    </View>
  );

  return (
    <SetupScaffold
      broker={brokerInfo.ibkr}
      intro="This reads a report from Interactive Brokers straight to this phone: what you hold and what you paid, your cash, trades and dividends. It covers everything up to the last finished day."
      steps={steps}
      extraGuide={extraGuide}
      canTest={canTest}
      isTested={isTested}
      busyAction={busyAction}
      problem={problem}
      unavailableMessage={saveFailedMessage}
      onTest={handleTest}
      onConnect={handleConnect}
      onTypeInstead={
        // Nothing while the status isn't known
        status.data?.connected === false
          ? () => {
              clearAll();
              router.replace({ pathname: '/account/[broker]', params: { broker: 'ibkr' } });
            }
          : undefined
      }
      fields={
        <>
          <SecretField
            label="Activity Query number (Query ID)"
            hint="The number assigned to your Activity Flex Query."
            value={queryNumber}
            onChangeText={(text) => {
              setQueryNumber(text);
              setProblem(null);
              setSaveFailedMessage(null);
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
              setSaveFailedMessage(null);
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
