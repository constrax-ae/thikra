// A message's words with *bold*, _italic_, ~strike~ and `code` drawn as such, links tappable and @mentions in the
// person's colour: the phone's counterpart of web/src/Formatted.tsx, over the same parser (core/format.ts). Every piece
// is a text node, so whatever a message contains is shown as text and never run as anything else.
import { Fragment, type ReactNode } from 'react';
import { Platform, type TextStyle } from 'react-native';
import { MONO, Text } from './Text';
import { parseFormat, type Seg } from '../../core/format';
import { splitLinks } from '../../core/links';
import { splitMentions } from '../../core/mentions';
import { openWeb } from './browser';
import { colorOf, font, useIsDark, usePalette } from './theme';

// onLinkLongPress: a long press on a link is the message's long press (the menu); without it iOS would open the link on release.
export function Formatted({ text, style, mentions = [], onLinkLongPress, onMention, tail, mark }: { text: string; /** Words searched for in the chat: shown on yellow, as WhatsApp marks them. */ mark?: string; /** Drawn after the last word, on its line (the room a bubble keeps for its time). */ tail?: ReactNode; style?: TextStyle; mentions?: Array<{ id: number; name: string }>; onLinkLongPress?: () => void;
  /** Tapping someone's name opens the chat with them, as on the web. Left out, a mention is only coloured. */
  onMention?: (userId: number) => void }) {
  const p = usePalette();
  const dark = useIsDark();
  let n = 0;
  const needle = mark?.trim().toLowerCase() ?? '';
  // Each place the searched words appear, on yellow; the rest as it was.
  const marked = (s: string): ReactNode => {
    if (!needle) return s;
    const low = s.toLowerCase(), out: ReactNode[] = [];
    let at = 0;
    for (let i = low.indexOf(needle); i >= 0; i = low.indexOf(needle, at)) {
      if (i > at) out.push(s.slice(at, i));
      out.push(<Text key={`m${n++}`} style={{ backgroundColor: '#ffeb3b', color: '#111b21' }}>{s.slice(i, i + needle.length)}</Text>);
      at = i + needle.length;
    }
    if (!out.length) return s;
    if (at < s.length) out.push(s.slice(at));
    return out;
  };
  const leaf = (s: string): ReactNode[] => splitLinks(s).flatMap(part => {
    if (part.href) {
      const href = part.href;
      return [<Text key={n++} accessibilityRole="link" style={{ color: p.green, textDecorationLine: 'underline' }} onPress={() => { void openWeb(href, p.green).catch(() => {}); }} onLongPress={onLinkLongPress ?? (() => {})}>{marked(part.text)}</Text>];
    }
    return splitMentions(part.text, mentions).map(m => (m.id
      ? <Text key={n++} accessibilityRole={onMention ? 'button' : undefined} accessibilityLabel={onMention ? m.text : undefined}
          onPress={onMention && m.id ? () => onMention(m.id!) : undefined} onLongPress={onLinkLongPress ?? (() => {})}
          style={{ color: colorOf(m.id, dark), ...font.medium }}>{m.text}</Text>
      : <Fragment key={n++}>{marked(m.text)}</Fragment>));
  });
  const draw = (segs: Seg[]): ReactNode[] => segs.map(x => {
    const k = n++;
    if ('text' in x) return <Fragment key={k}>{leaf(x.text)}</Fragment>;
    const inner = draw(x.children);
    switch (x.style) {
      case 'b': return <Text key={k} style={{ ...font.heavy }}>{inner}</Text>;
      // The phone's own font has a true italic on both systems.
      case 'i': return <Text key={k} style={{ fontStyle: 'italic' }}>{inner}</Text>;
      case 's': return <Text key={k} style={{ textDecorationLine: 'line-through' }}>{inner}</Text>;
      default: return <Text key={k} style={{ fontFamily: MONO, fontSize: (style?.fontSize ?? 16) * 0.9, backgroundColor: `${p.ink}14`, writingDirection: 'ltr' }}>{inner}</Text>;
    }
  });
  return <Text style={style}>{draw(parseFormat(text))}{tail}</Text>;
}
