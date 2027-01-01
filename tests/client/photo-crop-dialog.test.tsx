import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ApiError, catalogApi } from '../../src/client/lib/api';
import { PhotoReadError } from '../../src/client/features/admin/photoCompress';
import { MenuPhotoField } from '../../src/client/features/admin/MenuPhotoField';
import { loadPhoto, renderCroppedPhoto } from '../../src/client/features/admin/photoCrop';

vi.mock('../../src/client/features/admin/photoCrop', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/client/features/admin/photoCrop')>();
  return {
    ...actual,
    loadPhoto: vi.fn(),
    renderCroppedPhoto: vi.fn(async () => new Blob(['cropped'], { type: 'image/jpeg' })),
  };
});

const SAVED_URL = '/api/catalog/menu-photos/1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed.jpg';
const NEW_URL = '/api/catalog/menu-photos/2c8e7bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed.jpg';

function Harness({ initial = '' }: { initial?: string }) {
  const [value, setValue] = useState(initial);
  return (
    <>
      <MenuPhotoField value={value} onChange={setValue} />
      <output data-testid="value">{value}</output>
    </>
  );
}

function chooseFile() {
  const file = new File(['raw'], 'latte.jpg', { type: 'image/jpeg' });
  fireEvent.change(screen.getByLabelText(/^(Upload|Change)$/), { target: { files: [file] } });
  return file;
}

const release = vi.fn();

describe('Adjust photo for menu photos', () => {
  let uploadSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.mocked(loadPhoto).mockReset();
    vi.mocked(loadPhoto).mockImplementation(async (source) => ({
      image: {} as CanvasImageSource,
      size: { width: 600, height: 600 },
      url: typeof source === 'string' ? source : 'blob:chosen',
      release,
    }));
    vi.mocked(renderCroppedPhoto).mockClear();
    release.mockClear();
    uploadSpy = vi.spyOn(catalogApi, 'uploadMenuPhoto').mockResolvedValue({ imageUrl: NEW_URL });
    // jsdom lays nothing out: give the frame a 400 px width so drags and arrow keys have a scale.
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      width: 400,
      height: 300,
      top: 0,
      left: 0,
      right: 400,
      bottom: 300,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('opens the 4:3 frame for a chosen photo and uploads only the framed part', async () => {
    render(<Harness />);
    const file = chooseFile();

    const dialog = await screen.findByRole('dialog', { name: 'Adjust photo' });
    expect(loadPhoto).toHaveBeenCalledWith(file);
    expect(uploadSpy).not.toHaveBeenCalled();
    const preview = within(dialog).getByRole('img', { name: 'Photo in the menu frame' });
    await waitFor(() => expect(preview.querySelector('img')).toHaveAttribute('src', 'blob:chosen'));

    fireEvent.click(within(dialog).getByRole('button', { name: 'Use this photo' }));

    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Adjust photo' })).toBeNull());
    expect(renderCroppedPhoto).toHaveBeenCalledWith(
      expect.objectContaining({ url: 'blob:chosen' }),
      { zoom: 1, centerX: 300, centerY: 300 },
    );
    const uploaded = uploadSpy.mock.calls[0][0] as Blob;
    expect(await uploaded.text()).toBe('cropped');
    expect(screen.getByTestId('value')).toHaveTextContent(NEW_URL);
    expect(screen.getByRole('img', { name: 'Menu photo' })).toHaveClass('object-cover');
    expect(release).toHaveBeenCalled();
  });

  it('moves the photo with the arrow keys and fits it whole on request', async () => {
    render(<Harness />);
    chooseFile();
    const dialog = await screen.findByRole('dialog', { name: 'Adjust photo' });
    const frame = within(dialog).getByRole('img', { name: 'Photo in the menu frame' });
    await waitFor(() => expect(frame).toHaveAttribute('tabindex', '0'));

    // 600 photo pixels across a 400 px frame: one press moves 40 screen px, 60 photo px. The photo is
    // exactly as wide as the frame, so Right has nowhere to go.
    fireEvent.keyDown(frame, { key: 'ArrowDown' });
    fireEvent.keyDown(frame, { key: 'ArrowRight' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Use this photo' }));
    await waitFor(() => expect(renderCroppedPhoto).toHaveBeenCalledTimes(1));
    expect(vi.mocked(renderCroppedPhoto).mock.calls[0][1]).toEqual({ zoom: 1, centerX: 300, centerY: 240 });
  });

  it('zooms with the slider and shows the whole photo on a white frame', async () => {
    render(<Harness />);
    chooseFile();
    const dialog = await screen.findByRole('dialog', { name: 'Adjust photo' });
    const zoom = within(dialog).getByLabelText('Zoom') as HTMLInputElement;
    await waitFor(() => expect(zoom).toBeEnabled());
    expect(zoom).toHaveAttribute('min', '0.75');
    expect(zoom).toHaveAttribute('aria-valuetext', '100%');

    fireEvent.change(zoom, { target: { value: '2' } });
    expect(zoom).toHaveAttribute('aria-valuetext', '200%');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Show whole photo' }));
    expect(zoom).toHaveAttribute('aria-valuetext', '75%');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Reset' }));
    expect(zoom).toHaveAttribute('aria-valuetext', '100%');
  });

  it('leaves the menu photo alone when the owner cancels', async () => {
    render(<Harness initial={SAVED_URL} />);
    chooseFile();
    const dialog = await screen.findByRole('dialog', { name: 'Adjust photo' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog', { name: 'Adjust photo' })).toBeNull();
    expect(uploadSpy).not.toHaveBeenCalled();
    expect(screen.getByTestId('value')).toHaveTextContent(SAVED_URL);
  });

  it('re-frames a saved photo from its Adjust button', async () => {
    render(<Harness initial={SAVED_URL} />);
    fireEvent.click(screen.getByRole('button', { name: 'Adjust' }));
    const dialog = await screen.findByRole('dialog', { name: 'Adjust photo' });
    expect(loadPhoto).toHaveBeenCalledWith(SAVED_URL);
    const use = within(dialog).getByRole('button', { name: 'Use this photo' });
    await waitFor(() => expect(use).toBeEnabled());
    fireEvent.click(use);
    await waitFor(() => expect(screen.getByTestId('value')).toHaveTextContent(NEW_URL));
  });

  it('offers no Adjust button without a photo', () => {
    render(<Harness />);
    expect(screen.queryByRole('button', { name: 'Adjust' })).toBeNull();
  });

  it('says so when the photo cannot be opened', async () => {
    vi.mocked(loadPhoto).mockRejectedValue(new PhotoReadError());
    render(<Harness />);
    chooseFile();
    const dialog = await screen.findByRole('dialog', { name: 'Adjust photo' });
    expect(await within(dialog).findByText(/This photo can't be opened/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Use this photo' })).toBeDisabled();
  });

  it('keeps the dialog open with the reason when the upload fails', async () => {
    uploadSpy.mockRejectedValue(new ApiError(413, 'PHOTO_TOO_LARGE', 'The photo must be 5 MB or less.'));
    render(<Harness />);
    chooseFile();
    const dialog = await screen.findByRole('dialog', { name: 'Adjust photo' });
    const use = within(dialog).getByRole('button', { name: 'Use this photo' });
    await waitFor(() => expect(use).toBeEnabled());
    fireEvent.click(use);
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('The photo must be 5 MB or less.');
    expect(screen.getByTestId('value')).toHaveTextContent('');
  });
});
