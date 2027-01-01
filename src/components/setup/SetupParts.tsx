import type { ReactNode } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Broker } from '@/api/types';
import { BrokerDisc } from '@/components/BrokerDisc';
import { Button } from '@/components/Button';
import { Text } from '@/components/Text';
import type { ProblemGuidance } from '@/logic/connect-problems';
import { color, flagPalette, font, radius, space } from '@/theme/tokens';

export function SetupScaffold({
  broker,
  intro,
  steps,
  extraGuide,
  fields,
  canTest,
  isTested,
  busyAction,
  problem,
  unavailableMessage,
  onTest,
  onConnect,
  onTypeInstead,
}: {
  broker: Broker;
  intro: string;
  steps: ReactNode[];
  extraGuide?: ReactNode;
  fields: ReactNode;
  canTest: boolean;
  isTested: boolean;
  busyAction: 'testing' | 'connecting' | null;
  problem: ProblemGuidance | null;
  unavailableMessage: string | null;
  onTest: () => void;
  onConnect: () => void;
  /** Left out for a connected account: only Disconnect, which asks, turns one into a typed one */
  onTypeInstead?: () => void;
}) {
  const insets = useSafeAreaInsets();
  const busy = busyAction !== null;

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          paddingHorizontal: space.gutter,
          paddingTop: 12,
          paddingBottom: insets.bottom + 36,
          gap: space.xl,
        }}
      >
        <View
          style={{
            backgroundColor: color.surface,
            borderRadius: radius.panel,
            borderWidth: 1,
            borderColor: color.line,
            padding: 16,
            gap: 12,
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <BrokerDisc broker={broker} size={40} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text variant="body" weight="semibold">
                Connect {broker.name}
              </Text>
              <Text variant="small" tone="gain">
                Read-only · Cannot place orders
              </Text>
            </View>
          </View>
          <Text variant="secondary" tone="inkMuted">
            {intro}
          </Text>
        </View>

        <View style={{ gap: space.m }}>
          <Text variant="title" accessibilityRole="header">
            How to set it up
          </Text>
          <View
            style={{
              backgroundColor: color.surface,
              borderRadius: radius.panel,
              borderWidth: 1,
              borderColor: color.line,
              padding: 16,
              gap: 14,
            }}
          >
            {steps.map((step, i) => (
              <View key={i} style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12 }}>
                <View
                  style={{
                    width: 26,
                    height: 26,
                    borderRadius: 13,
                    backgroundColor: color.accentSoft,
                    alignItems: 'center',
                    justifyContent: 'center',
                    marginTop: 1,
                  }}
                >
                  <Text variant="small" weight="semibold" tone="accent">
                    {i + 1}
                  </Text>
                </View>
                <View style={{ flex: 1 }}>{step}</View>
              </View>
            ))}
            {extraGuide}
          </View>
        </View>

        <View style={{ gap: space.m }}>
          <View style={{ gap: 4 }}>
            <Text variant="title" accessibilityRole="header">
              Enter your details
            </Text>
            <Text variant="small" weight="regular" tone="inkMuted">
              Saved only in this iPhone’s Keychain after connecting, never shown again, and cleared when you leave this screen.
            </Text>
          </View>

          <View
            style={{
              backgroundColor: color.surface,
              borderRadius: radius.panel,
              borderWidth: 1,
              borderColor: color.line,
              padding: 16,
              gap: 16,
            }}
          >
            {fields}
          </View>

          {problem && (
            <View
              accessibilityRole="alert"
              style={{
                backgroundColor: flagPalette.high.bg,
                borderRadius: radius.row,
                borderWidth: 1,
                borderColor: 'rgba(194, 58, 77, 0.25)',
                padding: 14,
                gap: 6,
              }}
            >
              <Text variant="secondary" weight="semibold" tone={flagPalette.high.fg}>
                {problem.title}
              </Text>
              <Text variant="secondary" tone={flagPalette.high.fg}>
                {problem.nextStep}
              </Text>
            </View>
          )}

          {unavailableMessage && (
            <View
              accessibilityRole="alert"
              style={{
                backgroundColor: flagPalette.warn.bg,
                borderRadius: radius.row,
                padding: 14,
                gap: 4,
              }}
            >
              <Text variant="secondary" weight="semibold" tone={flagPalette.warn.fg}>
                {unavailableMessage}
              </Text>
            </View>
          )}

          {isTested && !problem && !unavailableMessage && (
            <View
              accessibilityRole="alert"
              style={{
                backgroundColor: '#DDF4F4',
                borderRadius: radius.row,
                padding: 14,
                gap: 4,
              }}
            >
              <Text variant="secondary" weight="semibold" tone="gain">
                Connection test succeeded.
              </Text>
              <Text variant="secondary" tone="ink">
                Tap Connect below to fetch your holdings and save the key on this phone.
              </Text>
            </View>
          )}

          <View style={{ gap: 10 }}>
            <Button
              label={busyAction === 'testing' ? 'Testing connection…' : 'Test the connection'}
              kind={isTested ? 'secondary' : 'primary'}
              disabled={!canTest || busy}
              onPress={onTest}
            />
            <Button
              label={busyAction === 'connecting' ? 'Connecting…' : 'Connect'}
              kind="primary"
              disabled={!isTested || busy}
              onPress={onConnect}
            />
          </View>
        </View>

        {onTypeInstead && (
          <Pressable
            accessibilityRole="button"
            disabled={busy}
            onPress={onTypeInstead}
            style={({ pressed }) => ({
              minHeight: 48,
              paddingHorizontal: 16,
              paddingVertical: 12,
              borderRadius: radius.row,
              backgroundColor: color.surface,
              borderWidth: 1,
              borderColor: color.line,
              alignItems: 'center',
              justifyContent: 'center',
              opacity: busy ? 0.45 : pressed ? 0.75 : 1,
            })}
          >
            <Text variant="secondary" weight="medium" tone="accent" align="center">
              Prefer not to connect? Type in {broker.shortName} holdings by hand
            </Text>
          </Pressable>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

export function SecretField({
  label,
  hint,
  value,
  onChangeText,
  placeholder,
  masked = true,
  editable = true,
}: {
  label: string;
  hint?: string;
  value: string;
  onChangeText: (next: string) => void;
  placeholder?: string;
  masked?: boolean;
  editable?: boolean;
}) {
  return (
    <View style={{ gap: 6 }}>
      <Text variant="secondary" weight="semibold">
        {label}
      </Text>
      {hint ? (
        <Text variant="small" weight="regular" tone="inkMuted">
          {hint}
        </Text>
      ) : null}
      <TextInput
        accessibilityLabel={label}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={color.inkMuted}
        editable={editable}
        secureTextEntry={masked}
        autoCorrect={false}
        spellCheck={false}
        autoCapitalize="none"
        autoComplete="off"
        textContentType="none"
        importantForAutofill="no"
        smartInsertDelete={false}
        style={{
          minHeight: 48,
          backgroundColor: color.sunken,
          borderRadius: radius.control,
          borderWidth: 1,
          borderColor: color.line,
          paddingHorizontal: 14,
          paddingVertical: 12,
          fontFamily: font.regular,
          fontSize: 16,
          color: color.ink,
        }}
      />
    </View>
  );
}
