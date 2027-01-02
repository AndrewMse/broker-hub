import { useRef, useState } from 'react';
import { Pressable, View } from 'react-native';
import { confirmSplit, keepShares, type PendingSplit } from '@/book/split-actions';
import type { BookHolding } from '@/book/types';
import { brokerInfo } from '@/brokers/info';
import { describePendingSplit } from '@/logic/splits-prompt';
import { color, flagPalette, radius } from '@/theme/tokens';
import { BrokerDisc } from './BrokerDisc';
import { Text } from './Text';

export function SplitQuestionCard({
  pending,
  holding,
  onApplied,
  onDismiss,
}: {
  pending: PendingSplit;
  holding: BookHolding | undefined;
  onApplied: () => Promise<void> | void;
  onDismiss: () => void;
}) {
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lock = useRef(false);

  const broker = brokerInfo[pending.broker];
  const copy = describePendingSplit(pending, holding, new Date().getFullYear());

  async function answer(save: (split: PendingSplit) => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setApplying(true);
    setError(null);
    try {
      await save(pending);
      await onApplied();
    } catch {
      setError('Couldn’t save your answer right now. Nothing was changed — try again.');
    } finally {
      setApplying(false);
      lock.current = false;
    }
  }

  return (
    <View
      accessibilityRole="alert"
      style={{
        backgroundColor: color.surface,
        borderRadius: radius.panel,
        borderWidth: 1.5,
        borderColor: flagPalette.warn.dot,
        padding: 16,
        gap: 12,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <BrokerDisc broker={broker} size={28} />
        <View style={{ flex: 1 }}>
          <Text variant="small" weight="semibold" tone={flagPalette.warn.fg}>
            Stock split at {broker.name}
          </Text>
        </View>
      </View>

      <View style={{ gap: 4 }}>
        <Text variant="body" weight="semibold">
          {copy.question}
        </Text>
        <Text variant="small" weight="regular" tone="inkMuted">
          {copy.beforeShares
            ? `Change it and your price paid per share adjusts, so your total cost stays the same. Keep ${copy.beforeShares} if that number is already right.`
            : 'Your purchase price per share adjusts in proportion so your total cost stays the same.'}
        </Text>
      </View>

      {error && (
        <Text variant="small" tone="loss">
          {error}
        </Text>
      )}

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: applying }}
          disabled={applying}
          onPress={() => answer(confirmSplit)}
          style={({ pressed }) => ({
            minHeight: 46,
            flexGrow: 1,
            paddingHorizontal: 16,
            paddingVertical: 10,
            borderRadius: radius.round,
            backgroundColor: color.accent,
            alignItems: 'center',
            justifyContent: 'center',
            opacity: applying ? 0.45 : pressed ? 0.85 : 1,
          })}
        >
          <Text variant="secondary" weight="semibold" tone="#FFFFFF">
            {applying ? 'Updating…' : copy.confirmLabel}
          </Text>
        </Pressable>

        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: applying }}
          disabled={applying}
          onPress={() => (copy.beforeShares ? answer(keepShares) : onDismiss())}
          style={({ pressed }) => ({
            minHeight: 46,
            flexGrow: 1,
            paddingHorizontal: 16,
            paddingVertical: 10,
            borderRadius: radius.round,
            backgroundColor: color.sunken,
            borderWidth: 1,
            borderColor: color.line,
            alignItems: 'center',
            justifyContent: 'center',
            opacity: applying ? 0.45 : pressed ? 0.75 : 1,
          })}
        >
          <Text variant="secondary" weight="semibold" tone="ink">
            {copy.beforeShares ? `Keep ${copy.beforeShares}` : 'Not now'}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}
