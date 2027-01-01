export type PhotoMime = 'image/jpeg' | 'image/png' | 'image/webp';

export const MAX_PHOTOS_PER_SAVE = 3;
export const MAX_PHOTO_BYTES = 5 * 1024 * 1024;

/** Private stock-in proof photos: only the owner may load them. */
export const STOCK_IN_PHOTO_SUBDIR = 'stock-in';
/** Menu photos live apart from the private stock-in proof photos: anyone may load them. */
export const MENU_PHOTO_SUBDIR = 'menu';
/** The cafe's QRIS image: public too, since guests pay with it from the table QR menu. */
export const QRIS_PHOTO_SUBDIR = 'qris';
/** Public photo file names (menu, QRIS) are `<uuid>.<ext>`; anything else is refused before touching the disk. */
export const MENU_PHOTO_FILE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$/;
export const MIME_BY_EXTENSION: Record<string, PhotoMime> = {
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};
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

/**
 * Where uploaded photos are kept: a folder on disk for the Node server, a table for the Cloudflare
 * Worker. Synchronous, like the database, so a route can store photos and rows in one go.
 */
export interface PhotoStorage {
  /** Stores the bytes as `subdir/fileName`, replacing an earlier file of that name. */
  write(subdir: string, fileName: string, bytes: Uint8Array): void;
  /** The stored bytes, or null when there is no such file. */
  read(subdir: string, fileName: string): Uint8Array<ArrayBuffer> | null;
  /** Best-effort cleanup after a failed save: files already gone are ignored and nothing throws. */
  remove(subdir: string, fileNames: string[]): void;
}

/** Stores the photo as `<photoId>.<ext>` and returns that file name. */
export function storePhoto(
  storage: PhotoStorage,
  photoId: string,
  mime: PhotoMime,
  bytes: Uint8Array,
  subdir = STOCK_IN_PHOTO_SUBDIR,
): string {
  const fileName = `${photoId}.${EXTENSION[mime]}`;
  storage.write(subdir, fileName, bytes);
  return fileName;
}
