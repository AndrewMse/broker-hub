import { Text as RNText, type TextProps } from 'react-native';
import { color, font, type, type TypeVariant } from '@/theme/tokens';

interface Props extends TextProps {
  variant?: TypeVariant;
  tone?: keyof typeof color | (string & {});
  weight?: keyof typeof font;
  align?: 'left' | 'right' | 'center';
}

/** Large to begin with: at the phone's biggest text sizes these would break in the middle of a word or an amount */
const largest: Partial<Record<TypeVariant, number>> = { hero: 1.4, value: 1.5, title: 1.5 };

export function Text({ variant = 'body', tone = 'ink', weight, align, style, ...rest }: Props) {
  const c = tone in color ? color[tone as keyof typeof color] : tone;
  return (
    <RNText
      maxFontSizeMultiplier={largest[variant]}
      {...rest}
      style={[
        type[variant],
        { color: c, fontVariant: ['tabular-nums'] },
        weight && { fontFamily: font[weight] },
        align && { textAlign: align },
        style,
      ]}
    />
  );
}
