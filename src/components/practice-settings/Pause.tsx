import { useState } from 'react';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { Action, Card, Warn } from '@/components/practice-order/ui';
import { Text } from '@/components/Text';
import { practice } from '@/practice';

const meaning =
  'While paused, orders that would open or add to something are refused, and those already waiting are held, not cancelled. ' +
  'Orders that only close something still work, and options that expire are still settled.';

export function Pause({ paused }: { paused: boolean }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState('');

  async function set(next: boolean) {
    setAsking(false);
    setBusy(true);
    setFailed('');
    try {
      await practice.setPaused(next);
    } catch {
      setFailed(next ? 'Not saved: practice trading is NOT paused. Try again.' : 'Not saved: practice trading is still paused. Try again.');
    }
    setBusy(false);
  }

  return (
    <>
      {paused ? (
        <Warn title="Practice trading is paused">
          <Text variant="secondary">{meaning}</Text>
          <Action label="Resume practice trading" disabled={busy} onPress={() => setAsking(true)} />
        </Warn>
      ) : (
        <Card title="Pause practice trading">
          <Text variant="secondary" tone="inkMuted">
            {meaning}
          </Text>
          <Action second label="Pause now" disabled={busy} onPress={() => void set(true)} />
        </Card>
      )}
      {!!failed && (
        <Text accessibilityRole="alert" tone="loss">
          {failed}
        </Text>
      )}
      <ConfirmDialog
        visible={asking}
        title="Resume practice trading?"
        message="New orders will be accepted again, and orders held while paused can fill."
        onCancel={() => setAsking(false)}
        cancelLabel="Stay paused"
        choices={[{ label: 'Resume', onPress: () => void set(false) }]}
      />
    </>
  );
}
