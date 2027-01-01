import { PhotoReadError } from './photoCompress';

/** The cashier card and the QR menu show menu photos in a 4:3 frame. */
export const PHOTO_FRAME_ASPECT = 4 / 3;
/** Size of the adjusted photo: sharp on the cashier card (about 200 px wide) and small to upload. */
export const CROPPED_PHOTO_WIDTH = 800;
export const CROPPED_PHOTO_HEIGHT = 600;
export const CROPPED_PHOTO_QUALITY = 0.85;
/** Closest zoom, relative to the photo just filling the frame. */
export const MAX_PHOTO_ZOOM = 3;

export interface PhotoSize {
  width: number;
  height: number;
}

/**
 * Where the frame sits on the photo. `zoom` 1 means the photo just fills the frame; below 1 the whole
 * photo fits with white around it. `centerX` and `centerY` are the photo pixel under the frame's
 * middle.
 */
export interface PhotoCrop {
  zoom: number;
  centerX: number;
  centerY: number;
}

/** The part of the photo inside the frame, in photo pixels. May reach past the photo's edges. */
export interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Width of the photo shown in the frame at zoom 1, where the photo just fills the frame. */
function fillWidth(size: PhotoSize): number {
  return Math.min(size.width, size.height * PHOTO_FRAME_ASPECT);
}

/** The farthest zoom: the whole photo fits inside the frame. 1 when the photo is already 4:3. */
export function minPhotoZoom(size: PhotoSize): number {
  return fillWidth(size) / Math.max(size.width, size.height * PHOTO_FRAME_ASPECT);
}

function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Keeps the frame on the photo: it never shows white beside a photo that is bigger than the frame. */
export function clampCrop(size: PhotoSize, crop: PhotoCrop): PhotoCrop {
  const zoom = clampNumber(crop.zoom, minPhotoZoom(size), MAX_PHOTO_ZOOM);
  const visibleWidth = fillWidth(size) / zoom;
  const visibleHeight = visibleWidth / PHOTO_FRAME_ASPECT;
  const centerX =
    visibleWidth >= size.width
      ? size.width / 2
      : clampNumber(crop.centerX, visibleWidth / 2, size.width - visibleWidth / 2);
  const centerY =
    visibleHeight >= size.height
      ? size.height / 2
      : clampNumber(crop.centerY, visibleHeight / 2, size.height - visibleHeight / 2);
  return { zoom, centerX, centerY };
}

/** The starting frame: the photo fills it, centred. */
export function initialCrop(size: PhotoSize): PhotoCrop {
  return clampCrop(size, { zoom: 1, centerX: size.width / 2, centerY: size.height / 2 });
}

export function cropRect(size: PhotoSize, crop: PhotoCrop): CropRect {
  const width = fillWidth(size) / crop.zoom;
  const height = width / PHOTO_FRAME_ASPECT;
  return { x: crop.centerX - width / 2, y: crop.centerY - height / 2, width, height };
}

/** Moves the photo with the pointer: dragging right by `dx` screen pixels shows more of its left side. */
export function panCrop(size: PhotoSize, crop: PhotoCrop, dx: number, dy: number, frameWidth: number): PhotoCrop {
  if (frameWidth <= 0) return crop;
  const photoPixelsPerScreenPixel = cropRect(size, crop).width / frameWidth;
  return clampCrop(size, {
    ...crop,
    centerX: crop.centerX - dx * photoPixelsPerScreenPixel,
    centerY: crop.centerY - dy * photoPixelsPerScreenPixel,
  });
}

/** Zooms around the frame's middle, so the part the owner is looking at stays put. */
export function zoomCrop(size: PhotoSize, crop: PhotoCrop, zoom: number): PhotoCrop {
  return clampCrop(size, { ...crop, zoom });
}

/**
 * Where to draw the photo inside the frame, as percentages of the frame, so the preview needs no
 * measuring and stays right when the dialog resizes.
 */
export function photoPlacement(size: PhotoSize, crop: PhotoCrop) {
  const rect = cropRect(size, crop);
  return {
    left: `${(-rect.x / rect.width) * 100}%`,
    top: `${(-rect.y / rect.height) * 100}%`,
    width: `${(size.width / rect.width) * 100}%`,
    height: `${(size.height / rect.height) * 100}%`,
  };
}

export interface LoadedPhoto {
  image: CanvasImageSource;
  size: PhotoSize;
  /** An address the preview <img> can show. */
  url: string;
  /** Frees the object URL made for a chosen file. */
  release: () => void;
}

/** Opens a chosen file or a saved photo address. Throws PhotoReadError when the browser can't decode it. */
export function loadPhoto(source: Blob | string): Promise<LoadedPhoto> {
  const url = typeof source === 'string' ? source : URL.createObjectURL(source);
  const release = () => {
    if (typeof source !== 'string') URL.revokeObjectURL(url);
  };
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.decoding = 'async';
    image.onload = () => {
      if (image.naturalWidth === 0 || image.naturalHeight === 0) {
        release();
        reject(new PhotoReadError());
        return;
      }
      resolve({ image, size: { width: image.naturalWidth, height: image.naturalHeight }, url, release });
    };
    image.onerror = () => {
      release();
      reject(new PhotoReadError());
    };
    image.src = url;
  });
}

/** Draws the framed part on white (JPEG has no transparency) and encodes it as an 800 x 600 JPEG. */
export async function renderCroppedPhoto(photo: LoadedPhoto, crop: PhotoCrop): Promise<Blob> {
  const rect = cropRect(photo.size, crop);
  const canvas = document.createElement('canvas');
  canvas.width = CROPPED_PHOTO_WIDTH;
  canvas.height = CROPPED_PHOTO_HEIGHT;
  const context = canvas.getContext('2d');
  if (!context) throw new PhotoReadError();
  context.fillStyle = 'rgb(255, 255, 255)';
  context.fillRect(0, 0, CROPPED_PHOTO_WIDTH, CROPPED_PHOTO_HEIGHT);
  context.imageSmoothingQuality = 'high';
  const scale = CROPPED_PHOTO_WIDTH / rect.width;
  context.drawImage(
    photo.image,
    -rect.x * scale,
    -rect.y * scale,
    photo.size.width * scale,
    photo.size.height * scale,
  );
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/jpeg', CROPPED_PHOTO_QUALITY),
  );
  if (!blob) throw new PhotoReadError();
  return blob;
}
