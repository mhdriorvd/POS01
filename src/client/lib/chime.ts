import { useCallback, useRef, useState } from 'react';

export const CHIME_MUTE_STORAGE_KEY = 'pos01_chime_muted';

type AudioContextConstructor = typeof AudioContext;

export function getChimeMuted(storageKey: string = CHIME_MUTE_STORAGE_KEY): boolean {
  try {
    return window.localStorage.getItem(storageKey) === '1';
  } catch {
    return false;
  }
}

export function setChimeMuted(
  muted: boolean,
  storageKey: string = CHIME_MUTE_STORAGE_KEY,
): void {
  try {
    window.localStorage.setItem(storageKey, muted ? '1' : '0');
  } catch {
    // Abaikan jika penyimpanan lokal dibatasi oleh browser
  }
}

/**
 * Plays a gentle two-tone notification chime via Web Audio API.
 * Silently no-ops when muted, unavailable, or blocked prior to user gesture.
 */
export function playNotificationChime(muted?: boolean): void {
  const isMuted = muted !== undefined ? muted : getChimeMuted();
  if (isMuted) {
    return;
  }
  if (typeof window === 'undefined') {
    return;
  }

  const win = window as Window & { webkitAudioContext?: AudioContextConstructor };
  const AudioCtx = window.AudioContext ?? win.webkitAudioContext;
  if (!AudioCtx) {
    return;
  }

  try {
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const playTone = (freq: number, startOffset: number, duration: number, peakGain: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + startOffset);
      gain.gain.setValueAtTime(0.0001, now + startOffset);
      gain.gain.exponentialRampToValueAtTime(peakGain, now + startOffset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + startOffset);
      osc.stop(now + startOffset + duration + 0.02);
    };

    playTone(587.33, 0, 0.16, 0.08);
    playTone(880, 0.12, 0.24, 0.06);

    window.setTimeout(() => {
      void ctx.close().catch(() => undefined);
    }, 600);
  } catch {
    // Browser dapat memblokir audio sebelum interaksi pengguna pertama
  }
}

export function useChimePreference(storageKey: string = CHIME_MUTE_STORAGE_KEY) {
  const [muted, setMutedState] = useState<boolean>(() => getChimeMuted(storageKey));
  const mutedRef = useRef(muted);
  mutedRef.current = muted;

  const setMuted = useCallback(
    (next: boolean) => {
      mutedRef.current = next;
      setMutedState(next);
      setChimeMuted(next, storageKey);
    },
    [storageKey],
  );

  const toggleMuted = useCallback(() => {
    setMuted(!mutedRef.current);
  }, [setMuted]);

  const play = useCallback(() => {
    playNotificationChime(mutedRef.current);
  }, []);

  return { muted, setMuted, toggleMuted, play };
}
