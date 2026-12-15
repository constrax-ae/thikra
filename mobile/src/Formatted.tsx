// A message's words with *bold*, _italic_, ~strike~ and `code` drawn as such, links tappable and @mentions in the
// person's colour: the phone's counterpart of web/src/Formatted.tsx, over the same parser (core/format.ts). Every piece
// is a text node, so whatever a message contains is shown as text and never run as anything else.
import { Fragment, type ReactNode } from 'react';
import { Platform, Text, type TextStyle } from 'react-native';
import { parseFormat, type Seg } from '../../core/format';
import { splitLinks } from '../../core/links';
import { splitMentions } from '../../core/mentions';
import { openWeb } from './browser';
import { colorOf, font, useIsDark, usePalette } from './theme';

// onLinkLongPress: a long press on a link is the message's long press (the menu); without it iOS would open the link on release.
export function Formatted({ text, style, mentions = [], onLinkLongPress, onMention, tail }: { text: string; /** Drawn after the last word, on its line (the room a bubble keeps for its time). */ tail?: ReactNode; style?: TextStyle; mentions?: Array<{ id: number; name: string }>; onLinkLongPress?: () => void;
  /** Tapping someone's name opens the chat with them, as on the web. Left out, a mention is only coloured. */
  onMention?: (userId: number) => void }) {
  const p = usePalette();
  const dark = useIsDark();
  let n = 0;
  const leaf = (s: string): ReactNode[] => splitLinks(s).flatMap(part => {
    if (part.href) {
      const href = part.href;
      return [<Text key={n++} accessibilityRole="link" style={{ color: p.green, textDecorationLine: 'underline' }} onPress={() => { void openWeb(href, p.green).catch(() => {}); }} onLongPress={onLinkLongPress ?? (() => {})}>{part.text}</Text>];
    }
    return splitMentions(part.text, mentions).map(m => (m.id
      ? <Text key={n++} accessibilityRole={onMention ? 'button' : undefined} accessibilityLabel={onMention ? m.text : undefined}
          onPress={onMention && m.id ? () => onMention(m.id!) : undefined} onLongPress={onLinkLongPress ?? (() => {})}
          style={{ color: colorOf(m.id, dark), ...font.medium }}>{m.text}</Text>
      : <Fragment key={n++}>{m.text}</Fragment>));
  });
  const draw = (segs: Seg[]): ReactNode[] => segs.map(x => {
    const k = n++;
    if ('text' in x) return <Fragment key={k}>{leaf(x.text)}</Fragment>;
    const inner = draw(x.children);
    switch (x.style) {
      case 'b': return <Text key={k} style={{ ...font.heavy }}>{inner}</Text>;
      // Tajawal has no italic and iOS will not slant a custom font, so italic words use the system face, which can.
      case 'i': return <Text key={k} style={{ fontFamily: Platform.OS === 'ios' ? 'System' : undefined, fontStyle: 'italic' }}>{inner}</Text>;
      case 's': return <Text key={k} style={{ textDecorationLine: 'line-through' }}>{inner}</Text>;
      default: return <Text key={k} style={{ fontFamily: 'Menlo', fontSize: (style?.fontSize ?? 16) * 0.9, backgroundColor: `${p.ink}14`, writingDirection: 'ltr' }}>{inner}</Text>;
    }
  });
  return <Text style={style}>{draw(parseFormat(text))}{tail}</Text>;
}
