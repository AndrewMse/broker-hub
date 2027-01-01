import { useState } from 'react';
import { Keyboard, View } from 'react-native';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { NumberField, useNumberField } from '@/components/find/Controls';
import { Action, Card, Warn } from '@/components/practice-order/ui';
import { Text } from '@/components/Text';
import { practice, type Limits } from '@/practice';
import { space } from '@/theme/tokens';
import { closeness, limitRules, loosens, savedOf, show, typedOf, typedProblem, type LimitRule, type Usage } from './rules';

const notSaved = 'Not saved. Your limits are as before; try again.';

async function save(change: Partial<Limits>) {
  if (!(await practice.setLimits(change))) throw new Error(notSaved);
}

/** `usage` is undefined while prices are being asked for, null when they couldn't be read. */
export function LimitList({ limits, usage }: { limits: Limits; usage: Usage | null | undefined }) {
  return (
    <>
      <Text variant="title" accessibilityRole="header">
        Safety limits
      </Text>
      <Text variant="secondary">
        They stop orders that open or add to something. Orders that only close something are never stopped by them. A waiting order is
        checked again when its price comes. Orders still waiting aren’t counted in the figures below.
      </Text>
      <Switch on={limits.on} />
      {limitRules.map((rule) => (
        <Limit key={rule.key} rule={rule} value={limits[rule.key]} usage={usage} on={limits.on} />
      ))}
    </>
  );
}

function Switch({ on }: { on: boolean }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function set(next: boolean) {
    setAsking(false);
    setBusy(true);
    setFailed(false);
    await save({ on: next }).catch(() => setFailed(true));
    setBusy(false);
  }

  return (
    <>
      {on ? (
        <Card>
          <Text weight="semibold">Limits are on</Text>
          <Action second label="Switch all limits off" disabled={busy} onPress={() => setAsking(true)} />
        </Card>
      ) : (
        <Warn title="Limits are off">
          <Text variant="secondary">No order is stopped by the figures below.</Text>
          <Action label="Switch limits on" disabled={busy} onPress={() => void set(true)} />
        </Warn>
      )}
      {failed && (
        <Text accessibilityRole="alert" tone="loss">
          {notSaved}
        </Text>
      )}
      <ConfirmDialog
        visible={asking}
        title="Switch all limits off?"
        message="Practice orders of any size will be accepted, however much you have lost. The pause, and the checks that you have the money and shares, still work."
        onCancel={() => setAsking(false)}
        cancelLabel="Keep them on"
        choices={[{ label: 'Switch them off', tone: 'danger', onPress: () => void set(false) }]}
      />
    </>
  );
}

function Limit({ rule, value, usage, on }: { rule: LimitRule; value: number; usage: Usage | null | undefined; on: boolean }) {
  const [editing, setEditing] = useState(false);
  const near =
    rule.key !== 'orderAmount' && !usage
      ? { text: usage === null ? 'Now: unknown, because the account couldn’t be checked.' : 'Now: checking prices…', word: '' }
      : closeness(rule, value, usage as Usage);
  return (
    <Card title={rule.label}>
      <Text variant="secondary" tone="inkMuted">
        {rule.meaning}
      </Text>
      <View accessible style={{ gap: 2 }}>
        <Text weight="semibold">{`Your limit: ${show(rule, value)}${on ? '' : ' (off)'}`}</Text>
        <Text variant="secondary">{near.text}</Text>
        {!!near.word && (
          <Text variant="secondary" weight="semibold" tone={near.word.startsWith('Within') ? 'ink' : 'loss'}>
            {near.word}
          </Text>
        )}
      </View>
      {editing ? (
        <Editor rule={rule} value={value} onDone={() => setEditing(false)} />
      ) : (
        <Action second label="Change" onPress={() => setEditing(true)} />
      )}
    </Card>
  );
}

function Editor({ rule, value, onDone }: { rule: LimitRule; value: number; onDone: () => void }) {
  const field = useNumberField(typedOf(rule, value), -Infinity);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState<number | null>(null);

  async function store(next: number) {
    setAsking(null);
    setBusy(true);
    try {
      await save({ [rule.key]: next });
      Keyboard.dismiss();
      onDone();
    } catch {
      setBusy(false);
      setProblem(notSaved);
    }
  }

  function submit() {
    setProblem('');
    if (field.choices.length) return;
    if (field.value === null) return setProblem(field.empty ? 'Enter a number.' : 'That isn’t a clear number.');
    const wrong = typedProblem(rule, field.value);
    if (wrong) return setProblem(wrong);
    // Untouched, the saved figure stays as it is, without rounding
    const next = field.text === typedOf(rule, value) ? value : savedOf(rule, field.value);
    if (next === value) return onDone();
    if (loosens(value, next)) {
      Keyboard.dismiss();
      setAsking(next);
    } else void store(next);
  }

  const unit = rule.unit === 'money' ? ' in dollars' : rule.unit === 'percent' ? ' as a percentage' : '';
  return (
    <View style={{ gap: space.s }}>
      <NumberField label={`New limit${unit}`} field={{ ...field, setText: (text) => { setProblem(''); field.setText(text); } }} />
      {!!problem && (
        <Text accessibilityRole="alert" tone="loss">
          {problem}
        </Text>
      )}
      <Action label={busy ? 'Saving…' : 'Save'} disabled={busy} onPress={submit} />
      <Action second label="Cancel" disabled={busy} onPress={onDone} />
      <ConfirmDialog
        visible={asking !== null}
        title="Loosen this limit?"
        message={asking === null ? '' : `${rule.label} goes from ${show(rule, value)} to ${show(rule, asking)}. Riskier orders will be accepted.`}
        onCancel={() => setAsking(null)}
        cancelLabel="Keep the old limit"
        choices={[{ label: 'Loosen it', tone: 'danger', onPress: () => void store(asking!) }]}
      />
    </View>
  );
}
