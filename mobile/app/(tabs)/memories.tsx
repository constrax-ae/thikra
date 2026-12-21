import { Memory } from '../../src/Memory';
import { openChat } from '../../src/nav';
import { usePalette } from '../../src/theme';
import { TabPage } from '../../src/TabPage';

// The Memory tab, on both phones: the family timeline on its own, so the Family tab is only the families (as WhatsApp's
// Communities page).
export default function MemoriesTab() {
  const p = usePalette();
  return <TabPage background={p.inset}><Memory onOpenCircle={openChat} part="memory" /></TabPage>;
}
