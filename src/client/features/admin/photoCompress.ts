/** Longest side of a proof photo after shrinking on the device. */
export const PHOTO_MAX_SIDE = 1600;
export const PHOTO_QUALITY = 0.8;

/** The browser could not decode the file (for example a HEIC photo from an iPhone). */
export class PhotoReadError extends Error {
  constructor() {
    super("This photo can't be opened. Take it again with the camera or choose a JPG or PNG.");
    this.name = 'PhotoReadError';
  }
}

/**
 * Shrinks a camera photo to at most `maxSide` px (1600 by default) on its longest side and
 * re-encodes it as JPEG 0.8, so a 4 MB phone photo uploads as roughly 300 KB. Never enlarges a
 * small photo.
 */
export async function compressPhoto(file: Blob, maxSide = PHOTO_MAX_SIDE): Promise<Blob> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new PhotoReadError();
  }
  try {
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) throw new PhotoReadError();
    // JPEG has no transparency: paint white first so a transparent PNG does not turn black
    context.fillStyle = 'rgb(255, 255, 255)';
    context.fillRect(0, 0, width, height);
    context.drawImage(bitmap, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', PHOTO_QUALITY),
    );
    if (!blob) throw new PhotoReadError();
    return blob;
  } finally {
    bitmap.close();
  }
}
