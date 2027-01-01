import { useEffect, useId, useRef, useState } from 'react';
import { Crop, Image as ImageIcon, UploadSimple } from '@phosphor-icons/react';
import { ApiError } from '../../lib/api';
import { PhotoReadError, compressPhoto } from './photoCompress';
import { PhotoCropDialog } from './PhotoCropDialog';

export interface PhotoUploadFieldProps {
  /** The stored address, or '' when there is no photo. */
  value: string;
  onChange: (imageUrl: string) => void;
  /** Stores the shrunk photo and returns its address. */
  upload: (photo: Blob) => Promise<string>;
  label: string;
  hint?: string;
  /** The preview's alt text, also its accessible name. */
  alt: string;
  uploadLabel: string;
  changeLabel: string;
  removeLabel: string;
  /** Longest side after shrinking on the device. */
  maxSide: number;
  /** Width and height of the preview, a Tailwind size class pair. */
  previewSizeClass?: string;
  /**
   * The 4:3 menu frame: a chosen photo opens Adjust photo before it uploads, a saved one gets an
   * Adjust button, and the preview crops like the cashier card. Without it the photo uploads as is.
   */
  adjust?: { label: string };
}

/**
 * A photo with Upload (camera or gallery) and Remove. The photo is shrunk on the device and stored
 * on the server; its address goes into the form, and saving the form keeps it.
 */
export function PhotoUploadField({
  value,
  onChange,
  upload,
  label,
  hint,
  alt,
  uploadLabel,
  changeLabel,
  removeLabel,
  maxSide,
  previewSizeClass = 'h-[7.5rem] w-[7.5rem]',
  adjust,
}: PhotoUploadFieldProps) {
  const inputId = useId();
  const errorId = useId();
  const hintId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const [broken, setBroken] = useState(false);
  const [cropSource, setCropSource] = useState<Blob | string | null>(null);

  useEffect(() => {
    setBroken(false);
  }, [value]);

  async function handleFile(file: File) {
    setError('');
    if (adjust) {
      setCropSource(file);
      if (inputRef.current) inputRef.current.value = '';
      return;
    }
    setUploading(true);
    try {
      const photo = await compressPhoto(file, maxSide);
      onChange(await upload(photo));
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

  async function saveAdjusted(photo: Blob) {
    setError('');
    onChange(await upload(photo));
    setCropSource(null);
  }

  const describedBy = [hint ? hintId : '', error ? errorId : ''].filter(Boolean).join(' ') || undefined;
  const widthClass = previewSizeClass.split(' ').find((cls) => cls.startsWith('w-')) ?? 'w-[7.5rem]';

  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-body font-semibold">{label}</span>
      {hint ? (
        <p id={hintId} className="text-meta text-[var(--color-text-secondary)]">
          {hint}
        </p>
      ) : null}
      <div
        className={`flex ${previewSizeClass} items-center justify-center overflow-hidden rounded-[var(--radius-md)] border border-[var(--color-border-divider)] bg-[var(--color-surface-subtle)]`}
      >
        {value && !broken ? (
          <img src={value} alt={alt} onError={() => setBroken(true)} className={`h-full w-full ${adjust ? 'object-cover' : 'object-contain'}`} />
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
        aria-describedby={describedBy}
        disabled={uploading}
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void handleFile(file);
        }}
      />
      <label
        htmlFor={inputId}
        className={`flex min-h-[44px] ${widthClass} cursor-pointer items-center justify-center gap-1.5 rounded-[var(--radius-md)] bg-[var(--color-surface-subtle)] px-2 text-body font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-surface-active)] has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-[var(--color-focus-ring)]`}
      >
        <UploadSimple size={16} weight="bold" aria-hidden="true" />
        {uploading ? 'Uploading...' : value ? changeLabel : uploadLabel}
      </label>
      {adjust && value && !broken && !uploading ? (
        <button
          type="button"
          onClick={() => setCropSource(value)}
          className={`flex min-h-[44px] ${widthClass} items-center justify-center gap-1.5 rounded-[var(--radius-md)] bg-[var(--color-surface-subtle)] px-2 text-body font-semibold text-[var(--color-text-primary)] hover:bg-[var(--color-surface-active)]`}
        >
          <Crop size={16} weight="bold" aria-hidden="true" />
          {adjust.label}
        </button>
      ) : null}
      {value && !uploading ? (
        <button
          type="button"
          onClick={() => onChange('')}
          className={`min-h-[44px] ${widthClass} rounded-[var(--radius-md)] text-body font-semibold text-[var(--color-destructive-text)] hover:bg-[var(--color-destructive-bg)]`}
        >
          {removeLabel}
        </button>
      ) : null}
      {error ? (
        <p id={errorId} role="alert" className={`${widthClass} text-meta text-[var(--color-destructive-text)]`}>
          {error}
        </p>
      ) : null}
      {adjust ? (
        <PhotoCropDialog source={cropSource} onCancel={() => setCropSource(null)} onSave={saveAdjusted} />
      ) : null}
    </div>
  );
}
