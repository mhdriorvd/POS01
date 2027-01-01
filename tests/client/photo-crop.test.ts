import { describe, expect, it } from 'vitest';
import {
  MAX_PHOTO_ZOOM,
  clampCrop,
  cropRect,
  initialCrop,
  minPhotoZoom,
  panCrop,
  photoPlacement,
  zoomCrop,
} from '../../src/client/features/admin/photoCrop';

const square = { width: 600, height: 600 };
const wide = { width: 1600, height: 600 };
const tall = { width: 600, height: 1200 };

describe('photo crop frame', () => {
  it('starts with the photo filling the 4:3 frame, centred', () => {
    expect(initialCrop(square)).toEqual({ zoom: 1, centerX: 300, centerY: 300 });
    expect(cropRect(square, initialCrop(square))).toEqual({ x: 0, y: 75, width: 600, height: 450 });
    expect(cropRect(wide, initialCrop(wide))).toEqual({ x: 400, y: 0, width: 800, height: 600 });
    expect(cropRect(tall, initialCrop(tall))).toEqual({ x: 0, y: 375, width: 600, height: 450 });
  });

  it('zooms out only until the whole photo fits, and 4:3 photos already fit at 1', () => {
    expect(minPhotoZoom(square)).toBe(0.75);
    expect(minPhotoZoom(wide)).toBe(0.5);
    expect(minPhotoZoom(tall)).toBe(0.375);
    expect(minPhotoZoom({ width: 800, height: 600 })).toBe(1);

    const whole = zoomCrop(square, initialCrop(square), 0.1);
    expect(whole.zoom).toBe(0.75);
    expect(cropRect(square, whole)).toEqual({ x: -100, y: 0, width: 800, height: 600 });
    expect(zoomCrop(square, initialCrop(square), 9).zoom).toBe(MAX_PHOTO_ZOOM);
  });

  it('never slides a photo that is bigger than the frame off its edge', () => {
    expect(clampCrop(square, { zoom: 1, centerX: 0, centerY: 0 })).toEqual({ zoom: 1, centerX: 300, centerY: 225 });
    expect(clampCrop(square, { zoom: 1, centerX: 600, centerY: 600 })).toEqual({ zoom: 1, centerX: 300, centerY: 375 });
    // Zoomed out past the photo's height, the photo stays centred in that direction.
    expect(clampCrop(square, { zoom: 0.75, centerX: 10, centerY: 10 })).toEqual({ zoom: 0.75, centerX: 300, centerY: 300 });
  });

  it('moves the photo with the pointer at the frame scale', () => {
    // The frame shows 800 photo pixels in 400 screen pixels: dragging right by 50 shows 100 more on the left.
    expect(panCrop(wide, initialCrop(wide), 50, 0, 400)).toEqual({ zoom: 1, centerX: 700, centerY: 300 });
    expect(panCrop(wide, initialCrop(wide), -5000, 0, 400).centerX).toBe(1200);
    expect(panCrop(wide, initialCrop(wide), 50, 0, 0)).toEqual(initialCrop(wide));
  });

  it('places the preview photo in percentages of the frame', () => {
    expect(photoPlacement(square, initialCrop(square))).toEqual({
      left: '0%',
      top: `${(-75 / 450) * 100}%`,
      width: '100%',
      height: `${(600 / 450) * 100}%`,
    });
  });
});
