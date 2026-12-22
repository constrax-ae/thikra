// A player's status for the screen, without the idle chatter. On Android a player reports its status at its update
// interval even while stopped, and every report re-drew the note: five voice notes in a chat kept JavaScript at 90% CPU,
// slowing every menu and draining the battery. Here a report only counts when something shown changes: playing or not,
// finished, the length or loading, and the position while it plays.
import { useEffect, useState } from 'react';
import type { AudioPlayer, AudioStatus } from 'expo-audio';

const differs = (a: AudioStatus, b: AudioStatus) =>
  a.playing !== b.playing || a.didJustFinish !== b.didJustFinish || a.duration !== b.duration || a.isLoaded !== b.isLoaded
  || a.isBuffering !== b.isBuffering || (b.playing && a.currentTime !== b.currentTime);

/** What a note shows before it has a player (a voice note gets one only when first played): stopped, at the start. */
const IDLE = { id: '', currentTime: 0, playbackState: '', timeControlStatus: '', reasonForWaitingToPlay: '', mute: false, duration: 0,
  playing: false, loop: false, didJustFinish: false, isBuffering: false, isLoaded: false, playbackRate: 1, shouldCorrectPitch: false } as unknown as AudioStatus;

export function useQuietStatus(player: AudioPlayer | null): AudioStatus {
  const [shown, setShown] = useState<AudioStatus>(() => player?.currentStatus ?? IDLE);
  useEffect(() => {
    if (!player) { setShown(IDLE); return; }
    setShown(player.currentStatus);
    // Listened to directly (not useAudioPlayerStatus, which sets state, and so re-draws, on every report).
    const sub = player.addListener('playbackStatusUpdate', next => setShown(cur => (differs(cur, next) ? next : cur)));
    return () => sub.remove();
  }, [player?.id]);   // eslint-disable-line react-hooks/exhaustive-deps
  return shown;
}
