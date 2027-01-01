import type { DatabaseSync } from 'node:sqlite';
import { withTransaction } from '../db/transaction';
import type { PhotoStorage } from '../lib/photoStore';

/** A Durable Object row or value holds at most 2 MB, and photos may be up to 5 MB: store them in parts. */
export const PHOTO_PART_BYTES = 1024 * 1024;

/**
 * Photos as rows in the Worker's own database, so the Cloudflare version needs no separate bucket.
 * The table is created here, not by a migration: the Node server keeps its photos on disk.
 */
export function createSqlPhotoStorage(db: DatabaseSync): PhotoStorage {
  db.exec(`
    CREATE TABLE IF NOT EXISTS photo_file_parts (
      subdir TEXT NOT NULL,
      file_name TEXT NOT NULL,
      part INTEGER NOT NULL,
      bytes BLOB NOT NULL,
      PRIMARY KEY (subdir, file_name, part)
    );
  `);

  const deleteFile = (subdir: string, fileName: string) =>
    db.prepare('DELETE FROM photo_file_parts WHERE subdir = ? AND file_name = ?').run(subdir, fileName);

  return {
    write(subdir, fileName, bytes) {
      withTransaction(db, () => {
        deleteFile(subdir, fileName);
        const insert = db.prepare(
          'INSERT INTO photo_file_parts (subdir, file_name, part, bytes) VALUES (?, ?, ?, ?)',
        );
        // An empty file still gets one (empty) part, so it reads back as empty rather than missing.
        const partCount = Math.max(1, Math.ceil(bytes.length / PHOTO_PART_BYTES));
        for (let part = 0; part < partCount; part += 1) {
          insert.run(subdir, fileName, part, bytes.subarray(part * PHOTO_PART_BYTES, (part + 1) * PHOTO_PART_BYTES));
        }
      });
    },
    read(subdir, fileName) {
      const parts = db
        .prepare('SELECT bytes FROM photo_file_parts WHERE subdir = ? AND file_name = ? ORDER BY part')
        .all(subdir, fileName) as Array<{ bytes: Uint8Array }>;
      if (parts.length === 0) return null;
      const total = parts.reduce((sum, row) => sum + row.bytes.length, 0);
      const out = new Uint8Array(total);
      let offset = 0;
      for (const row of parts) {
        out.set(row.bytes, offset);
        offset += row.bytes.length;
      }
      return out;
    },
    remove(subdir, fileNames) {
      for (const fileName of fileNames) {
        try {
          deleteFile(subdir, fileName);
        } catch {
          // Leave it: a stray photo is harmless, a thrown error here would hide the real failure.
        }
      }
    },
  };
}
