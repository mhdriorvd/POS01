import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export type PhotoMime = 'image/jpeg' | 'image/png' | 'image/webp';

export const MAX_PHOTOS_PER_SAVE = 3;
export const MAX_PHOTO_BYTES = 5 * 1024 * 1024;

const PHOTO_SUBDIR = 'stock-in';
const EXTENSION: Record<PhotoMime, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

/** Reads the type from the file's first bytes, so a renamed PDF is never stored as a photo. */
export function detectImageType(bytes: Uint8Array): PhotoMime | null {
  const at = (i: number) => bytes[i];
  if (bytes.length >= 3 && at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) {
    return 'image/jpeg';
  }
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length >= 8 && png.every((b, i) => at(i) === b)) {
    return 'image/png';
  }
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.slice(from, to));
  if (bytes.length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') {
    return 'image/webp';
  }
  return null;
}

export function photoFilePath(uploadsDir: string, fileName: string): string {
  return join(uploadsDir, PHOTO_SUBDIR, fileName);
}

/** Writes the photo as `<photoId>.<ext>` and returns that file name. */
export function writePhoto(
  uploadsDir: string,
  photoId: string,
  mime: PhotoMime,
  bytes: Uint8Array,
): string {
  const dir = join(uploadsDir, PHOTO_SUBDIR);
  mkdirSync(dir, { recursive: true });
  const fileName = `${photoId}.${EXTENSION[mime]}`;
  writeFileSync(join(dir, fileName), bytes);
  return fileName;
}

/** Best-effort cleanup after a failed save; files already gone are ignored. */
export function removePhotoFiles(uploadsDir: string, fileNames: string[]): void {
  for (const fileName of fileNames) {
    const path = photoFilePath(uploadsDir, fileName);
    try {
      if (existsSync(path)) rmSync(path);
    } catch {
      // Leave it: a stray file is harmless, a thrown error here would hide the real failure.
    }
  }
}
