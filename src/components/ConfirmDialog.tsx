import { Modal, Pressable, ScrollView, View } from 'react-native';
import { color, radius, space } from '@/theme/tokens';
import { Text } from './Text';

export interface DialogChoice {
  label: string;
  onPress: () => void;
  tone?: 'primary' | 'danger' | 'secondary';
  disabled?: boolean;
}

interface Props {
  visible: boolean;
  title: string;
  message: string;
  choices: DialogChoice[];
  onCancel: () => void;
  cancelLabel?: string;
  busy?: boolean;
}

/**
 * Plain-language confirmation sheet that scales cleanly with large Dynamic Type
 * and keeps every button at >=48pt touch height.
 */
export function ConfirmDialog({ visible, title, message, choices, onCancel, cancelLabel = 'Cancel', busy = false }: Props) {
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={() => !busy && onCancel()}>
      <View
        style={{
          flex: 1,
          backgroundColor: 'rgba(22, 23, 27, 0.48)',
          justifyContent: 'center',
          padding: space.gutter,
        }}
      >
        <View
          accessibilityViewIsModal
          style={{
            backgroundColor: color.surface,
            borderRadius: radius.panel,
            borderWidth: 1,
            borderColor: color.line,
            maxHeight: '85%',
            overflow: 'hidden',
          }}
        >
          <ScrollView contentContainerStyle={{ padding: 20, gap: 16 }}>
            <View style={{ gap: 8 }}>
              <Text variant="title" accessibilityRole="header">
                {title}
              </Text>
              <Text variant="secondary" tone="inkMuted">
                {message}
              </Text>
            </View>

            <View style={{ gap: 10 }}>
              {choices.map((c) => {
                const kind = c.tone ?? 'primary';
                const bg = kind === 'primary' ? color.accent : kind === 'danger' ? color.loss : color.sunken;
                const fg = kind === 'secondary' ? 'ink' : '#FFFFFF';
                const disabled = busy || Boolean(c.disabled);
                return (
                  <Pressable
                    key={c.label}
                    accessibilityRole="button"
                    accessibilityState={{ disabled }}
                    disabled={disabled}
                    onPress={c.onPress}
                    style={({ pressed }) => ({
                      minHeight: 48,
                      paddingHorizontal: 16,
                      paddingVertical: 12,
                      borderRadius: radius.round,
                      alignItems: 'center',
                      justifyContent: 'center',
                      backgroundColor: bg,
                      borderWidth: kind === 'secondary' ? 1 : 0,
                      borderColor: color.line,
                      opacity: disabled ? 0.45 : pressed ? 0.85 : 1,
                    })}
                  >
                    <Text variant="body" weight="semibold" tone={fg} align="center">
                      {c.label}
                    </Text>
                  </Pressable>
                );
              })}

              <Pressable
                accessibilityRole="button"
                accessibilityState={{ disabled: busy }}
                disabled={busy}
                onPress={onCancel}
                style={({ pressed }) => ({
                  minHeight: 48,
                  paddingHorizontal: 16,
                  paddingVertical: 12,
                  borderRadius: radius.round,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: color.surface,
                  borderWidth: 1,
                  borderColor: color.line,
                  opacity: busy ? 0.45 : pressed ? 0.75 : 1,
                })}
              >
                <Text variant="body" weight="medium" align="center">
                  {cancelLabel}
                </Text>
              </Pressable>
            </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}
