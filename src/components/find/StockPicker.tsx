import { useState } from 'react';
import { View } from 'react-native';
import { Text } from '@/components/Text';
import { useFindSearch } from '@/find/queries';
import { useWatchlist } from '@/watchlist/queries';
import { cleanCode, validCode } from '@/watchlist/model';
import type { BookAccount } from '@/book/types';
import { Choice, Choices, Field, stack } from './Controls';

export function StockPicker({ accounts, onPick }: { accounts: BookAccount[]; onPick: (code: string) => void }) {
  const [text, setText] = useState('');
  const [submitted, setSubmitted] = useState('');
  const [open, setOpen] = useState(false);
  const search = useFindSearch(submitted);
  const watch = useWatchlist();
  const holdings = [...new Set(accounts.flatMap((account) => account.holdings.flatMap((holding) => {
    const code = cleanCode(holding.code ?? '');
    return (holding.form === 'share' || holding.form === 'etf') && holding.qty > 0 && validCode(code) ? [code] : [];
  })))].sort();

  function pick(code: string) {
    onPick(code);
    setOpen(false);
    setText('');
    setSubmitted('');
  }

  return (
    <View style={stack}>
      <Choice selected={open} onPress={() => setOpen(!open)}>{open ? 'Close stock picker' : 'Choose a stock'}</Choice>
      {open && <>
        <Field label="Stock name or code" value={text} onChange={(value) => { setText(value); setSubmitted(''); }} />
        <Choices>
          {text.trim().length > 0 && <Choice onPress={() => setSubmitted(text.trim())}>Search Yahoo</Choice>}
          {validCode(cleanCode(text)) && <Choice onPress={() => pick(cleanCode(text))}>Use {cleanCode(text)} as the code</Choice>}
        </Choices>
        {!!submitted && (
          search.isPending ? <Text>Searching…</Text> :
          search.isError ? <><Text>{search.error.message}</Text><Choice onPress={() => void search.refetch()}>Retry search</Choice></> :
          search.data?.length ? search.data.slice(0, 10).map((item) =>
            <Choice key={item.code} onPress={() => pick(item.code)}>{item.code} · {item.name} · {item.exchange}</Choice>,
          ) : <Text>No matching stocks.</Text>
        )}
        {holdings.length > 0 && <><Text weight="semibold">Your holdings</Text><Choices>{holdings.map((code) =>
          <Choice key={code} onPress={() => pick(code)}>{code}</Choice>,
        )}</Choices></>}
        <Text weight="semibold">Watchlist</Text>
        {watch.isError ? <Text>Couldn’t read the watchlist.</Text> : watch.isPending ? <Text>Loading watchlist…</Text> :
          watch.data?.length ? <Choices>{watch.data.map(({ code }) =>
            <Choice key={code} onPress={() => pick(code)}>{code}</Choice>,
          )}</Choices> : <Text>Your watchlist is empty.</Text>}
      </>}
    </View>
  );
}
