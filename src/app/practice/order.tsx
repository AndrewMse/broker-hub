import { useLocalSearchParams } from 'expo-router';
import { OrderSheet } from '@/components/practice-order/OrderSheet';
import { readParams } from '@/components/practice-order/params';

export default function PracticeOrder() {
  const params = useLocalSearchParams();
  // Other parameters are another order: nothing of the last one carries over
  return <OrderSheet key={JSON.stringify(params)} params={readParams(params)} />;
}
