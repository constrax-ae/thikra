import { useLocalSearchParams } from 'expo-router';
import { SealedScreen } from '../src/Sealed';
import { goBack } from '../src/nav';
import { useMe } from '../src/session';

export default function SealedRoute() {
  const me = useMe();
  const { circleId } = useLocalSearchParams<{ circleId?: string }>();
  const id = Number(circleId);
  return <SealedScreen me={me} circleId={Number.isInteger(id) && id > 0 ? id : undefined} onBack={goBack} />;
}
