import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('../../src/client/features/admin/photoCompress', async () => {
  const actual = await vi.importActual<typeof import('../../src/client/features/admin/photoCompress')>(
    '../../src/client/features/admin/photoCompress',
  );
  return {
    ...actual,
    compressPhoto: vi.fn(async (file: File) => {
      if (file.name.endsWith('.heic')) throw new actual.PhotoReadError();
      return new Blob(['jpeg'], { type: 'image/jpeg' });
    }),
  };
});

import {
  ProofPhotosField,
  type ProofPhoto,
} from '../../src/client/features/admin/ProofPhotosField';

let urlCount = 0;
beforeEach(() => {
  urlCount = 0;
  URL.createObjectURL = vi.fn(() => `blob:photo-${++urlCount}`);
  URL.revokeObjectURL = vi.fn();
});

function Harness() {
  const [photos, setPhotos] = useState<ProofPhoto[]>([]);
  return <ProofPhotosField photos={photos} onChange={setPhotos} />;
}

function pick(testId: string, names: string[]) {
  const files = names.map((name) => new File(['x'], name, { type: 'image/jpeg' }));
  fireEvent.change(screen.getByTestId(testId), { target: { files } });
}

describe('ProofPhotosField', () => {
  it('adds photos from the camera and the gallery, and removes one', async () => {
    render(<Harness />);
    expect(screen.getByRole('group', { name: 'Proof photos (optional)' })).toHaveAccessibleDescription(
      'Receipt or the items you bought. Up to 3 photos.',
    );

    pick('proof-photo-camera', ['receipt.jpg']);
    pick('proof-photo-upload', ['milk.jpg']);

    await waitFor(() => expect(screen.getAllByRole('img')).toHaveLength(2));
    fireEvent.click(screen.getByRole('button', { name: 'Remove photo 1' }));
    expect(screen.getAllByRole('img')).toHaveLength(1);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:photo-1');
  });

  it('stops at 3 photos and hides the add buttons', async () => {
    render(<Harness />);
    pick('proof-photo-upload', ['a.jpg', 'b.jpg', 'c.jpg', 'd.jpg']);

    await waitFor(() => expect(screen.getAllByRole('img')).toHaveLength(3));
    expect(screen.getByRole('alert')).toHaveTextContent('Add up to 3 photos.');
    expect(screen.queryByRole('button', { name: 'Take photo' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Upload photo' })).not.toBeInTheDocument();
  });

  it('explains a photo the browser cannot open', async () => {
    render(<Harness />);
    pick('proof-photo-upload', ['IMG_0001.heic']);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "This photo can't be opened. Take it again with the camera or choose a JPG or PNG.",
    );
    expect(screen.queryAllByRole('img')).toHaveLength(0);
  });
});
