import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Keyboard, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FullWindowOverlay } from 'react-native-screens';
import { Text } from '@/components/Text';
import { color, radius, space } from '@/theme/tokens';
import { askPhone, verify } from './phone';
import { covered } from './state';
import { releaseLinks, unlock, useLock } from './store';
import { unlockLabel, type CheckResult, type Method } from './words';

/**
 * Shows the lock screen when locked, and hides the content while the app isn't in front.
 * The screens underneath stay as they were, so nothing open is closed.
 */
export function LockGate({ children }: { children: ReactNode }) {
  const lock = useLock();
  const shield = lock.locked ? <LockScreen active={lock.app === 'active'} background={lock.app === 'background'} /> : covered(lock) ? <Cover /> : null;

  useEffect(() => {
    if (lock.locked) Keyboard.dismiss();
  }, [lock.locked]);

  // After the screens are mounted, as effects run from the inside out
  useEffect(() => releaseLinks(), [lock.locked, lock.awayAt]);

  return (
    <>
      {lock.opened && children}
      {shield && (lock.opened ? <Above>{shield}</Above> : shield)}
    </>
  );
}

/** Over everything, open sheets and dialogs included. */
function Above({ children }: { children: ReactNode }) {
  const view = <View style={StyleSheet.absoluteFill}>{children}</View>;
  return Platform.OS === 'ios' ? <FullWindowOverlay>{view}</FullWindowOverlay> : view;
}

function Cover() {
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: color.canvas, padding: space.xl }}>
      <Text variant="title" align="center">
        Broker Hub
      </Text>
    </View>
  );
}

const problems: Record<Exclude<CheckResult, 'ok'>, string> = {
  'no-passcode': 'This phone has no passcode now, so Broker Hub can’t check that it’s you. Set a passcode in iPhone Settings, then try again. Your data is still here.',
  cancelled: 'The check was cancelled.',
  failed: 'The check didn’t succeed. Try again.',
  unavailable: 'Broker Hub couldn’t ask this phone to check. Try again, or close the app and open it again.',
};

function LockScreen({ active, background }: { active: boolean; background: boolean }) {
  const insets = useSafeAreaInsets();
  const [method, setMethod] = useState<Method>('passcode');
  const [result, setResult] = useState<CheckResult>();
  const [busy, setBusy] = useState(false);
  const asked = useRef(false);

  const attempt = useCallback(async () => {
    setBusy(true);
    setResult(undefined);
    const phone = await askPhone();
    if (phone) setMethod(phone.method);
    const answer = await verify('Unlock Broker Hub');
    setBusy(false);
    if (answer === 'ok') unlock();
    else setResult(answer);
  }, []);

  // Asks by itself once each time the app comes to the front; after that, the button does
  useEffect(() => {
    if (background) asked.current = false;
    if (!active || asked.current) return;
    asked.current = true;
    void attempt();
  }, [active, background, attempt]);

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: color.canvas }}
      contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', gap: space.l, paddingHorizontal: space.xl, paddingTop: insets.top + space.xl, paddingBottom: insets.bottom + space.xl }}
    >
      <Text variant="title" align="center" accessibilityRole="header">
        Broker Hub is locked
      </Text>
      <Text variant="secondary" tone="inkMuted" align="center" accessibilityLiveRegion="polite">
        {result && result !== 'ok' ? problems[result] : busy ? 'Checking it’s you…' : 'Unlock to see your figures.'}
      </Text>
      {/* Not the shared button: its fixed height can't hold two lines of large text */}
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled: busy }}
        disabled={busy}
        onPress={() => void attempt()}
        style={({ pressed }) => ({
          minHeight: 54,
          justifyContent: 'center',
          paddingHorizontal: space.xl,
          paddingVertical: 14,
          borderRadius: radius.panel,
          backgroundColor: color.accent,
          opacity: busy ? 0.45 : pressed ? 0.85 : 1,
        })}
      >
        <Text variant="body" weight="semibold" tone="#FFFFFF" align="center">
          {result === 'no-passcode' ? 'Try again' : unlockLabel(method)}
        </Text>
      </Pressable>
    </ScrollView>
  );
}
