import { useLocalSearchParams } from 'expo-router';
import { Reminders } from '../src/RemindersPage';

// Reminders (TAM-05): from the bell on the chat list, the You page, or a reminder's notification (?id=).
export default function RemindersRoute() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  return <Reminders focus={id ? Number(id) || undefined : undefined} />;
}
