import { useEffect, useRef } from 'react';

export interface UseBarcodeScannerOptions {
  onScan: (code: string) => void;
  disabled?: boolean;
  thresholdMs?: number;
  minLength?: number;
}

const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock']);
const ENTER_MAX_GAP_MS = 100;

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tagName = target.tagName;
  if (tagName === 'INPUT' || tagName === 'TEXTAREA' || tagName === 'SELECT') {
    return true;
  }
  return target.isContentEditable;
}

function isDialogOpen(): boolean {
  return document.querySelector('[role="dialog"], dialog[open]') !== null;
}

export function useBarcodeScanner({
  onScan,
  disabled = false,
  thresholdMs = 50,
  minLength = 3,
}: UseBarcodeScannerOptions): void {
  const onScanRef = useRef(onScan);
  onScanRef.current = onScan;

  useEffect(() => {
    let buffer = '';
    let lastTimestamp = 0;

    const resetBuffer = () => {
      buffer = '';
      lastTimestamp = 0;
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (disabled || isDialogOpen()) {
        resetBuffer();
        return;
      }

      if (isEditableElement(document.activeElement) || isEditableElement(event.target)) {
        resetBuffer();
        return;
      }

      if (event.ctrlKey || event.metaKey || event.altKey) {
        resetBuffer();
        return;
      }

      const now = Date.now();

      if (event.key === 'Enter') {
        const scanned = buffer.trim();
        const gap = now - lastTimestamp;
        resetBuffer();
        if (scanned.length >= minLength && gap <= Math.max(ENTER_MAX_GAP_MS, thresholdMs * 2)) {
          event.preventDefault();
          onScanRef.current(scanned);
        }
        return;
      }

      if (event.key.length === 1) {
        if (buffer.length > 0 && now - lastTimestamp >= thresholdMs) {
          buffer = event.key;
        } else {
          buffer += event.key;
        }
        lastTimestamp = now;
        return;
      }

      if (!MODIFIER_KEYS.has(event.key)) {
        resetBuffer();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [disabled, thresholdMs, minLength]);
}
