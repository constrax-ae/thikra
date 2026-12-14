import { View } from 'react-native';
import { Memory } from '../../src/Memory';
import { openChat } from '../../src/nav';
import { usePalette } from '../../src/theme';

// The page colour is set here: the iPhone's system tab bar gives a screen no background of its own (the top was white).
export default function MemoryTab() {
  const p = usePalette();
  return <View style={{ flex: 1, backgroundColor: p.inset }}><Memory onOpenCircle={openChat} /></View>;
}
