import { useQueryClient } from '@tanstack/react-query';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useRef, useState } from 'react';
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
import { SecretField, SetupScaffold } from './SetupParts';

/** Guided connection to eToro with a Real Read-only key, testing before saving. */
export function EtoroSetup() {
  const queryClient = useQueryClient();
  const status = useConnectionStatus('etoro');
  const [userKey, setUserKey] = useState('');
  const [publicKey, setPublicKey] = useState('');
  const [tested, setTested] = useState<Credentials | null>(null);
  const [busyAction, setBusyAction] = useState<'testing' | 'connecting' | null>(null);
  const [problem, setProblem] = useState<ProblemGuidance | null>(null);
  const [unavailable, setUnavailable] = useState<string | null>(null);
  const busyLock = useRef(false);

  const clearAll = useCallback(() => {
    setUserKey('');
    setPublicKey('');
    setTested(null);
    setProblem(null);
    setUnavailable(null);
  }, []);

  // Clear keys whenever leaving this screen; never read or keep navigation parameters
  useFocusEffect(
    useCallback(() => {
      return () => {
        clearAll();
      };
    }, [clearAll]),
  );

  const current: Credentials = useMemo(
    () => ({ broker: 'etoro', userKey, publicKey: publicKey.trim() || null }),
    [userKey, publicKey],
  );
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
        setProblem(describeConnectProblem('etoro', outcome.problem));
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
      setProblem(describeConnectProblem('etoro', outcome.problem));
    } catch (err) {
      // Keep what was typed (and its passed test) in memory until the owner leaves
      setUnavailable(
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
      On the eToro website, open{' '}
      <Text variant="secondary" weight="semibold">
        Settings {'>'} Trading {'>'} API Key Management {'>'} Create New Key
      </Text>
      .
    </Text>,
    <Text key="2" variant="secondary">
      Give the key a name, choose environment{' '}
      <Text variant="secondary" weight="semibold">
        Real
      </Text>
      , and select the{' '}
      <Text variant="secondary" weight="semibold">
        Read
      </Text>{' '}
      permission —{' '}
      <Text variant="secondary" weight="semibold" tone="loss">
        never Write
      </Text>
      . Leave the IP allow list empty so your phone can connect when its address changes.
    </Text>,
    <Text key="3" variant="secondary">
      Confirm with the code sent to your phone and copy your{' '}
      <Text variant="secondary" weight="semibold">
        User key
      </Text>
      .
    </Text>,
    <Text key="4" variant="secondary">
      If eToro also shows a{' '}
      <Text variant="secondary" weight="semibold">
        Public key
      </Text>
      , paste it below; otherwise leave it empty (eToro’s public documentation doesn’t state where a person gets one).
    </Text>,
  ];

  return (
    <SetupScaffold
      broker={brokerInfo.etoro}
      intro="Reads your current holdings, copied portfolios, USD cash balance and closed trades straight from eToro. Dividends aren’t provided by eToro’s API yet, so they stay marked unknown until added."
      steps={steps}
      canTest={canTest}
      isTested={isTested}
      busyAction={busyAction}
      problem={problem}
      unavailableMessage={unavailable}
      onTest={handleTest}
      onConnect={handleConnect}
      onTypeInstead={
        // Nothing while the status isn't known
        status.data?.connected === false
          ? () => {
              clearAll();
              router.replace({ pathname: '/account/[broker]', params: { broker: 'etoro' } });
            }
          : undefined
      }
      fields={
        <>
          <SecretField
            label="User key (Read permission)"
            hint="For your Real account, with Read permission only — never Write."
            value={userKey}
            onChangeText={(text) => {
              setUserKey(text);
              setProblem(null);
              setUnavailable(null);
            }}
            placeholder="Paste User key"
            masked
            editable={busyAction === null}
          />
          <SecretField
            label="Public key (optional)"
            hint="Leave empty unless eToro gave you an application public key alongside your user key."
            value={publicKey}
            onChangeText={(text) => {
              setPublicKey(text);
              setProblem(null);
              setUnavailable(null);
            }}
            placeholder="Optional public key"
            masked
            editable={busyAction === null}
          />
        </>
      }
    />
  );
}
