import {
  HankenGrotesk_300Light,
  HankenGrotesk_400Regular,
  HankenGrotesk_500Medium,
  HankenGrotesk_600SemiBold,
  useFonts,
} from '@expo-google-fonts/hanken-grotesk';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { dataSwitch } from '@/api/client';
import { NotAvailableError } from '@/api/errors';
import { configureNotifications } from '@/lib/alerts';
import { useRunner } from '@/lib/use-runner';
import { LockGate } from '@/lock/LockGate';
import { SettingsProvider } from '@/state/settings';
import '@/watchlist/store';
import { color, font } from '@/theme/tokens';

configureNotifications();

// Asking again won't help when the answer is "not available yet"
const createClient = () =>
  new QueryClient({
    defaultOptions: { queries: { staleTime: 30_000, retry: (count, error) => count < 1 && !(error instanceof NotAvailableError) } },
  });

/** Clears every answer when sample becomes real or back, and asks again when holdings change. */
function useModeCache(client: QueryClient) {
  useEffect(() => {
    let mode = dataSwitch.mode;
    const stop = dataSwitch.subscribe(() => {
      if (dataSwitch.mode === mode) {
        client.invalidateQueries();
        return;
      }
      mode = dataSwitch.mode;
      client.removeQueries({ predicate: (query) => query.queryKey[0] !== mode });
    });
    dataSwitch.ready().catch(() => {});
    return stop;
  }, [client]);
}

export default function RootLayout() {
  const [loaded] = useFonts({ HankenGrotesk_300Light, HankenGrotesk_400Regular, HankenGrotesk_500Medium, HankenGrotesk_600SemiBold });
  const [client] = useState(createClient);
  useModeCache(client);
  useRunner();

  if (!loaded) return null;

  return (
    <SafeAreaProvider>
      <QueryClientProvider client={client}>
        <SettingsProvider>
          <StatusBar style="dark" />
          <LockGate>
            <Stack
              screenOptions={{
                contentStyle: { backgroundColor: color.canvas },
                headerStyle: { backgroundColor: color.canvas },
                headerShadowVisible: false,
                headerTintColor: color.ink,
                headerTitleStyle: { fontFamily: font.semibold, fontSize: 17 },
                headerBackButtonDisplayMode: 'minimal',
              }}
            >
              <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
              <Stack.Screen name="instrument/[id]" options={{ title: '' }} />
              <Stack.Screen name="stock/[code]" options={{ title: 'Stock' }} />
              <Stack.Screen name="practice/index" options={{ title: 'Practice trading' }} />
              <Stack.Screen name="calendar" options={{ title: 'Calendar' }} />
              <Stack.Screen name="tax" options={{ title: 'Tax' }} />
              <Stack.Screen name="connect/ibkr" options={{ title: 'Interactive Brokers' }} />
              <Stack.Screen name="connect/etoro" options={{ title: 'eToro' }} />
              <Stack.Screen name="account/[broker]" options={{ title: 'Type in an account' }} />
              <Stack.Screen
                name="trade"
                options={{
                  presentation: 'formSheet',
                  headerShown: false,
                  sheetAllowedDetents: [0.94],
                  sheetGrabberVisible: true,
                  sheetCornerRadius: 28,
                  contentStyle: { backgroundColor: color.canvas },
                }}
              />
              <Stack.Screen
                name="settings"
                options={{
                  presentation: 'formSheet',
                  headerShown: false,
                  sheetAllowedDetents: [0.94],
                  sheetGrabberVisible: true,
                  sheetCornerRadius: 28,
                  contentStyle: { backgroundColor: color.canvas },
                }}
              />
            </Stack>
          </LockGate>
        </SettingsProvider>
      </QueryClientProvider>
    </SafeAreaProvider>
  );
}
