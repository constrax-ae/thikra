import Svg, { Circle, Ellipse, G, Path, Rect } from 'react-native-svg';
import type { ReactElement } from 'react';
import { I18nManager } from 'react-native';
import { usePalette } from './theme';

/** A chevron pointing "forward" (right in English, left in Arabic) for rows that open something. */
export const FORWARD = I18nManager.isRTL ? 90 : -90;

// The web's icon set (web/src/icons.tsx), generated from the same paths so both apps draw
// the same glyphs: 24×24, 1.75 stroke, round caps. Emoji used to stand in for these and
// render differently on every phone; these take the theme's colours like text does.

export type IconName =
  | 'chats' | 'memory' | 'you' | 'star' | 'key' | 'lock' | 'palette' | 'bell'
  | 'storage' | 'phone' | 'help' | 'heart' | 'tools' | 'search' | 'image' | 'pin' | 'archive'
  | 'alert' | 'refresh' | 'globe' | 'check' | 'sun' | 'moon'
  | 'video' | 'mic' | 'file' | 'group' | 'mute' | 'ban' | 'forward' | 'down' | 'attach' | 'stop' | 'send' | 'chevron' | 'check-double' | 'clock' | 'play' | 'pause' | 'smile'
  | 'plus' | 'plus-circle' | 'arrow-out' | 'more' | 'envelope' | 'sparkle' | 'link' | 'camera' | 'reply' | 'hide'
  | 'book' | 'upload' | 'calendar' | 'trash' | 'arrow-back' | 'album'
  | 'x' | 'copy' | 'pen' | 'cake' | 'star-fill' | 'shield' | 'snow' | 'once' | 'crop' | 'mosaic' | 'undo' | 'chart' | 'sticker' | 'location' | 'megaphone'
  | 'chats-fill' | 'send-fill' | 'home' | 'home-fill' | 'gear' | 'gear-fill' | 'image-fill' | 'video-fill' | 'mic-fill' | 'file-fill' | 'pin-fill' | 'new-chat' | 'more-v' | 'info' | 'eye' | 'eye-off' | 'status' | 'status-fill' | 'heart-fill' | 'keyboard'
  | 'call' | 'call-fill' | 'call-end' | 'speaker' | 'speaker-off' | 'mic-solid' | 'mic-off' | 'chevron-down' | 'chevron-up' | 'message'
  | 'minimize' | 'person-add' | 'mic-slash' | 'screen-share' | 'call-out' | 'call-in' | 'call-missed' | 'call-missed-line' | 'x-bold' | 'check-bold' | 'alarm' | 'message-fill' | 'crop-rotate' | 'rotate-left' | 'scissors' | 'text' | 'card';

const paths = (c: string, cut: string): Record<IconName, ReactElement> => ({
  // Calls (TAM-08), drawn as Apple's phone.fill, phone.down.fill, speaker.wave.2.fill, mic.fill and mic.slash.fill that
  // WhatsApp's call screen uses; 'call' is the outline handset of a chat's header.
  call: <Path d="M21.5 16.4v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 1.6 3.7 2 2 0 0 1 3.6 1.5h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L7.6 9.4a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z" />,
  'call-fill': <Path fill={c} stroke="none" d="M6.6 10.8a15.1 15.1 0 0 0 6.6 6.6l2.2-2.2c.3-.3.7-.4 1-.2 1.1.4 2.3.6 3.6.6.6 0 1 .4 1 1V20c0 .6-.4 1-1 1A17 17 0 0 1 3 4c0-.6.5-1 1-1h3.5c.6 0 1 .4 1 1 0 1.3.2 2.5.6 3.6.1.3 0 .7-.3 1z" />,
  'call-end': <Path fill={c} stroke="none" d="M12 9c-1.6 0-3.2.3-4.6.7v3.1c0 .4-.2.7-.6.9-1 .5-1.9 1.1-2.7 1.9-.2.2-.4.3-.7.3-.3 0-.5-.1-.7-.3L.3 13.1A1 1 0 0 1 0 12.4c0-.3.1-.5.3-.7A16.9 16.9 0 0 1 12 7c4.5 0 8.7 1.8 11.7 4.7.2.2.3.4.3.7 0 .3-.1.5-.3.7l-2.5 2.5c-.2.2-.4.3-.7.3-.3 0-.5-.1-.7-.3-.8-.7-1.7-1.4-2.7-1.9-.3-.2-.6-.5-.6-.9V9.7C15.2 9.3 13.6 9 12 9z" />,
  // Material's volume-off: the speaker with a stroke across it (a video's sound switched off).
  'speaker-off': <Path fill={c} stroke="none" d="M16.5 12A4.5 4.5 0 0 0 14 7.970v2.210l2.450 2.450c.030-.200.050-.410.050-.630zm2.500 0c0 .940-.200 1.820-.540 2.640l1.510 1.510A8.800 8.800 0 0 0 21 12c0-4.280-2.990-7.860-7-8.770v2.060c2.890.860 5 3.540 5 6.710zM4.270 3 3 4.270 7.730 9H3v6h4l5 5v-6.730l4.250 4.250c-.670.520-1.420.930-2.250 1.180v2.060a8.990 8.990 0 0 0 3.690-1.810L19.730 21 21 19.730l-9-9L4.270 3zM12 4 9.910 6.090 12 8.180V4z" />,
  // Material's crop_rotate and rotate_90_degrees_ccw: WhatsApp for Android's photo editor (crop and turn in one tool; the
  // crop screen's quarter turn to the left).
  'crop-rotate': <Path fill={c} stroke="none" d="M7.470 21.490C4.200 19.930 1.860 16.760 1.500 13H0c.510 6.160 5.660 11 11.950 11 .230 0 .440-.020.660-.030L8.800 20.150l-1.330 1.340zM12.050 0c-.230 0-.440.020-.660.040l3.810 3.810 1.330-1.330C19.800 4.070 22.140 7.240 22.500 11H24c-.510-6.160-5.660-11-11.950-11zM16 14h2V8c0-1.110-.900-2-2-2h-6v2h6v6zm-8 2V4H6v2H4v2h2v8c0 1.100.890 2 2 2h8v2h2v-2h2v-2H8z" />,
  'rotate-left': <Path fill={c} stroke="none" d="M7.340 6.410.860 12.900l6.490 6.480 6.490-6.480-6.500-6.490zM3.690 12.900l3.660-3.660L11 12.900l-3.660 3.660-3.650-3.660zm15.670-6.260C17.610 4.880 15.300 4 13 4V.760L8.760 5 13 9.240V6c1.790 0 3.580.680 4.950 2.050 2.730 2.730 2.730 7.170 0 9.900C16.580 19.320 14.790 20 13 20c-.970 0-1.940-.210-2.840-.610l-1.490 1.490C10.020 21.620 11.510 22 13 22c2.300 0 4.610-.880 6.360-2.640 3.520-3.510 3.520-9.210 0-12.720z" />,
  speaker: <Path fill={c} stroke="none" d="M3 9v6h4l5 5V4L7 9H3zm13.5 3A4.5 4.5 0 0 0 14 8v8a4.5 4.5 0 0 0 2.5-4zM14 3.2v2.1a7 7 0 0 1 0 13.4v2.1A9 9 0 0 0 14 3.2z" />,
  'mic-solid': <Path fill={c} stroke="none" d="M12 14a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3zm5.3-3c0 3-2.5 5.1-5.3 5.1S6.7 14 6.7 11H5c0 3.4 2.7 6.2 6 6.7V21h2v-3.3c3.3-.5 6-3.3 6-6.7h-1.7z" />,
  'mic-off': <Path fill={c} stroke="none" d="M19 11h-1.7c0 .7-.2 1.4-.4 2.1l1.2 1.2c.6-1 .9-2.1.9-3.3zm-4 .2V5a3 3 0 0 0-6 0v.2l6 6zM4.3 3 3 4.3l6 6v.7a3 3 0 0 0 3.7 2.9l1.6 1.7c-.7.3-1.5.5-2.3.5-2.8 0-5.3-2.1-5.3-5.1H5c0 3.4 2.7 6.2 6 6.7V21h2v-3.3c.9-.1 1.8-.4 2.5-.9l4.2 4.2 1.3-1.3L4.3 3z" />,
  'chevron-down': <Path d="m6 9 6 6 6-6" />,
  'chevron-up': <Path d="m6 15 6-6 6 6" />,
  // A call in the chat (WhatsApp): the handset with an arrow out (I rang) or in (I missed it).
  'call-out': <><G transform="translate(0 2.4) scale(0.9)"><Path fill={c} stroke="none" d="M6.6 10.8a15.1 15.1 0 0 0 6.6 6.6l2.2-2.2c.3-.3.7-.4 1-.2 1.1.4 2.3.6 3.6.6.6 0 1 .4 1 1V20c0 .6-.4 1-1 1A17 17 0 0 1 3 4c0-.6.5-1 1-1h3.5c.6 0 1 .4 1 1 0 1.3.2 2.5.6 3.6.1.3 0 .7-.3 1z" /></G><Path d="M14.5 9.5 20 4M15.5 4H20v4.5" strokeWidth={2} /></>,
  // The outline handset with a ↙ beside it, for the round "Missed" button on Calls (the outline set's look).
  'call-missed-line': <><G transform="translate(0 2.6) scale(0.86)"><Path d="M21.5 16.4v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 1.6 3.7 2 2 0 0 1 3.6 1.5h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L7.6 9.4a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z" /></G><Path d="M21 2.5l-5 5M15.5 3.5v4.5H20" /></>,
  'call-missed': <><G transform="translate(0 2.4) scale(0.9)"><Path fill={c} stroke="none" d="M6.6 10.8a15.1 15.1 0 0 0 6.6 6.6l2.2-2.2c.3-.3.7-.4 1-.2 1.1.4 2.3.6 3.6.6.6 0 1 .4 1 1V20c0 .6-.4 1-1 1A17 17 0 0 1 3 4c0-.6.5-1 1-1h3.5c.6 0 1 .4 1 1 0 1.3.2 2.5.6 3.6.1.3 0 .7-.3 1z" /></G><Path d="M20 4l-5.5 5.5M14.5 5v4.5H19" strokeWidth={2} /></>,
  'call-in': <><G transform="translate(0 2.4) scale(0.9)"><Path fill={c} stroke="none" d="M6.6 10.8a15.1 15.1 0 0 0 6.6 6.6l2.2-2.2c.3-.3.7-.4 1-.2 1.1.4 2.3.6 3.6.6.6 0 1 .4 1 1V20c0 .6-.4 1-1 1A17 17 0 0 1 3 4c0-.6.5-1 1-1h3.5c.6 0 1 .4 1 1 0 1.3.2 2.5.6 3.6.1.3 0 .7-.3 1z" /></G><Path d="M20 4l-5.5 5.5M14.5 5v4.5H19" strokeWidth={2} /></>,
  'x-bold': <Path d="M6.5 6.5l11 11M17.5 6.5l-11 11" strokeWidth={2.6} />,
  'check-bold': <Path d="M5 12.5l4.5 4.5L19 7" strokeWidth={2.6} />,
  alarm: <><Circle cx="12" cy="13" r="7" fill={c} stroke="none" /><Path d="M12 9.5V13l2.2 1.6" stroke={cut} strokeWidth={1.8} /><Path d="M4.5 5.5 7 3.5M19.5 5.5 17 3.5M7.5 19.5 6 21M16.5 19.5 18 21" strokeWidth={1.8} /></>,
  'message-fill': <Path fill={c} stroke="none" d="M12 3.5c-5 0-9 3.4-9 7.6 0 2.4 1.3 4.5 3.3 5.9L5.6 20.5l4-1.9c.8.2 1.6.3 2.4.3 5 0 9-3.4 9-7.6S17 3.5 12 3.5z" />,
  minimize: <><Path d="M4 4l6.5 6.5M10.5 5v5.5H5" /><Path d="M20 20l-6.5-6.5M13.5 19v-5.5H19" /></>,
  'person-add': <><Circle cx="9.5" cy="7.5" r="4" fill={c} stroke="none" /><Path fill={c} stroke="none" d="M2 20c0-3.9 3.4-6.5 7.5-6.5 1.6 0 3 .4 4.3 1A6 6 0 0 0 13 20H2z" /><Circle cx="18" cy="17.5" r="4.6" fill={c} stroke="none" /><Path d="M18 15.2v4.6M15.7 17.5h4.6" stroke={cut} strokeWidth={1.7} /></>,
  'mic-slash': <><Rect x="9" y="2.8" width="6" height="11" rx="3" /><Path d="M5.5 11.3a6.5 6.5 0 0 0 11 4.7M18.5 11.3c0 .6-.1 1.2-.2 1.7" /><Path d="M12 17.8v3.4M8.5 21.2h7" /><Path d="M3.5 3.5l17 17" /></>,
  'screen-share': <><Rect x="2.5" y="4.5" width="15" height="11" rx="1.8" /><Circle cx="18.5" cy="13" r="2.4" fill={c} stroke="none" /><Path fill={c} stroke="none" d="M14.2 20.5c0-2.3 1.9-3.8 4.3-3.8s4.3 1.5 4.3 3.8z" /></>,
  message: <Path d="M20 11.5a8 8 0 0 1-11.8 7L4 19.5l1-4A8 8 0 1 1 20 11.5z" />,
  chats: <Path d="M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v8a2.5 2.5 0 0 1-2.5 2.5H10l-4.5 4v-4H6.5A2.5 2.5 0 0 1 4 13.5z" />,
 'chats-fill': <Path d="M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v8a2.5 2.5 0 0 1-2.5 2.5H10l-4.5 4v-4H6.5A2.5 2.5 0 0 1 4 13.5z" fill={c} />,
  home: <><Path d="M3.5 11 12 4l8.5 7" /><Path d="M5.5 9.5V19A1.5 1.5 0 0 0 7 20.5h10a1.5 1.5 0 0 0 1.5-1.5V9.5" /><Path d="M12 17s-3.2-2-3.2-4.2a1.8 1.8 0 0 1 3.2-1.1 1.8 1.8 0 0 1 3.2 1.1C15.2 15 12 17 12 17z" /></>,
  'home-fill': <Path fillRule="evenodd" fill={c} d="M12 4 3.5 11h2v8A1.5 1.5 0 0 0 7 20.5h10a1.5 1.5 0 0 0 1.5-1.5v-8h2zM12 17s-3.2-2-3.2-4.2a1.8 1.8 0 0 1 3.2-1.1 1.8 1.8 0 0 1 3.2 1.1C15.2 15 12 17 12 17z" />,
  gear: <><Circle cx="12" cy="12" r="3" /><Path d="M10.3 3.5h3.4l.5 2.4 1.7 1 2.3-.8 1.7 2.9-1.8 1.6v2l1.8 1.6-1.7 2.9-2.3-.8-1.7 1-.5 2.4h-3.4l-.5-2.4-1.7-1-2.3.8L4.1 14.200l1.800-1.600v-2L4.100 9l1.700-2.900 2.300.8 1.700-1z" /></>,
  'gear-fill': <Path fillRule="evenodd" fill={c} d="M10.3 3.500h3.400l.5 2.400 1.700 1 2.300-.8 1.700 2.900-1.800 1.600v2l1.800 1.600-1.700 2.900-2.300-.8-1.700 1-.5 2.400h-3.400l-.5-2.400-1.700-1-2.300.8L4.100 14.200l1.800-1.600v-2L4.100 9l1.700-2.900 2.300.8 1.700-1zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z" />,
  'image-fill': <Path fillRule="evenodd" fill={c} stroke="none" d="M5.500 4h13A2.500 2.500 0 0 1 21 6.500v11a2.500 2.500 0 0 1-2.500 2.500h-13A2.500 2.500 0 0 1 3 17.500v-11A2.500 2.500 0 0 1 5.500 4zM6 17h12l-4-5.500-3 4-2-2.500zM8.500 7.500a1.500 1.500 0 1 0 0 3 1.500 1.500 0 0 0 0-3z" />,
  'video-fill': <Path fill={c} stroke="none" d="M5 6h8.500A2 2 0 0 1 15.500 8v2.600L21 7.500v9l-5.500-3.100V16a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z" />,
  'mic-fill': <><Rect x="9" y="3" width="6" height="11" rx="3" fill={c} /><Path d="M5.500 11.500a6.500 6.500 0 0 0 13 0" /><Path d="M12 18v3" /></>,
  // WhatsApp for Android's solid paper plane.
  'send-fill': <Path fill={c} stroke="none" d="M3.400 20.400 20.850 12.920a1 1 0 0 0 0-1.840L3.400 3.600a1 1 0 0 0-1.390.910L2 9.120c0 .500.370.930.870.990L17 12 2.870 13.880c-.500.070-.870.500-.870 1l.010 4.610c0 .710.730 1.200 1.390.910z" />,
  'file-fill': <Path fill={c} d="M6.500 3.500H13V9h5.500v10.500a1.500 1.500 0 0 1-1.500 1.500H6.500A1.500 1.500 0 0 1 5 19.500V5a1.500 1.500 0 0 1 1.500-1.500zM14.500 3.800 18.200 7.500h-3.700z" />,
  'pin-fill': <><Path d="M9 3.500h6l-1 6 3 3H7l3-3z" fill={c} /><Path d="M12 12.500V21" /></>,
  'new-chat': <><Path fill={c} d="M4 5.500A2.500 2.500 0 0 1 6.500 3h11A2.500 2.500 0 0 1 20 5.500v8a2.500 2.500 0 0 1-2.500 2.500H10l-4.500 4v-4H6.500A2.500 2.500 0 0 1 4 13.500z" /><Path d="M12 6.500v6M9 9.500h6" stroke={cut} /></>,
  info: <><Circle cx="12" cy="12" r="9" /><Path d="M12 11v5.5" /><Path d="M12 7.5h.01" /></>,
  'more-v': <><Circle cx="12" cy="5.500" r="1.300" fill={c} /><Circle cx="12" cy="12" r="1.300" fill={c} /><Circle cx="12" cy="18.500" r="1.300" fill={c} /></>,
  memory: <><Path d="M12 21v-7" /><Path d="M12 14c-3.5 0-6-2.3-6-5.3C6 5.5 8.7 3 12 3s6 2.5 6 5.7c0 3-2.5 5.3-6 5.3z" /><Path d="M9 21h6" /></>,
  you: <><Circle cx="12" cy="8" r="4" /><Path d="M4.5 20.5c1.2-3.6 4-5.5 7.5-5.5s6.3 1.9 7.5 5.5" /></>,
  star: <Path d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z" />,
  key: <><Circle cx="8" cy="15" r="4" /><Path d="m11 12 8.5-8.5M16 7l2.5 2.5M14 9l2 2" /></>,
  card: <><Rect x="2.5" y="5" width="19" height="14" rx="2.5" /><Path d="M2.5 10h19" /><Path d="M6 15h4" /></>,
  lock: <><Rect x="5" y="10.5" width="14" height="10" rx="2" /><Path d="M8 10.5V7.5a4 4 0 0 1 8 0v3" /></>,
  palette: <><Path d="M12 3a9 9 0 1 0 0 18c1.1 0 1.8-.9 1.8-1.9 0-.5-.2-.9-.5-1.3-.3-.3-.5-.8-.5-1.3 0-1 .8-1.8 1.8-1.8H17a4 4 0 0 0 4-4C21 6.5 17 3 12 3z" /><Circle cx="7.5" cy="11.5" r="1" /><Circle cx="10.5" cy="7.5" r="1" /><Circle cx="15" cy="8" r="1" /></>,
  bell: <><Path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2H4.5z" /><Path d="M10 21h4" /></>,
  storage: <><Ellipse cx="12" cy="6" rx="7" ry="2.5" /><Path d="M5 6v12c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5V6" /><Path d="M5 12c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5" /></>,
  phone: <><Rect x="7" y="2.5" width="10" height="19" rx="2.5" /><Path d="M11 18.5h2" /></>,
  help: <><Circle cx="12" cy="12" r="9" /><Path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6" /><Path d="M12 17h.01" /></>,
  heart: <Path d="M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.2a4.3 4.3 0 0 1 7.5 2.6C19.5 15.4 12 20 12 20z" />,
  'heart-fill': <Path d="M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.2a4.3 4.3 0 0 1 7.5 2.6C19.5 15.4 12 20 12 20z" fill={c} />,
  tools: <Path d="M14.5 6.5a4 4 0 0 0 5 5l-8 8a2.1 2.1 0 0 1-3-3l8-8a4 4 0 0 0-2-2z" />,
  search: <><Circle cx="11" cy="11" r="6.5" /><Path d="m20 20-4.2-4.2" /></>,
  image: <><Rect x="3.5" y="4.5" width="17" height="15" rx="2" /><Circle cx="9" cy="10" r="1.5" /><Path d="m20.5 16-5-5-8.5 8.5" /></>,
  pin: <><Path d="M9 3.5h6l-1 6 3 3H7l3-3z" /><Path d="M12 12.5V21" /></>,
  archive: <><Rect x="3.5" y="4" width="17" height="4.5" rx="1" /><Path d="M5 8.5V19a1.5 1.5 0 0 0 1.5 1.5h11A1.5 1.5 0 0 0 19 19V8.5" /><Path d="M10 12.5h4" /></>,
  alert: <><Circle cx="12" cy="12" r="9" /><Path d="M12 7.5v5.5" /><Path d="M12 16.5h.01" /></>,
  refresh: <><Path d="M20 12a8 8 0 1 1-2.3-5.6" /><Path d="M20 4v4.5h-4.5" /></>,
  globe: <><Circle cx="12" cy="12" r="9" /><Path d="M3.5 9.5h17M3.5 14.5h17" /><Path d="M12 3c2.2 2.4 3.3 5.4 3.3 9s-1.1 6.6-3.3 9c-2.2-2.4-3.3-5.4-3.3-9S9.8 5.4 12 3z" /></>,
  check: <Path d="m5 12.5 4.5 4.5L19 7.5" />,
  'check-double': <><Path d="m2 12.5 4.5 4.5L13 8.5" /><Path d="m11 16 1 1 9.5-9.5" /></>,
  sun: <><Circle cx="12" cy="12" r="4" /><Path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4" /></>,
  moon: <><Path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" /></>,
  clock: <><Circle cx="12" cy="12" r="8.5" /><Path d="M12 7.5V12l3 2" /></>,
  sticker: <><Path d="M20.5 12.5A8.5 8.5 0 1 1 11.5 3.5" /><Path d="M20.5 12.5h-5a4 4 0 0 1-4-4v-5z" /><Path d="M8.5 14.5a4.5 4.5 0 0 0 5.5 1.3" /></>,
  megaphone: <><Path d="M4 10v4a1 1 0 0 0 1 1h2l6 4V5L7 9H5a1 1 0 0 0-1 1z" /><Path d="M16.5 9a4 4 0 0 1 0 6" /><Path d="M7.5 15.5 9 20" /></>,
  location: <><Path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z" /><Circle cx="12" cy="10" r="2.4" /></>,
  chart: <><Path d="M5 20V10" /><Path d="M12 20V4" /><Path d="M19 20v-7" /></>,
  mosaic: <><Rect x="3.5" y="3.5" width="7" height="7" rx="1" /><Rect x="13.5" y="3.5" width="7" height="7" rx="1" /><Rect x="3.5" y="13.5" width="7" height="7" rx="1" /><Rect x="13.5" y="13.5" width="7" height="7" rx="1" /></>,
  undo: <><Path d="M4 9h11a5 5 0 0 1 0 10h-6" /><Path d="M8 5 4 9l4 4" /></>,
  crop: <><Path d="M7 3v14h14" /><Path d="M3 7h14v14" /></>,
  // Trim a video (the scissors on WhatsApp's video editor).
  scissors: <><Circle cx="6" cy="6" r="3" /><Circle cx="6" cy="18" r="3" /><Path d="M20 4 8.1 15.9M14.5 14.5 20 20M8.1 8.1 12 12" /></>,
  once: <><Circle cx="12" cy="12" r="9" strokeDasharray="3 2.4" /><Path d="M10.5 9.5 12.5 8v8" /></>,
  play: <Path d="M8 5.5v13l11-6.5z" fill={c} stroke="none" />,
  smile: <><Circle cx="12" cy="12" r="9" /><Path d="M8.5 14.5a4.5 4.5 0 0 0 7 0" /><Path d="M9 9.5h.01M15 9.5h.01" /></>,
  keyboard: <><Rect x="2.5" y="6" width="19" height="12" rx="2.5" /><Path d="M6.5 9.5h.01M10 9.5h.01M14 9.5h.01M17.5 9.5h.01M6.5 12.5h.01M10 12.5h.01M14 12.5h.01M17.5 12.5h.01M8.5 15.2h7" /></>,
  pause: <><Rect x="7" y="5.5" width="3.5" height="13" rx="1" fill={c} stroke="none" /><Rect x="13.5" y="5.5" width="3.5" height="13" rx="1" fill={c} stroke="none" /></>,
  video: <><Rect x="3" y="6" width="12" height="12" rx="2.5" /><Path d="m15 11 5.5-3.2v8.4L15 13z" /></>,
  mic: <><Rect x="9" y="3" width="6" height="11" rx="3" /><Path d="M5.5 11.5a6.5 6.5 0 0 0 13 0" /><Path d="M12 18v3" /></>,
  file: <><Path d="M6 3.5h7l5 5V20a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 6 20z" /><Path d="M13 3.5V9h5" /></>,
  group: <><Circle cx="9" cy="8" r="3.2" /><Path d="M3.5 19c.9-2.8 3-4.3 5.5-4.3s4.6 1.5 5.5 4.3" /><Path d="M16 5.5a3.2 3.2 0 0 1 0 6.1" /><Path d="M17.5 14.9c1.6.6 2.7 1.9 3.3 3.6" /></>,
  mute: <><Path d="M6 16.5V11a6 6 0 0 1 8.7-5.3" /><Path d="M18 11v5.5l1.5 2H4.5" /><Path d="M10 21h4" /><Path d="m4 3 16 18" /></>,
  ban: <><Circle cx="12" cy="12" r="9" /><Path d="m6 6 12 12" /></>,
  forward: <><Path d="m14 5 6 5-6 5" /><Path d="M20 10H9a5 5 0 0 0-5 5v4" /></>,
  down: <><Path d="M12 4.5v14" /><Path d="m6 13 6 6 6-6" /></>,
  chevron: <Path d="m7 10 5 5 5-5" />,
  attach: <Path d="M19 11.5 12.2 18.3a4.5 4.5 0 0 1-6.4-6.4l7.3-7.3a3 3 0 0 1 4.3 4.3l-7.3 7.3a1.5 1.5 0 0 1-2.1-2.1l6.5-6.5" />,
  stop: <Rect x="6.5" y="6.5" width="11" height="11" rx="2" fill={c} stroke="none" />,
  plus: <Path d="M12 5v14M5 12h14" />,
  'plus-circle': <><Circle cx="12" cy="12" r="8.5" /><Path d="M12 8.5v7M8.5 12h7" /></>,
  'arrow-out': <><Path d="M7.5 16.5 16.5 7.5" /><Path d="M9 7.5h7.5V15" /></>,
  more: <><Circle cx="5.5" cy="12" r="1.1" fill={c} /><Circle cx="12" cy="12" r="1.1" fill={c} /><Circle cx="18.5" cy="12" r="1.1" fill={c} /></>,
  envelope: <><Rect x="3.5" y="5.5" width="17" height="13" rx="2" /><Path d="m4 7 8 6 8-6" /></>,
  reply: <><Path d="m10 5-6 5 6 5" /><Path d="M4 10h11a5 5 0 0 1 5 5v4" /></>,
  'eye-off': <><Path d="M3 12s3.300-6.500 9-6.500S21 12 21 12s-3.300 6.500-9 6.500S3 12 3 12z" /><Circle cx="12" cy="12" r="2.800" /><Path d="m4 3 16 18" /></>,
  eye: <><Path d="M3 12s3.300-6.500 9-6.500S21 12 21 12s-3.300 6.500-9 6.500S3 12 3 12z" /><Circle cx="12" cy="12" r="2.800" /></>,
  // Status (WhatsApp's Updates): a ring broken into arcs, the mark of a story.
  status: <><Path d="M12 3a9 9 0 0 1 8.600 6.300" /><Path d="M20.900 13.500A9 9 0 0 1 14.500 20.700" /><Path d="M10 20.800A9 9 0 0 1 3.100 13.800" /><Path d="M3.300 9.700A9 9 0 0 1 8.400 3.700" /><Circle cx="12" cy="12" r="4.200" /></>,
  'status-fill': <><Path d="M12 3a9 9 0 0 1 8.600 6.300" /><Path d="M20.900 13.500A9 9 0 0 1 14.500 20.700" /><Path d="M10 20.800A9 9 0 0 1 3.100 13.800" /><Path d="M3.300 9.700A9 9 0 0 1 8.400 3.700" /><Circle cx="12" cy="12" r="4.200" fill={c} /></>,
  hide: <><Path d="M3.5 12s3-6 8.5-6c1.6 0 3 .5 4.2 1.2M20.5 12s-3 6-8.5 6c-1.6 0-3-.5-4.2-1.2" /><Path d="M4 20 20 4" /></>,
  camera: <><Path d="M4 8.5A1.5 1.5 0 0 1 5.5 7h2.2l1.5-2h5.6l1.5 2h2.2A1.5 1.5 0 0 1 20 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5z" /><Circle cx="12" cy="12.8" r="3.4" /></>,
  sparkle: <><Path d="M11 3.5c.7 4.6 2 5.9 6.5 6.5-4.5.7-5.8 2-6.5 6.5-.7-4.5-2-5.8-6.5-6.5 4.5-.6 5.8-1.9 6.5-6.5z" /><Path d="M18.5 14.5c.3 1.9 1 2.6 3 3-2 .3-2.7 1-3 3-.3-2-1-2.7-3-3 2-.4 2.7-1.1 3-3z" /></>,
  link: <><Path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" /><Path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" /></>,
  book: <><Path d="M4 5.5A1.5 1.5 0 0 1 5.5 4H11v16H5.5A1.5 1.5 0 0 1 4 18.5z" /><Path d="M20 5.5A1.5 1.5 0 0 0 18.5 4H13v16h5.5a1.5 1.5 0 0 0 1.5-1.5z" /></>,
  upload: <><Path d="M12 15.5V4" /><Path d="m7.5 8.5 4.5-4.5 4.5 4.5" /><Path d="M4.5 15v3a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-3" /></>,
  calendar: <><Rect x="4" y="5" width="16" height="15" rx="2" /><Path d="M4 9.5h16M8.5 3v4M15.5 3v4" /></>,
  trash: <><Path d="M4.5 7h15" /><Path d="M9.5 7V4.5h5V7" /><Path d="M6.5 7l.8 12a1.5 1.5 0 0 0 1.5 1.4h6.4a1.5 1.5 0 0 0 1.5-1.4l.8-12" /></>,
  'arrow-back': <><Path d="M19 12H5.5" /><Path d="m11 6-6 6 6 6" /></>,
  album: <><Rect x="3.5" y="3.5" width="17" height="17" rx="2.5" /><Circle cx="9" cy="9" r="1.8" /><Path d="m20.5 15-4.5-4.5-9 9" /></>,
  x: <Path d="M6 6l12 12M18 6 6 18" />,
  copy: <><Rect x="8.5" y="8.5" width="11.5" height="11.5" rx="2" /><Path d="M15.5 8.5V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v7.5a2 2 0 0 0 2 2h2.5" /></>,
  text: <><Path d="M5 7.5V5h14v2.5" /><Path d="M12 5v14" /><Path d="M9 19h6" /></>,
  pen: <><Path d="M15.5 4.5 19.5 8.5 8.5 19.5H4.5v-4z" /><Path d="m13 7 4 4" /></>,
  cake: <><Path d="M4.5 20.5h15v-6a2 2 0 0 0-2-2h-11a2 2 0 0 0-2 2z" /><Path d="M4.5 16c1.5 1 3 1 4.5 0s3-1 4.5 0 3 1 4.5 0 1.5-.5 1.5-.5" /><Path d="M12 12.5V9" /><Path d="M12 6.5c-.8-.6-.8-1.6 0-3 .8 1.4.8 2.4 0 3z" /></>,
  'star-fill': <Path d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z" fill={c} />,
  shield: <><Path d="M12 3 5 6v5.5c0 4.3 3 7.8 7 9.5 4-1.7 7-5.2 7-9.5V6z" /><Path d="m9 12 2.2 2.2L15.5 10" /></>,
  snow: <Path d="M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9M9.5 4.5 12 6l2.5-1.5M9.5 19.5 12 18l2.5 1.5" />,
  send: <><Path d="M4.5 12 20 4.5l-4 15.5-4.2-5.8z" /><Path d="m11.8 14.2 8.2-9.7" /></>,
});

// Icons that point along the reading direction, mirrored in Arabic as the web does (rtl:-scale-x-100).
const MIRRORED = new Set<IconName>(['arrow-back', 'arrow-out', 'send', 'send-fill']);

/** One icon. Decorative by default (hidden from the screen reader): the control around it
 *  carries the label. Pass `label` only when the icon stands alone and means something. */
export function Icon({ name, size = 22, color, cut, strokeWidth = 1.75, label, rotate }: { name: IconName; size?: number; color?: string;
  /** The colour of a mark cut into a filled icon: whatever it sits on. */ cut?: string; strokeWidth?: number; label?: string; rotate?: number }) {
  const p = usePalette();
  const c = color ?? p.ink;
  const flip = I18nManager.isRTL && MIRRORED.has(name);
  const transform = [...(flip ? [{ scaleX: -1 }] : []), ...(rotate ? [{ rotate: `${rotate}deg` }] : [])];
  return (
    // Keyed by name: when one icon takes another's place, react-native-svg keeps the old path's fill.
    <Svg key={name} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={c} strokeWidth={strokeWidth}
      strokeLinecap="round" strokeLinejoin="round" style={transform.length ? { transform } : undefined}
      accessible={!!label} accessibilityLabel={label} importantForAccessibility={label ? 'yes' : 'no-hide-descendants'}>
      {paths(c, cut ?? p.brand)[name]}
    </Svg>
  );
}
