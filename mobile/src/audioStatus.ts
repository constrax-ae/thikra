// A player's status for the screen, without the idle chatter. On Android a player reports its status at its update
// interval even while stopped, and every report re-drew the note: five voice notes in a chat kept JavaScript at 90% CPU,
// slowing every menu and draining the battery. Here a report only counts when something shown changes: playing or not,
// finished, the length or loading, and the position while it plays.
import { useEffect, useState } from 'react';
import type { AudioPlayer, AudioStatus } from 'expo-audio';

const differs = (a: AudioStatus, b: AudioStatus) =>
  a.playing !== b.playing || a.didJustFinish !== b.didJustFinish || a.duration !== b.duration || a.isLoaded !== b.isLoaded
  || a.isBuffering !== b.isBuffering || (b.playing && a.currentTime !== b.currentTime);

export function useQuietStatus(player: AudioPlayer): AudioStatus {
  const [shown, setShown] = useState<AudioStatus>(() => player.currentStatus);
  useEffect(() => {
    setShown(player.currentStatus);
    // Listened to directly (not useAudioPlayerStatus, which sets state, and so re-draws, on every report).
    const sub = player.addListener('playbackStatusUpdate', next => setShown(cur => (differs(cur, next) ? next : cur)));
    return () => sub.remove();
  }, [player.id]);   // eslint-disable-line react-hooks/exhaustive-deps
  return shown;
}
