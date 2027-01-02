import { Stack } from 'expo-router';
import { SettingsScreen } from '@/components/practice-settings/SettingsScreen';

const options = { title: 'Safety and history' };

export default function PracticeSettings() {
  return (
    <>
      <Stack.Screen options={options} />
      <SettingsScreen />
    </>
  );
}
