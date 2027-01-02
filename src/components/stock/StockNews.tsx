import { View } from 'react-native';
import { NewsNotice } from '@/components/news/NewsNotice';
import { StoryRow } from '@/components/news/StoryRow';
import { Text } from '@/components/Text';
import { mergeStories } from '@/news/model';
import { useNow, useStories } from '@/news/queries';
import { space } from '@/theme/tokens';

export function StockNews({ code }: { code: string }) {
  const now = useNow();
  const news = useStories([code]);
  const stories = mergeStories([{ code, name: code, held: null, watched: false }], news.byCode).watched.slice(0, 5);
  return (
    <View style={{ gap: space.s }}>
      <Text variant="title" accessibilityRole="header">News</Text>
      <NewsNotice failed={news.failed} offline={news.offline} keptFrom={news.keptFrom} now={now} onRetry={news.refetch} />
      {stories.map((story) => <StoryRow key={story.id} story={story} now={now} />)}
      {!stories.length && !news.failed.length && (
        <Text variant="secondary" tone="inkMuted">{news.loading ? 'Looking for stories…' : 'No recent stories for this stock.'}</Text>
      )}
    </View>
  );
}
