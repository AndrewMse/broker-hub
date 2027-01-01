import { ActivityIndicator, View } from 'react-native';
import { NotAvailableError } from '@/api/errors';
import { color } from '@/theme/tokens';
import { Button } from './Button';
import { Text } from './Text';

export function Loading() {
  return (
    <View style={{ paddingVertical: 48, alignItems: 'center' }}>
      <ActivityIndicator color={color.accent} />
    </View>
  );
}

/** A screen that can't work with real data yet says so, and never shows the sample instead. */
export function NotAvailable({ message = new NotAvailableError().message }: { message?: string }) {
  return (
    <View style={{ paddingVertical: 40, alignItems: 'center' }}>
      <Text variant="body" align="center">
        {message}
      </Text>
    </View>
  );
}

export function LoadError({ what, error, onRetry }: { what: string; error?: unknown; onRetry: () => void }) {
  if (error instanceof NotAvailableError) return <NotAvailable />;
  return (
    <View style={{ paddingVertical: 40, gap: 16, alignItems: 'center' }}>
      <Text variant="body" align="center">
        Couldn’t load {what}.
      </Text>
      <Text variant="secondary" tone="inkMuted" align="center">
        Check your connection, then try again.
      </Text>
      <Button label="Try again" kind="secondary" onPress={onRetry} style={{ paddingHorizontal: 28 }} />
    </View>
  );
}
