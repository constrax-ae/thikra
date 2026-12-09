import { Contacts } from '../src/Contacts';
import { goBack } from '../src/nav';

export default function ContactsRoute() {
  return <Contacts onBack={goBack} />;
}
