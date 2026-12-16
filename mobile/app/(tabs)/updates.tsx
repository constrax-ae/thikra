import { Updates } from '../../src/Status';
import { usePalette } from '../../src/theme';
import { TabPage } from '../../src/TabPage';

// Status (WhatsApp's Updates tab): what family and friends shared in the last 24 hours, and my own.
export default function UpdatesTab() {
  const p = usePalette();
  return <TabPage background={p.paper}><Updates /></TabPage>;
}
