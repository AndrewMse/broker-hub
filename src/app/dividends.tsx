import { Stack } from 'expo-router';
import { DividendsPage } from '@/components/dividends/DividendsPage';

export default function Dividends() {
  return (
    <>
      <Stack.Screen options={{ title: 'Dividends' }} />
      <DividendsPage />
    </>
  );
}
