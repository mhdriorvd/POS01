import { useEffect, useId, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import { Modal } from '../../components/ui/Modal';
import { Button } from '../../components/ui/Button';
import { ApiError } from '../../lib/api';
import { PhotoReadError } from './photoCompress';
import {
  MAX_PHOTO_ZOOM,
  initialCrop,
  loadPhoto,
  minPhotoZoom,
  panCrop,
  photoPlacement,
  renderCroppedPhoto,
  zoomCrop,
} from './photoCrop';
import type { LoadedPhoto, PhotoCrop } from './photoCrop';

/** One arrow key press moves the photo by a tenth of the frame. */
const KEY_STEP_SHARE = 0.1;

export interface PhotoCropDialogProps {
  /** The chosen file, or the saved photo's address; null keeps the dialog closed. */
  source: Blob | string | null;
  onCancel: () => void;
  /** Stores the adjusted photo. A thrown error keeps the dialog open and shows its message. */
  onSave: (photo: Blob) => Promise<void>;
}

type LoadState =
  | { status: 'loading' }
  | { status: 'ready'; photo: LoadedPhoto }
  | { status: 'failed'; message: string };

/**
 * Adjust photo: the owner drags and zooms the photo inside the same 4:3 frame the cashier card and
 * the QR menu use, then the framed part is cut on the device and handed to `onSave`.
 */
export function PhotoCropDialog({ source, onCancel, onSave }: PhotoCropDialogProps) {
  const open = source !== null;
  const hintId = useId();
  const zoomId = useId();
  const frameRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ pointerId: number; x: number; y: number } | null>(null);
  const [load, setLoad] = useState<LoadState>({ status: 'loading' });
  const [crop, setCrop] = useState<PhotoCrop>({ zoom: 1, centerX: 0, centerY: 0 });
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');

  useEffect(() => {
    if (source === null) return undefined;
    let cancelled = false;
    let loaded: LoadedPhoto | null = null;
    setLoad({ status: 'loading' });
    setSaveError('');
    setSaving(false);
    loadPhoto(source).then(
      (photo) => {
        if (cancelled) {
          photo.release();
          return;
        }
        loaded = photo;
        setCrop(initialCrop(photo.size));
        setLoad({ status: 'ready', photo });
      },
      (err: unknown) => {
        if (cancelled) return;
        setLoad({
          status: 'failed',
          message: err instanceof PhotoReadError ? err.message : "This photo can't be opened. Try another photo.",
        });
      },
    );
    return () => {
      cancelled = true;
      loaded?.release();
    };
  }, [source]);

  const photo = load.status === 'ready' ? load.photo : null;
  const minZoom = photo ? minPhotoZoom(photo.size) : 1;
  // A photo that is already 4:3 fits the frame whole at zoom 1, so "Show whole photo" would do nothing.
  const canShowWhole = minZoom < 0.999;

  function move(dx: number, dy: number) {
    if (!photo || !frameRef.current) return;
    const frameWidth = frameRef.current.getBoundingClientRect().width;
    setCrop((prev) => panCrop(photo.size, prev, dx, dy, frameWidth));
  }

  function handlePointerDown(event: PointerEvent<HTMLDivElement>) {
    if (!photo || saving) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    dragRef.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
  }

  function handlePointerMove(event: PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    move(event.clientX - drag.x, event.clientY - drag.y);
    dragRef.current = { ...drag, x: event.clientX, y: event.clientY };
  }

  function handlePointerEnd(event: PointerEvent<HTMLDivElement>) {
    if (dragRef.current?.pointerId === event.pointerId) dragRef.current = null;
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (!photo || saving || !frameRef.current) return;
    const step = frameRef.current.getBoundingClientRect().width * KEY_STEP_SHARE;
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    const delta = moves[event.key];
    if (!delta) return;
    event.preventDefault();
    move(delta[0], delta[1]);
  }

  async function handleSave() {
    if (!photo) return;
    setSaving(true);
    setSaveError('');
    try {
      await onSave(await renderCroppedPhoto(photo, crop));
    } catch (err) {
      setSaveError(
        err instanceof PhotoReadError || err instanceof ApiError
          ? err.message
          : "The photo couldn't be saved. Try again.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={open}
      title="Adjust photo"
      onClose={() => {
        if (!saving) onCancel();
      }}
      footer={
        <>
          <Button variant="secondary" onClick={onCancel} disabled={saving}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => void handleSave()} disabled={!photo || saving}>
            {saving ? 'Saving...' : 'Use this photo'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <p id={hintId} className="text-body text-[var(--color-text-secondary)]">
          Drag the photo to choose what shows, or select it and use the arrow keys. The frame matches the
          cashier card and the QR menu.
        </p>
        <div
          ref={frameRef}
          role="img"
          aria-label="Photo in the menu frame"
          aria-describedby={hintId}
          tabIndex={photo ? 0 : -1}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerEnd}
          onPointerCancel={handlePointerEnd}
          onKeyDown={handleKeyDown}
          className={`relative aspect-[4/3] w-full touch-none select-none overflow-hidden rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface)] outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-focus-ring)] ${
            photo ? 'cursor-grab active:cursor-grabbing' : ''
          }`}
        >
          {photo ? (
            <img
              src={photo.url}
              alt=""
              draggable={false}
              className="pointer-events-none absolute max-w-none"
              style={photoPlacement(photo.size, crop)}
            />
          ) : (
            <p className="flex h-full items-center justify-center px-4 text-center text-body text-[var(--color-text-secondary)]">
              {load.status === 'failed' ? load.message : 'Opening the photo...'}
            </p>
          )}
        </div>
        <div className="space-y-1.5">
          <label htmlFor={zoomId} className="text-body font-semibold">
            Zoom
          </label>
          <input
            id={zoomId}
            type="range"
            min={minZoom}
            max={MAX_PHOTO_ZOOM}
            step={0.01}
            value={crop.zoom}
            disabled={!photo || saving}
            aria-valuetext={`${Math.round(crop.zoom * 100)}%`}
            onChange={(event) => {
              if (photo) setCrop((prev) => zoomCrop(photo.size, prev, Number(event.target.value)));
            }}
            className="h-11 w-full accent-[var(--color-ink)]"
          />
        </div>
        <div className="flex flex-wrap gap-2">
          {canShowWhole ? (
            <Button
              variant="secondary"
              disabled={!photo || saving}
              onClick={() => {
                if (photo) setCrop((prev) => zoomCrop(photo.size, prev, minZoom));
              }}
            >
              Show whole photo
            </Button>
          ) : null}
          <Button
            variant="ghost"
            disabled={!photo || saving}
            onClick={() => {
              if (photo) setCrop(initialCrop(photo.size));
            }}
          >
            Reset
          </Button>
        </div>
        {saveError ? (
          <p role="alert" className="text-body text-[var(--color-destructive-text)]">
            {saveError}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}
