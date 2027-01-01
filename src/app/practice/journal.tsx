import { Stack, useLocalSearchParams } from 'expo-router';
import { JournalScreen } from '@/components/journal/JournalScreen';

const options = { title: 'Trade journal' };

export default function PracticeJournal() {
  const { tab } = useLocalSearchParams();
  return (
    <>
      <Stack.Screen options={options} />
      <JournalScreen first={tab === 'real' ? 'real' : 'practice'} />
    </>
  );
}
