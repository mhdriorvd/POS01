import { useId, useRef, useState } from 'react';
import { Image as ImageIcon, UploadSimple } from '@phosphor-icons/react';
import { ApiError, catalogApi } from '../../lib/api';
import { PhotoReadError, compressPhoto } from './photoCompress';

/** Menu photos show at most about 200 px wide (cashier card), so 800 px keeps them sharp and small. */
const MENU_PHOTO_MAX_SIDE = 800;

/**
 * The menu photo: a preview with Upload (camera or gallery) and Remove. The photo is shrunk on the
 * device, stored on the server, and its address goes into the form; saving the menu keeps it.
 */
export function MenuPhotoField({ value, onChange }: { value: string; onChange: (imageUrl: string) => void }) {
  const inputId = useId();
  const errorId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const [broken, setBroken] = useState(false);

  async function upload(file: File) {
    setError('');
    setUploading(true);
    try {
      const photo = await compressPhoto(file, MENU_PHOTO_MAX_SIDE);
      const { imageUrl } = await catalogApi.uploadMenuPhoto(photo);
      setBroken(false);
      onChange(imageUrl);
    } catch (err) {
      setError(
        err instanceof PhotoReadError || err instanceof ApiError
          ? err.message
          : "The photo couldn't be uploaded. Try again.",
      );
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  }

  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-body font-semibold">Photo</span>
      <div className="flex h-[7.5rem] w-[7.5rem] items-center justify-center overflow-hidden rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface-subtle)]">
        {value && !broken ? (
          <img
            src={value}
            alt="Menu photo"
            onError={() => setBroken(true)}
            className="h-full w-full object-contain"
          />
        ) : (
          <ImageIcon size={32} weight="regular" aria-hidden="true" className="text-[var(--color-text-secondary)]" />
        )}
      </div>
      <input
        ref={inputRef}
        id={inputId}
        type="file"
        accept="image/*"
        className="sr-only"
        aria-describedby={error ? errorId : undefined}
        disabled={uploading}
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void upload(file);
        }}
      />
      <label
        htmlFor={inputId}
        className="flex min-h-[44px] w-[7.5rem] cursor-pointer items-center justify-center gap-1.5 rounded-[var(--radius-md)] bg-[var(--color-surface-subtle)] px-2 text-body font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-surface-active)] has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-[var(--color-focus-ring)]"
      >
        <UploadSimple size={16} weight="bold" aria-hidden="true" />
        {uploading ? 'Uploading...' : value ? 'Change' : 'Upload'}
      </label>
      {value && !uploading ? (
        <button
          type="button"
          onClick={() => {
            setBroken(false);
            onChange('');
          }}
          className="min-h-[44px] w-[7.5rem] rounded-[var(--radius-md)] text-body font-semibold text-[var(--color-destructive-text)] hover:bg-[var(--color-destructive-bg)]"
        >
          Remove photo
        </button>
      ) : null}
      {error ? (
        <p id={errorId} role="alert" className="w-[7.5rem] text-meta text-[var(--color-destructive-text)]">
          {error}
        </p>
      ) : null}
    </div>
  );
}
