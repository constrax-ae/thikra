// Calls with the app closed (TAM-08): the native side (ios/VoipCenter.swift) rings through CallKit when a VoIP push
// arrives, and tells the app's call code what the person did there. Null in builds without it (Android, older builds).
import { requireOptionalNativeModule } from 'expo-modules-core';

export interface VoipCall { call: string; name: string; answered: boolean; circle?: number; fromId?: number; avatarAt?: string; group?: boolean }
type Listener<T> = (e: T) => void;
interface Native {
  getToken(): string | null;
  getCalls(): VoipCall[];
  endCall(call: string): void;
  /** While a call's voice goes through Agora, WebRTC's own audio stays off. */
  setAgora(on: boolean): void;
  /** Reply / Mark as read button words, in the app's language. Missing in builds from before. */
  setNotificationWords?(words: { reply: string; read: string; send: string; placeholder: string; hidden: string; notSent?: string; callBack?: string; message?: string; missedHidden?: string }): void;
  /** Clears a chat's notifications; `unread` (≥ 0) sets the icon, -1 leaves it. */
  clearChat?(circle: number, unread: number): void;
  addListener(event: 'token', l: Listener<{ token: string }>): { remove(): void };
  addListener(event: 'incoming', l: Listener<VoipCall>): { remove(): void };
  addListener(event: 'answer', l: Listener<{ call: string }>): { remove(): void };
  addListener(event: 'end', l: Listener<{ call: string; answered?: boolean }>): { remove(): void };
  addListener(event: 'mute', l: Listener<{ call: string; muted: boolean }>): { remove(): void };
}
export const Voip = requireOptionalNativeModule<Native>('TamtimVoip');
