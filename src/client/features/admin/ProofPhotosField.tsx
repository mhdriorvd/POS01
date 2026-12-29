import { useId, useRef, useState, type ChangeEvent } from 'react';
import { Camera, UploadSimple, WarningCircle, X } from '@phosphor-icons/react';
import { Button } from '../../components/ui/Button';
import { compressPhoto, PhotoReadError } from './photoCompress';

export const MAX_PROOF_PHOTOS = 3;

export interface ProofPhoto {
  id: string;
  blob: Blob;
  previewUrl: string;
}

let photoCounter = 0;

/** Wraps an already-shrunk photo for the field (also used for the receipt photo of a scan). */
export function makeProofPhoto(blob: Blob): ProofPhoto {
  photoCounter += 1;
  return { id: `proof-${photoCounter}`, blob, previewUrl: URL.createObjectURL(blob) };
}

/** Frees the preview images once the photos are saved or thrown away. */
export function releaseProofPhotos(photos: ProofPhoto[]): void {
  for (const photo of photos) URL.revokeObjectURL(photo.previewUrl);
}

interface ProofPhotosFieldProps {
  photos: ProofPhoto[];
  onChange: (next: ProofPhoto[]) => void;
  disabled?: boolean;
}

/**
 * Up to 3 proof photos (the receipt or the items bought), from the camera or from the gallery.
 * Photos are shrunk on the device before they are kept. The parent owns the list and releases
 * the previews when it clears it; this field releases a photo only when the owner removes it.
 */
export function ProofPhotosField({ photos, onChange, disabled = false }: ProofPhotosFieldProps) {
  const baseId = useId();
  const labelId = `${baseId}-label`;
  const hintId = `${baseId}-hint`;
  const cameraRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // Shrinking is async: read the newest list when it finishes, so two quick picks both stay
  const latestRef = useRef(photos);
  latestRef.current = photos;

  function commit(next: ProofPhoto[]) {
    latestRef.current = next;
    onChange(next);
  }

  async function addFiles(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (files.length === 0) return;
    setError('');
    setBusy(true);
    try {
      for (const file of files) {
        if (latestRef.current.length >= MAX_PROOF_PHOTOS) {
          setError(`Add up to ${MAX_PROOF_PHOTOS} photos.`);
          break;
        }
        try {
          const photo = makeProofPhoto(await compressPhoto(file));
          if (latestRef.current.length >= MAX_PROOF_PHOTOS) {
            releaseProofPhotos([photo]);
            setError(`Add up to ${MAX_PROOF_PHOTOS} photos.`);
            break;
          }
          commit([...latestRef.current, photo]);
        } catch (err) {
          setError(err instanceof PhotoReadError ? err.message : "This photo couldn't be added.");
        }
      }
    } finally {
      setBusy(false);
    }
  }

  function removeAt(index: number) {
    const photo = photos[index];
    if (photo) releaseProofPhotos([photo]);
    setError('');
    commit(photos.filter((_, i) => i !== index));
  }

  const canAdd = photos.length < MAX_PROOF_PHOTOS && !disabled;

  return (
    <div className="flex flex-col gap-1.5">
      <p id={labelId} className="text-[0.875rem] font-semibold text-[var(--color-text-primary)]">
        Proof photos (optional)
      </p>
      <p id={hintId} className="text-[0.8125rem] text-[var(--color-text-secondary)]">
        Receipt or the items you bought. Up to {MAX_PROOF_PHOTOS} photos.
      </p>
      <div
        role="group"
        aria-labelledby={labelId}
        aria-describedby={hintId}
        className="flex flex-wrap items-center gap-3 pt-1"
      >
        {photos.map((photo, index) => (
          <div key={photo.id} className="relative h-[72px] w-[72px] shrink-0">
            <img
              src={photo.previewUrl}
              alt={`Proof photo ${index + 1}`}
              className="h-full w-full rounded-[var(--radius-md)] border border-[var(--color-border-divider)] object-cover"
            />
            <button
              type="button"
              aria-label={`Remove photo ${index + 1}`}
              disabled={disabled}
              onClick={() => removeAt(index)}
              className="absolute -right-3 -top-3 grid h-11 w-11 place-items-center rounded-full disabled:opacity-60"
            >
              <span className="grid h-6 w-6 place-items-center rounded-full bg-[var(--color-ink)] text-[var(--color-on-ink)] shadow-[var(--shadow-card)]">
                <X size={14} weight="bold" aria-hidden="true" />
              </span>
            </button>
          </div>
        ))}
        {canAdd ? (
          <>
            <Button
              type="button"
              variant="secondary"
              disabled={busy}
              onClick={() => cameraRef.current?.click()}
            >
              <Camera size={18} aria-hidden="true" />
              <span>Take photo</span>
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={busy}
              onClick={() => galleryRef.current?.click()}
            >
              <UploadSimple size={18} aria-hidden="true" />
              <span>Upload photo</span>
            </Button>
          </>
        ) : null}
      </div>
      <input
        ref={cameraRef}
        type="file"
        accept="image/*"
        capture="environment"
        tabIndex={-1}
        aria-hidden="true"
        className="sr-only"
        data-testid="proof-photo-camera"
        onChange={(event) => void addFiles(event)}
      />
      <input
        ref={galleryRef}
        type="file"
        accept="image/*"
        multiple
        tabIndex={-1}
        aria-hidden="true"
        className="sr-only"
        data-testid="proof-photo-upload"
        onChange={(event) => void addFiles(event)}
      />
      {busy ? (
        <p role="status" className="text-[0.8125rem] text-[var(--color-text-secondary)]">
          Adding photo...
        </p>
      ) : null}
      {error ? (
        <p
          role="alert"
          className="inline-flex items-center gap-1.5 text-[0.8125rem] font-medium text-[var(--color-destructive-text)]"
        >
          <WarningCircle size={16} weight="fill" aria-hidden="true" className="shrink-0" />
          <span>{error}</span>
        </p>
      ) : null}
    </div>
  );
}
