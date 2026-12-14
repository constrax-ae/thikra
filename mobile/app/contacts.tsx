import { useLocalSearchParams } from 'expo-router';
import { NewChat, type StartAt } from '../src/Contacts';
import { goBack } from '../src/nav';

const PLACES: StartAt[] = ['list', 'group', 'circle', 'number', 'join', 'broadcast'];

/** New chat: the people you know and every way to start something (tamtim://contacts?start=group opens on one of them). */
export default function NewChatRoute() {
  const { start } = useLocalSearchParams<{ start?: string }>();
  return <NewChat start={PLACES.find(x => x === start) ?? 'list'} onBack={goBack} />;
}
