import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { View, type ViewStyle } from 'react-native';
import { dataSwitch } from '@/api/client';
import { useDataMode } from '@/api/mode';
import { standInSwitch } from '@/book/current';
import { brokerInfo } from '@/brokers/info';
import { Button } from '@/components/Button';
import { Section } from '@/components/Section';
import { Text } from '@/components/Text';
import { CopyError } from '@/copies/format';
import type { CheckedCopy } from '@/copies/format';
import { copiesFor, lastSharedCopy, pickCopy, shareCopy, subscribeToCopies } from '@/copies/mobile';
import type { SavedCopy } from '@/copies/service';
import { dataDate } from '@/lib/format';
import { space } from '@/theme/tokens';

const buttonStyle: ViewStyle = { minHeight: 54, height: 'auto', paddingVertical: 12, paddingHorizontal: 12 };

export function CopiesSection() {
  const mode = useDataMode();
  const standIn = useSyncExternalStore(dataSwitch.subscribe, standInSwitch.on);
  const copies = copiesFor(standIn);
  const [saved, setSaved] = useState<SavedCopy[]>([]);
  const [listStatus, setListStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [lastShared, setLastShared] = useState<string | null>();
  const [choosing, setChoosing] = useState(false);
  const [review, setReview] = useState<{ copy: CheckedCopy; standIn: boolean }>();
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const working = useRef(false);

  useEffect(() => {
    let mounted = true;
    const reload = () => {
      copies.list().then(
        (list) => {
          if (!mounted) return;
          setSaved(list);
          setLastShared(lastSharedCopy(standIn));
          setListStatus('ready');
        },
        () => { if (mounted) setListStatus('failed'); },
      );
    };
    const stop = subscribeToCopies(reload);
    reload();
    return () => { mounted = false; stop(); };
  }, [copies, standIn]);

  async function perform(work: () => Promise<void>, fallback: string) {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setStatus('');
    try {
      await work();
    } catch (error) {
      setStatus(error instanceof CopyError ? error.message : fallback);
    } finally {
      working.current = false;
      setBusy(false);
    }
  }

  const last = [saved[0]?.day, lastShared].filter((date): date is string => Boolean(date)).sort().at(-1);
  const show = review?.standIn === standIn ? review.copy : undefined;

  return (
    <Section title="Copies">
      <View style={{ gap: space.m, paddingVertical: 12 }}>
        <Text variant="secondary" tone="inkMuted">
          Copies contain your holdings in readable form. Keep them somewhere private.
        </Text>
        <Text variant="secondary" tone="inkMuted">
          {listStatus === 'failed' ? 'Couldn’t read the copies on this phone.'
            : listStatus === 'loading' ? 'Looking for copies…'
            : last ? `Last copy made ${dataDate(last)}` : 'No copies made yet.'}
        </Text>
        {mode === 'sample' && <Text variant="secondary" tone="inkMuted">Add an account to save a copy of your holdings.</Text>}
        {standIn && <Text variant="secondary" tone="inkMuted">Test copies work only with the invented accounts.</Text>}
        <Button style={buttonStyle} label="Save a copy" disabled={busy || mode !== 'real'} onPress={() => {
          void perform(() => shareCopy(standIn, new Date()), 'Couldn’t share the copy. Try again.');
        }} />
        {!choosing && (
          <Button style={buttonStyle} label="Restore" kind="secondary" disabled={busy || mode === 'finding'} onPress={() => {
            setStatus('');
            setChoosing(true);
          }} />
        )}
        {choosing && !show && (
          <>
            <Button style={buttonStyle} label="Choose a file" kind="secondary" disabled={busy} onPress={() => {
              void perform(async () => {
                const copy = await pickCopy(standIn);
                if (copy) setReview({ copy, standIn });
              }, 'Couldn’t open the selected file.');
            }} />
            {saved.map(({ name, day, beforeRestore }) => (
              <Button style={buttonStyle} key={name} label={`${beforeRestore ? 'Before restore' : 'Automatic copy'} · ${dataDate(day)}`} kind="secondary" disabled={busy} onPress={() => {
                void perform(async () => setReview({ copy: await copies.previewSaved(name), standIn }), 'Couldn’t open this copy.');
              }} />
            ))}
            {listStatus === 'ready' && saved.length === 0 && <Text variant="secondary" tone="inkMuted">No copies stored on this phone.</Text>}
            <Button style={buttonStyle} label="Cancel" kind="secondary" disabled={busy} onPress={() => { setChoosing(false); setStatus(''); }} />
          </>
        )}
        {choosing && show && (
          <>
            <Text variant="body" weight="semibold" accessibilityRole="header">Copy from {dataDate(show.madeAt)}</Text>
            {show.book.accounts.map((a) => (
              <Text key={a.broker} variant="secondary">{brokerInfo[a.broker].name} · {a.holdings.length} {a.holdings.length === 1 ? 'holding' : 'holdings'}</Text>
            ))}
            <Text variant="secondary">
              {show.book.accounts.length} accounts, {show.book.trades.length} trades, {show.book.dividends.length} dividend records and {show.book.totals.length} days of totals.
            </Text>
            {show.includedParts.length > 0 && <Text variant="secondary">Also includes {show.includedParts.join(', ')}.</Text>}
            {show.missingParts.map((part) => (
              <Text key={part} variant="secondary">This copy has no {part} data. That section will be empty after the restore.</Text>
            ))}
            <Text variant="secondary">
              This will replace the data on this phone. A copy of your current data will be saved first. On a new phone, connect your brokers again.
            </Text>
            <Button style={buttonStyle} label="Replace with this copy" disabled={busy} onPress={() => {
              void perform(async () => {
                await copies.restore(show, new Date(), () => standInSwitch.on() === standIn);
                setReview(undefined);
                setChoosing(false);
                setStatus('Copy restored.');
              }, 'Couldn’t restore this copy. Your data is unchanged.');
            }} />
            <Button style={buttonStyle} label="Cancel" kind="secondary" disabled={busy} onPress={() => { setReview(undefined); setStatus(''); }} />
          </>
        )}
        {(busy || status) && <Text variant="secondary" accessibilityLiveRegion="polite">{busy ? 'Working…' : status}</Text>}
      </View>
    </Section>
  );
}
