import { Memory } from '../../src/Memory';
import { openChat } from '../../src/nav';
import { usePalette } from '../../src/theme';
import { TabPage } from '../../src/TabPage';

// The Family tab: only the families; each family's memories are on its own page (Archive).
// The page colour is set here: the iPhone's system tab bar gives a screen no background of its own (the top was white).
export default function MemoryTab() {
  const p = usePalette();
  return <TabPage background={p.inset}><Memory onOpenCircle={openChat} part="family" /></TabPage>;
}
