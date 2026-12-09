import { Devices } from '../src/Devices';
import { goBack } from '../src/nav';

export default function DevicesRoute() {
  return <Devices onBack={goBack} />;
}
