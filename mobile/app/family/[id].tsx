import { useLocalSearchParams } from 'expo-router';
import { FamilyPage } from '../../src/FamilyPage';

/** One family's page, from the Family tab. */
export default function FamilyRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const n = Number(id);
  return <FamilyPage id={Number.isInteger(n) && n > 0 ? n : 0} />;
}
