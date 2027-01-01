import { useWindowDimensions } from 'react-native';
import { Segmented } from './Segmented';

export function PortfolioSegments<T extends string>({ options, value, onChange, labels }: {
  options: readonly T[];
  value: T;
  onChange: (value: T) => void;
  labels: Record<T, string>;
}) {
  const { fontScale } = useWindowDimensions();
  const style = fontScale >= 1.35
    ? { flexDirection: 'column' as const, minHeight: options.length * Math.max(44, Math.ceil(20 * fontScale + 18)) + 8 }
    : undefined;
  return <Segmented options={options} value={value} onChange={onChange} labels={labels} style={style} />;
}
