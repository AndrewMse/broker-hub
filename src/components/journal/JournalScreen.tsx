import { useState } from 'react';
import { Choice, Choices } from '@/components/find/Controls';
import { Page } from './Page';
import { PracticeJournal } from './PracticeJournal';
import { RealJournal } from './RealJournal';

export type Tab = 'practice' | 'real';

const labels: Record<Tab, string> = { practice: 'Practice trades', real: 'Real trades' };

export function JournalScreen({ first }: { first: Tab }) {
  const [tab, setTab] = useState(first);
  return (
    <Page>
      <Choices>
        {(['practice', 'real'] as const).map((t) => (
          <Choice key={t} selected={tab === t} onPress={() => setTab(t)}>
            {labels[t]}
          </Choice>
        ))}
      </Choices>
      {tab === 'practice' ? <PracticeJournal /> : <RealJournal />}
    </Page>
  );
}
