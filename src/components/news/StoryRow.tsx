import { useState } from 'react';
import { Linking, Pressable } from 'react-native';
import { Text } from '@/components/Text';
import { ageOf } from '@/news/model';
import { httpsArticle } from '@/prices/news';
import type { Story } from '@/prices/types';
import { color, radius, space } from '@/theme/tokens';

/** One story, opening in the phone's browser. `lines` say why it is here. */
export function StoryRow({ story, now, lines = [] }: { story: Story; now: number; lines?: string[] }) {
  const [failed, setFailed] = useState(false);
  const open = () => {
    if (!httpsArticle(story.url)) return setFailed(true);
    setFailed(false);
    Linking.openURL(story.url).catch(() => setFailed(true));
  };
  return (
    <Pressable
      accessibilityRole="link" accessibilityHint="Opens in your browser" onPress={open}
      style={({ pressed }) => ({
        gap: space.xs, padding: space.m, minHeight: 44, backgroundColor: color.surface, borderRadius: radius.row,
        borderWidth: 1, borderColor: color.line, opacity: pressed ? 0.7 : 1,
      })}
    >
      <Text>{story.title}</Text>
      <Text variant="secondary" tone="inkMuted">{story.source} · {ageOf(story.at, now)}</Text>
      {lines.map((line) => <Text key={line} variant="small" tone="accent">{line}</Text>)}
      {failed && <Text variant="small" tone="loss" accessibilityRole="alert">Couldn’t open this story.</Text>}
    </Pressable>
  );
}
