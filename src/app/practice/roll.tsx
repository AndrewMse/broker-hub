import { useLocalSearchParams } from 'expo-router';
import { readParams } from '@/components/practice-order/params';
import { RollSheet } from '@/components/practice-order/RollSheet';

export default function PracticeRoll() {
  const params = useLocalSearchParams();
  return <RollSheet key={JSON.stringify(params)} params={readParams(params)} />;
}
