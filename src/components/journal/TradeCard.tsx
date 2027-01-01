import { useState } from 'react';
import { Keyboard, TextInput, View, type TextInputProps } from 'react-native';
import { Choice, Choices } from '@/components/find/Controls';
import { Action, Card } from '@/components/practice-order/ui';
import { Text } from '@/components/Text';
import { noteLength, reasonLength } from '@/journal/model';
import { color, font, radius, space } from '@/theme/tokens';
import { resultText, resultTone } from './words';

// Tradeo's suggestions
const ideas = ['Premium income', 'Good price', 'Rising trend', 'Bounce after a fall', 'News or earnings', 'Long-term hold', 'Protection', 'Gut feeling'];

interface Props {
  name: string;
  /** One line each: dates, size, where */
  details: string[];
  amount: number | null;
  currency: string;
  reason: string;
  note: string;
  /** Noted on the orders that closed it */
  exitNote?: string;
  /** Rejects when it couldn't be saved */
  onSave: (reason: string, note: string) => Promise<unknown>;
}

export function TradeCard({ name, details, amount, currency, reason, note, exitNote, onSave }: Props) {
  const [editing, setEditing] = useState(false);
  const has = !!(reason || note);
  return (
    <Card>
      <View accessible style={{ gap: 2 }}>
        <Text weight="semibold">{name}</Text>
        <Text weight="semibold" tone={resultTone(amount)}>
          {resultText(amount, currency)}
        </Text>
        {details.map((line) => (
          <Text key={line} variant="secondary" tone="inkMuted">
            {line}
          </Text>
        ))}
      </View>
      {editing ? (
        <Editor name={name} reason={reason} note={note} onSave={onSave} onDone={() => setEditing(false)} />
      ) : (
        <>
          <Text variant="secondary">{reason ? `Reason: ${reason}` : 'No reason yet'}</Text>
          {!!note && <Text variant="secondary">{`Note: ${note}`}</Text>}
          {!!exitNote && <Text variant="secondary">{`When closing: ${exitNote}`}</Text>}
          <View accessible={false} style={{ alignSelf: 'stretch' }}>
            <Action second label={has ? 'Edit note' : 'Add a reason'} onPress={() => setEditing(true)} />
          </View>
        </>
      )}
    </Card>
  );
}

function Editor(props: Pick<Props, 'name' | 'reason' | 'note' | 'onSave'> & { onDone: () => void }) {
  const [reason, setReason] = useState(props.reason);
  const [note, setNote] = useState(props.note);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function save() {
    setBusy(true);
    setFailed(false);
    try {
      await props.onSave(reason, note);
      Keyboard.dismiss();
      props.onDone();
    } catch {
      setBusy(false);
      setFailed(true);
    }
  }

  return (
    <View style={{ gap: space.s }}>
      <Input label="Why did you open it?" name={props.name} value={reason} onChangeText={setReason} maxLength={reasonLength} placeholder="For example: good price" />
      <Choices>
        {ideas.map((idea) => (
          <Choice key={idea} selected={reason === idea} onPress={() => setReason(idea)}>
            {idea}
          </Choice>
        ))}
      </Choices>
      <Input label="Notes, or what you learned" name={props.name} value={note} onChangeText={setNote} maxLength={noteLength} multiline />
      <Text variant="secondary" tone="inkMuted">
        Use the same words for the same reason, so its results add up.
      </Text>
      {failed && (
        <Text accessibilityRole="alert" tone="loss">
          Not saved. What you typed is still here; try again.
        </Text>
      )}
      <Action label={busy ? 'Saving…' : 'Save'} disabled={busy} onPress={() => void save()} />
      <Action second label="Cancel" disabled={busy} onPress={props.onDone} />
    </View>
  );
}

function Input({ label, name, multiline, ...rest }: TextInputProps & { label: string; name: string }) {
  return (
    <View style={{ gap: space.xs }}>
      <Text variant="secondary" weight="semibold">
        {label}
      </Text>
      <TextInput
        {...rest}
        accessibilityLabel={`${label} ${name}`}
        multiline={multiline}
        placeholderTextColor={color.inkMuted}
        style={{
          minHeight: multiline ? 96 : 44,
          textAlignVertical: 'top',
          borderRadius: radius.control,
          padding: space.m,
          color: color.ink,
          backgroundColor: color.surface,
          borderColor: color.line,
          borderWidth: 1,
          fontFamily: font.regular,
          fontSize: 16,
        }}
      />
    </View>
  );
}
