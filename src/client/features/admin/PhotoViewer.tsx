import { useState } from 'react';
import { Image as ImageIcon } from '@phosphor-icons/react';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { stockInPhotoUrl } from '../../lib/api';

/** Opens the proof photos of a stock in; shows how many there are when more than one. */
export function PhotoButton({
  photoIds,
  name,
  onOpen,
}: {
  photoIds: string[];
  name: string;
  onOpen: () => void;
}) {
  const label =
    photoIds.length === 1 ? `View photo for ${name}` : `View ${photoIds.length} photos for ${name}`;
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onOpen}
      className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center gap-1 rounded-[var(--radius-md)] text-[0.8125rem] font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-surface-subtle)]"
    >
      <ImageIcon size={20} aria-hidden="true" />
      {photoIds.length > 1 ? <span aria-hidden="true">{photoIds.length}</span> : null}
    </button>
  );
}

export function PhotoViewer({
  photoIds,
  title,
  onClose,
}: {
  photoIds: string[];
  title: string;
  onClose: () => void;
}) {
  const [index, setIndex] = useState(0);
  const total = photoIds.length;
  const photoId = photoIds[Math.min(index, total - 1)];

  return (
    <Modal
      open
      title={`Proof photos for ${title}`}
      onClose={onClose}
      maxWidthClass="max-w-2xl"
      footer={
        total > 1 ? (
          <div className="flex w-full items-center justify-between gap-3">
            <Button
              variant="secondary"
              disabled={index === 0}
              onClick={() => setIndex((i) => Math.max(0, i - 1))}
            >
              Previous
            </Button>
            <span aria-live="polite" className="text-[0.875rem] tabular-nums">
              {index + 1} of {total}
            </span>
            <Button
              variant="secondary"
              disabled={index === total - 1}
              onClick={() => setIndex((i) => Math.min(total - 1, i + 1))}
            >
              Next
            </Button>
          </div>
        ) : (
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
        )
      }
    >
      {photoId ? (
        <img
          src={stockInPhotoUrl(photoId)}
          alt={`Proof photo ${index + 1} of ${total} for ${title}`}
          className="max-h-[70vh] w-full rounded-[var(--radius-md)] bg-[var(--color-surface-subtle)] object-contain"
        />
      ) : null}
    </Modal>
  );
}
