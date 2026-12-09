import { Memory } from '../../src/Memory';
import { openChat } from '../../src/nav';

export default function MemoryTab() {
  return <Memory onOpenCircle={openChat} />;
}
