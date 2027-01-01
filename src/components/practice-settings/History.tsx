import { useState } from 'react';
import { AccessibilityInfo, Keyboard, View } from 'react-native';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { NumberField, useNumberField } from '@/components/find/Controls';
import { Action, Card } from '@/components/practice-order/ui';
import { Text } from '@/components/Text';
import { money } from '@/lib/format';
import { practice, startingCashRange } from '@/practice';
import { space } from '@/theme/tokens';
import { shareHistory } from './download';

const range = `between ${money(startingCashRange.min, 'USD', { decimals: 0 })} and ${money(startingCashRange.max, 'USD', { decimals: 0 })}`;

export function History({ fills, startingCash }: { fills: number; startingCash: number }) {
  const amount = useNumberField(String(startingCash), -Infinity);
  const [asking, setAsking] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [downloadProblem, setDownloadProblem] = useState('');
  const [startProblem, setStartProblem] = useState('');
  const [done, setDone] = useState('');

  async function download() {
    setBusy(true);
    setDownloadProblem('');
    try {
      await shareHistory(new Date());
    } catch {
      setDownloadProblem('The file couldn’t be made or shared. Try again.');
    }
    setBusy(false);
  }

  function ask() {
    setStartProblem('');
    setDone('');
    if (amount.choices.length) return;
    const value = amount.value;
    if (value === null || value < startingCashRange.min || value > startingCashRange.max) return setStartProblem(`Enter an amount ${range}.`);
    Keyboard.dismiss();
    setAsking(value);
  }

  async function startOver(value: number) {
    setAsking(null);
    setBusy(true);
    try {
      if (!(await practice.reset(value))) throw new Error('refused');
      const text = `Started again with ${money(value, 'USD')}.`;
      setDone(text);
      AccessibilityInfo.announceForAccessibility(text);
    } catch {
      setStartProblem('Not done. The practice account is as before; try again.');
    }
    setBusy(false);
  }

  // The share sheet can't open over the question, so the question closes first
  function downloadFirst() {
    setAsking(null);
    setTimeout(() => void download(), 600);
  }

  return (
    <>
      <Card title="Download the history">
        <Text variant="secondary" tone="inkMuted">
          A spreadsheet file with every practice buy and sell. Reasons and notes aren’t in it.
        </Text>
        {fills === 0 && <Text variant="secondary">There is nothing to download yet.</Text>}
        <Action second label="Download the history" disabled={busy || fills === 0} onPress={() => void download()} />
        {!!downloadProblem && (
          <Text accessibilityRole="alert" tone="loss">
            {downloadProblem}
          </Text>
        )}
      </Card>
      <Card title="Start over">
        <Text variant="secondary" tone="inkMuted">{`Erases the practice account and starts again with practice money, ${range}.`}</Text>
        <View style={{ gap: space.s }}>
          <NumberField label="Start with, in dollars" field={{ ...amount, setText: (text) => { setStartProblem(''); setDone(''); amount.setText(text); } }} />
        </View>
        {!!startProblem && (
          <Text accessibilityRole="alert" tone="loss">
            {startProblem}
          </Text>
        )}
        {!!done && <Text weight="semibold">{done}</Text>}
        <Action second label="Start over" disabled={busy} onPress={ask} />
      </Card>
      <ConfirmDialog
        visible={asking !== null}
        title={asking === null ? '' : `Start over with ${money(asking, 'USD')}?`}
        message={
          'This erases the practice account: its cash, holdings, sold options, waiting orders, unfinished rolls, every buy and sell, ' +
          'its chart, its messages, and the reasons and notes on practice trades. Your limits, the pause, your real holdings and your ' +
          'notes on real trades stay. It can’t be undone.'
        }
        onCancel={() => setAsking(null)}
        cancelLabel="Keep the account"
        choices={[
          ...(fills ? [{ label: 'Download the history first', tone: 'secondary' as const, onPress: downloadFirst }] : []),
          { label: 'Erase and start over', tone: 'danger', onPress: () => void startOver(asking!) },
        ]}
      />
    </>
  );
}
