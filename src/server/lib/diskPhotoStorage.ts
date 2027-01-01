import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PhotoStorage } from './photoStore';

export function photoFilePath(uploadsDir: string, subdir: string, fileName: string): string {
  return join(uploadsDir, subdir, fileName);
}

/** Photos as files under `uploadsDir/<subdir>/` (the Node server). */
export function createDiskPhotoStorage(uploadsDir: string): PhotoStorage {
  return {
    write(subdir, fileName, bytes) {
      mkdirSync(join(uploadsDir, subdir), { recursive: true });
      writeFileSync(photoFilePath(uploadsDir, subdir, fileName), bytes);
    },
    read(subdir, fileName) {
      try {
        return new Uint8Array(readFileSync(photoFilePath(uploadsDir, subdir, fileName)));
      } catch {
        return null;
      }
    },
    remove(subdir, fileNames) {
      for (const fileName of fileNames) {
        const path = photoFilePath(uploadsDir, subdir, fileName);
        try {
          if (existsSync(path)) rmSync(path);
        } catch {
          // Leave it: a stray file is harmless, a thrown error here would hide the real failure.
        }
      }
    },
  };
}
