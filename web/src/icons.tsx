import logoEn from './brand/logo-en.svg';
import logoEnDark from './brand/logo-en-dark.svg';
import logoAr from './brand/logo-ar.svg';
import logoArDark from './brand/logo-ar-dark.svg';
import { useI18n } from './i18n';
// One line-icon set for the whole app (replaces emoji, which render differently on every phone and look cheap).
// 24×24, 1.75 stroke, currentColor: icons take the text colour, so they follow the light and dark themes automatically.
import type { ReactElement } from 'react';

export type IconName =
  | 'chats' | 'memory' | 'you' | 'star' | 'key' | 'lock' | 'palette' | 'bell'
  | 'storage' | 'phone' | 'laptop' | 'help' | 'heart' | 'tools' | 'search' | 'image' | 'pin' | 'archive'
  | 'alert' | 'refresh' | 'globe' | 'check'
  | 'video' | 'mic' | 'file' | 'group' | 'mute' | 'ban' | 'forward' | 'down' | 'attach' | 'stop' | 'send' | 'chevron' | 'check-double' | 'clock' | 'play' | 'pause' | 'smile'
  | 'plus' | 'plus-circle' | 'arrow-out' | 'more' | 'envelope' | 'sparkle' | 'link'
  | 'book' | 'upload' | 'calendar' | 'trash' | 'arrow-back' | 'album'
  | 'x' | 'copy' | 'pen' | 'cake' | 'star-fill' | 'shield' | 'snow' | 'call'
  | 'chart' | 'location' | 'once' | 'eye' | 'qr' | 'megaphone' | 'mic-off' | 'sticker'
  | 'info' | 'reply' | 'camera' | 'headphones' | 'chat-plus' | 'chevron-end' | 'filter' | 'doc'
  | 'rotate' | 'crop' | 'arrow-start' | 'arrow-end' | 'undo' | 'mosaic' | 'scissors' | 'list' | 'wave' | 'status' | 'heart-fill'
  | 'call-end' | 'video-off' | 'caret' | 'expand' | 'shrink' | 'arrow-up-left' | 'user-plus';

const paths: Record<IconName, ReactElement> = {
  // Call window: the hang-up handset lying flat, the camera crossed out, a small filled caret, the full-screen and back corners.
  'call-end': <path d="M3.2 14.6c-.5-.5-.5-1.3 0-1.8C5.6 10.6 8.7 9.5 12 9.5s6.4 1.1 8.8 3.3c.5.5.5 1.3 0 1.8l-1.6 1.6c-.4.4-1.1.5-1.6.2l-2-1.2c-.4-.3-.6-.7-.6-1.2v-1.6a12 12 0 0 0-6 0V14c0 .5-.2.9-.6 1.2l-2 1.2c-.5.3-1.2.2-1.6-.2z" fill="currentColor" stroke="none" />,
  'video-off': <><path d="M15 9.5V8.5A2.5 2.5 0 0 0 12.5 6H8M3.6 6.7A2.5 2.5 0 0 0 3 8.5v7A2.5 2.5 0 0 0 5.5 18h7a2.5 2.5 0 0 0 2.3-1.5" /><path d="m15 11 5.5-3.2v8.4L15 13" /><path d="m3 3 18 18" /></>,
  caret: <path d="M7.5 10h9L12 15z" fill="currentColor" />,
  expand: <><path d="M4 10V5.5A1.5 1.5 0 0 1 5.5 4H10" /><path d="M4 4l6 6" /><rect x="13" y="13" width="7" height="6" rx="1" fill="currentColor" /></>,
  shrink: <><path d="M10 4v4.5A1.5 1.5 0 0 1 8.5 10H4" /><path d="M10 10 4 4" /><rect x="13" y="13" width="7" height="6" rx="1" fill="currentColor" /></>,
  'arrow-up-left': <><path d="M17 17 7 7" /><path d="M7 15V7h8" /></>,
  // Add participant (a group call): a person with a plus.
  'user-plus': <><circle cx="10" cy="8" r="3.6" /><path d="M3.5 20c1-3.3 3.5-5 6.5-5s5.5 1.7 6.5 5" /><path d="M19 8v6M16 11h6" /></>,
  // Status (WhatsApp's Updates): a ring broken into arcs around a dot.
  status: <><path d="M12 3a9 9 0 0 1 8.2 5.3" /><path d="M20.9 13a9 9 0 0 1-4.4 6.8" /><path d="M12.9 20.96a9 9 0 0 1-8.7-4.9" /><path d="M3.1 12a9 9 0 0 1 5.4-8.3" /><circle cx="12" cy="12" r="3.6" fill="currentColor" /></>,
  'heart-fill': <path d="M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.2a4.3 4.3 0 0 1 7.5 2.6C19.5 15.4 12 20 12 20z" fill="currentColor" />,
  info: <><circle cx="12" cy="12" r="9" /><path d="M12 11v5.5M12 7.6v.2" /></>,
  reply: <><path d="M9.5 6 4 11.5 9.5 17" /><path d="M4.5 11.5H14a6 6 0 0 1 6 6V19" /></>,
  camera: <><path d="M4 8.5A1.5 1.5 0 0 1 5.5 7h2.2l1.5-2h5.6l1.5 2h2.2A1.5 1.5 0 0 1 20 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5z" /><circle cx="12" cy="12.8" r="3.4" /></>,
  headphones: <><path d="M4 15v-2a8 8 0 0 1 16 0v2" /><rect x="3.5" y="14" width="4" height="6" rx="1.5" /><rect x="16.5" y="14" width="4" height="6" rx="1.5" /></>,
  'chat-plus': <><path d="M20 11.5a8 8 0 0 1-11.8 7L4 19.6l1.1-4A8 8 0 1 1 20 11.5z" /><path d="M12 8.2v6.6M8.7 11.5h6.6" /></>,
  'chevron-end': <path d="m9.5 6 6 6-6 6" />,
  filter: <><path d="M4 7h16M7 12h10M10 17h4" /></>,
  doc: <><path d="M6.5 3.5h7L18 8v11a1.5 1.5 0 0 1-1.5 1.5h-10A1.5 1.5 0 0 1 5 19V5a1.5 1.5 0 0 1 1.5-1.5z" /><path d="M13.5 3.5V8H18M8.5 12.5h7M8.5 16h5" /></>,
  rotate: <><path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3" /><path d="M4.5 3.5v3.7h3.7" /></>,
  crop: <><path d="M7 3v14h14" /><path d="M3 7h14v14" /></>,
  undo: <><path d="M4 9h11a5 5 0 0 1 0 10h-6" /><path d="M8 5 4 9l4 4" /></>,
  mosaic: <><rect x="3.5" y="3.5" width="7" height="7" rx="1" /><rect x="13.5" y="3.5" width="7" height="7" rx="1" /><rect x="3.5" y="13.5" width="7" height="7" rx="1" /><rect x="13.5" y="13.5" width="7" height="7" rx="1" /></>,
  scissors: <><circle cx="6" cy="6" r="2.5" /><circle cx="6" cy="18" r="2.5" /><path d="M8 7.5 20 18M8 16.5 20 6" /></>,
  list: <><path d="M4 6h16M4 12h16M4 18h10" /></>,
  wave: <path d="M3 11v2M7 8v8M11 5v14M15 9v6M19 7v10M23 11v2" transform="translate(-1 0)" />,
  'arrow-start': <><path d="M19 12H5.5" /><path d="m11 6-6 6 6 6" /></>,
  'arrow-end': <><path d="M5 12h13.5" /><path d="m13 6 6 6-6 6" /></>,
  chats: <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v8a2.5 2.5 0 0 1-2.5 2.5H10l-4.5 4v-4H6.5A2.5 2.5 0 0 1 4 13.5z" />,
  memory: <><path d="M12 21v-7" /><path d="M12 14c-3.5 0-6-2.3-6-5.3C6 5.5 8.7 3 12 3s6 2.5 6 5.7c0 3-2.5 5.3-6 5.3z" /><path d="M9 21h6" /></>,
  you: <><circle cx="12" cy="8" r="4" /><path d="M4.5 20.5c1.2-3.6 4-5.5 7.5-5.5s6.3 1.9 7.5 5.5" /></>,
  star: <path d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z" />,
  key: <><circle cx="8" cy="15" r="4" /><path d="m11 12 8.5-8.5M16 7l2.5 2.5M14 9l2 2" /></>,
  lock: <><rect x="5" y="10.5" width="14" height="10" rx="2" /><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3" /></>,
  palette: <><path d="M12 3a9 9 0 1 0 0 18c1.1 0 1.8-.9 1.8-1.9 0-.5-.2-.9-.5-1.3-.3-.3-.5-.8-.5-1.3 0-1 .8-1.8 1.8-1.8H17a4 4 0 0 0 4-4C21 6.5 17 3 12 3z" /><circle cx="7.5" cy="11.5" r="1" /><circle cx="10.5" cy="7.5" r="1" /><circle cx="15" cy="8" r="1" /></>,
  bell: <><path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2H4.5z" /><path d="M10 21h4" /></>,
  storage: <><ellipse cx="12" cy="6" rx="7" ry="2.5" /><path d="M5 6v12c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5V6" /><path d="M5 12c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5" /></>,
  phone: <><rect x="7" y="2.5" width="10" height="19" rx="2.5" /><path d="M11 18.5h2" /></>,
  laptop: <><rect x="4" y="5" width="16" height="11" rx="1.5" /><path d="M2.5 19h19" /></>,
  help: <><circle cx="12" cy="12" r="9" /><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6" /><path d="M12 17h.01" /></>,
  heart: <path d="M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.2a4.3 4.3 0 0 1 7.5 2.6C19.5 15.4 12 20 12 20z" />,
  tools: <path d="M14.5 6.5a4 4 0 0 0 5 5l-8 8a2.1 2.1 0 0 1-3-3l8-8a4 4 0 0 0-2-2z" />,
  search: <><circle cx="11" cy="11" r="6.5" /><path d="m20 20-4.2-4.2" /></>,
  image: <><rect x="3.5" y="4.5" width="17" height="15" rx="2" /><circle cx="9" cy="10" r="1.5" /><path d="m20.5 16-5-5-8.5 8.5" /></>,
  pin: <><path d="M9 3.5h6l-1 6 3 3H7l3-3z" /><path d="M12 12.5V21" /></>,
  call: <path d="M6.6 3.5h2.8l1.4 4-1.8 1.4a11 11 0 0 0 5.1 5.1l1.4-1.8 4 1.4v2.8a2 2 0 0 1-2.2 2A15.500 15.500 0 0 1 4.600 5.700 2 2 0 0 1 6.600 3.500z" />,
  archive: <><rect x="3.5" y="4" width="17" height="4.5" rx="1" /><path d="M5 8.5V19a1.5 1.5 0 0 0 1.5 1.5h11A1.5 1.5 0 0 0 19 19V8.5" /><path d="M10 12.5h4" /></>,
  alert: <><circle cx="12" cy="12" r="9" /><path d="M12 7.5v5.5" /><path d="M12 16.5h.01" /></>,
  refresh: <><path d="M20 12a8 8 0 1 1-2.3-5.6" /><path d="M20 4v4.5h-4.5" /></>,
  globe: <><circle cx="12" cy="12" r="9" /><path d="M3.5 9.5h17M3.5 14.5h17" /><path d="M12 3c2.2 2.4 3.3 5.4 3.3 9s-1.1 6.6-3.3 9c-2.2-2.4-3.3-5.4-3.3-9S9.8 5.4 12 3z" /></>,
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  'check-double': <><path d="m2 12.5 4.5 4.5L13 8.5" /><path d="m11 16 1 1 9.5-9.5" /></>,
  clock: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>,
  play: <path d="M8 5.5v13l11-6.5z" fill="currentColor" stroke="none" />,
  smile: <><circle cx="12" cy="12" r="9" /><path d="M8.5 14.5a4.5 4.5 0 0 0 7 0" /><path d="M9 9.5h.01M15 9.5h.01" /></>,
  pause: <><rect x="7" y="5.5" width="3.5" height="13" rx="1" fill="currentColor" stroke="none" /><rect x="13.5" y="5.5" width="3.5" height="13" rx="1" fill="currentColor" stroke="none" /></>,
  video: <><rect x="3" y="6" width="12" height="12" rx="2.5" /><path d="m15 11 5.5-3.2v8.4L15 13z" /></>,
  mic: <><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0" /><path d="M12 18v3" /></>,
  file: <><path d="M6 3.5h7l5 5V20a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 6 20z" /><path d="M13 3.5V9h5" /></>,
  group: <><circle cx="9" cy="8" r="3.2" /><path d="M3.5 19c.9-2.8 3-4.3 5.5-4.3s4.6 1.5 5.5 4.3" /><path d="M16 5.5a3.2 3.2 0 0 1 0 6.1" /><path d="M17.5 14.9c1.6.6 2.7 1.9 3.3 3.6" /></>,
  mute: <><path d="M6 16.5V11a6 6 0 0 1 8.7-5.3" /><path d="M18 11v5.5l1.5 2H4.5" /><path d="M10 21h4" /><path d="m4 3 16 18" /></>,
  ban: <><circle cx="12" cy="12" r="9" /><path d="m6 6 12 12" /></>,
  forward: <><path d="m14 5 6 5-6 5" /><path d="M20 10H9a5 5 0 0 0-5 5v4" /></>,
  down: <><path d="M12 4.5v14" /><path d="m6 13 6 6 6-6" /></>,
  chevron: <path d="m7.5 9.75 4.5 5 4.5-5" />,
  attach: <path d="M19 11.5 12.2 18.3a4.5 4.5 0 0 1-6.4-6.4l7.3-7.3a3 3 0 0 1 4.3 4.3l-7.3 7.3a1.5 1.5 0 0 1-2.1-2.1l6.5-6.5" />,
  stop: <rect x="6.5" y="6.5" width="11" height="11" rx="2" fill="currentColor" stroke="none" />,
  plus: <path d="M12 5v14M5 12h14" />,
  'plus-circle': <><circle cx="12" cy="12" r="8.5" /><path d="M12 8.5v7M8.5 12h7" /></>,
  'arrow-out': <><path d="M7.5 16.5 16.5 7.5" /><path d="M9 7.5h7.5V15" /></>,
  more: <><circle cx="5.5" cy="12" r="1.1" fill="currentColor" /><circle cx="12" cy="12" r="1.1" fill="currentColor" /><circle cx="18.5" cy="12" r="1.1" fill="currentColor" /></>,
  envelope: <><rect x="3.5" y="5.5" width="17" height="13" rx="2" /><path d="m4 7 8 6 8-6" /></>,
  sparkle: <><path d="M11 3.5c.7 4.6 2 5.9 6.5 6.5-4.5.7-5.8 2-6.5 6.5-.7-4.5-2-5.8-6.5-6.5 4.5-.6 5.8-1.9 6.5-6.5z" /><path d="M18.5 14.5c.3 1.9 1 2.6 3 3-2 .3-2.7 1-3 3-.3-2-1-2.7-3-3 2-.4 2.7-1.1 3-3z" /></>,
  link: <><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" /><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" /></>,
  book: <><path d="M4 5.5A1.5 1.5 0 0 1 5.5 4H11v16H5.5A1.5 1.5 0 0 1 4 18.5z" /><path d="M20 5.5A1.5 1.5 0 0 0 18.5 4H13v16h5.5a1.5 1.5 0 0 0 1.5-1.5z" /></>,
  upload: <><path d="M12 15.5V4" /><path d="m7.5 8.5 4.5-4.5 4.5 4.5" /><path d="M4.5 15v3a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-3" /></>,
  calendar: <><rect x="4" y="5" width="16" height="15" rx="2" /><path d="M4 9.5h16M8.5 3v4M15.5 3v4" /></>,
  trash: <><path d="M4.5 7h15" /><path d="M9.5 7V4.5h5V7" /><path d="M6.5 7l.8 12a1.5 1.5 0 0 0 1.5 1.4h6.4a1.5 1.5 0 0 0 1.5-1.4l.8-12" /></>,
  'arrow-back': <><path d="M19 12H5.5" /><path d="m11 6-6 6 6 6" /></>,
  album: <><rect x="3.5" y="3.5" width="17" height="17" rx="2.5" /><circle cx="9" cy="9" r="1.8" /><path d="m20.5 15-4.5-4.5-9 9" /></>,
  x: <path d="M6 6l12 12M18 6 6 18" />,
  copy: <><rect x="8.5" y="8.5" width="11.5" height="11.5" rx="2" /><path d="M15.5 8.5V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v7.5a2 2 0 0 0 2 2h2.5" /></>,
  pen: <><path d="M15.5 4.5 19.5 8.5 8.5 19.5H4.5v-4z" /><path d="m13 7 4 4" /></>,
  cake: <><path d="M4.5 20.5h15v-6a2 2 0 0 0-2-2h-11a2 2 0 0 0-2 2z" /><path d="M4.5 16c1.5 1 3 1 4.5 0s3-1 4.5 0 3 1 4.5 0 1.5-.5 1.5-.5" /><path d="M12 12.5V9" /><path d="M12 6.5c-.8-.6-.8-1.6 0-3 .8 1.4.8 2.4 0 3z" /></>,
  'star-fill': <path d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z" fill="currentColor" />,
  shield: <><path d="M12 3 5 6v5.5c0 4.3 3 7.8 7 9.5 4-1.7 7-5.2 7-9.5V6z" /><path d="m9 12 2.2 2.2L15.5 10" /></>,
  snow: <path d="M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9M9.5 4.5 12 6l2.5-1.5M9.5 19.5 12 18l2.5 1.5" />,
  send: <><path d="M4.5 12 20 4.5l-4 15.5-4.2-5.8z" /><path d="m11.8 14.2 8.2-9.7" /></>,
  chart: <><path d="M5 20V10" /><path d="M12 20V4" /><path d="M19 20v-7" /></>,
  location: <><path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z" /><circle cx="12" cy="10" r="2.4" /></>,
  once: <><circle cx="12" cy="12" r="9" strokeDasharray="3 2.4" /><path d="M10.5 9.5 12.5 8v8" /></>,
  eye: <><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" /><circle cx="12" cy="12" r="3" /></>,
  qr: <><rect x="4" y="4" width="6" height="6" rx="1" /><rect x="14" y="4" width="6" height="6" rx="1" /><rect x="4" y="14" width="6" height="6" rx="1" /><path d="M14 14h2.5v2.5H14zM17.5 17.5H20V20h-2.5zM14 20h1M20 14v1" /></>,
  megaphone: <><path d="M4 10v4a1 1 0 0 0 1 1h2l6 4V5L7 9H5a1 1 0 0 0-1 1z" /><path d="M16.5 9a4 4 0 0 1 0 6" /><path d="M7.5 15.5 9 20" /></>,
  'mic-off': <><path d="M9 5a3 3 0 0 1 6 0v5" /><path d="M15 13.5A3 3 0 0 1 9 12V9" /><path d="M5.5 11a6.5 6.5 0 0 0 10.8 4.9M18.5 11a6.4 6.4 0 0 1-.6 2.7" /><path d="M12 17.5V21" /><path d="m4 4 16 16" /></>,
  sticker: <><path d="M20.5 12.5A8.5 8.5 0 1 1 11.5 3.5" /><path d="M20.5 12.5h-5a4 4 0 0 1-4-4v-5z" /><path d="M8.5 14.5a4.5 4.5 0 0 0 5.5 1.3" /></>,
};

// The arrows named by side ("start", "end") point that way in Arabic too: drawn for left-to-right, mirrored in right-to-left.
const SIDED = new Set<IconName>(['arrow-start', 'arrow-end', 'chevron-end']);
export function Icon({ name, className = 'w-5 h-5' }: { name: IconName; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" className={SIDED.has(name) ? `${className} rtl:-scale-x-100` : className} aria-hidden="true" focusable="false">
      {paths[name]}
    </svg>
  );
}

/**
 * The owner's logo, as they asked for it: the Arabic lockup (bubble + تمتم) when the app is in
 * Arabic, the English one (bubble + Tamtim) in every other language. Each comes in two inks -
 * green on paper, and the green turned to paper for the night theme - and only the one for the
 * theme in use is shown (.logo-light / .logo-dark in styles.css). The amber stays on both.
 */
export function Wordmark(
  { name, className = 'h-12 w-auto', onDark }:
  /** onDark: always the light-on-dark mark, for a dark surface in either theme. */
  { name: string; className?: string; onDark?: boolean },
) {
  const { lang } = useI18n();
  const ar = lang === 'ar';
  if (onDark) return <img src={ar ? logoArDark : logoEnDark} alt={name} className={className} />;
  return (
    <span className="flex items-center">
      <img src={ar ? logoAr : logoEn} alt={name} className={`logo-light ${className}`} />
      <img src={ar ? logoArDark : logoEnDark} alt={name} className={`logo-dark ${className}`} />
    </span>
  );
}

/**
 * The mark beside a sent message's time. No words, as in WhatsApp, but Tamtim's own sign:
 *   pending   - a small clock: still leaving this device
 *   sent      - one tick: the server has it, the other person's phone has not received it yet
 *   delivered - a face with glasses, in the bubble's quiet ink: received, not opened
 *   read      - the same face in green with the lenses filled: opened (only when read receipts are shared on both sides)
 * The filled lenses carry the difference for people who do not tell the two colours apart.
 */
export function TickMark({ state, className = 'w-[15px] h-[15px]' }: { state: 'pending' | 'sent' | 'delivered' | 'read'; className?: string }) {
  const face = state === 'delivered' || state === 'read';
  return (
    <svg viewBox="0 0 24 24" className={`inline-block align-[-2px] ${className}`} fill="none" stroke="currentColor" strokeWidth={face ? 1.9 : 2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {state === 'pending' && <><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>}
      {state === 'sent' && <path d="m5 12.5 4.5 4.5L19 7.5" />}
      {face && (
        <>
          <circle cx="12" cy="12" r="10" />
          <circle cx="8.2" cy="10.6" r="2.9" fill={state === 'read' ? 'currentColor' : 'none'} />
          <circle cx="15.8" cy="10.6" r="2.9" fill={state === 'read' ? 'currentColor' : 'none'} />
          <path d="M11.1 10.2h1.8" />
          <path d="M8.7 16.2c1 .9 2.1 1.3 3.3 1.3s2.3-.4 3.3-1.3" />
        </>
      )}
    </svg>
  );
}
