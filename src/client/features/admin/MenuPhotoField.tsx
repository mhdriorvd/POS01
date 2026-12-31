import { catalogApi } from '../../lib/api';
import { PhotoUploadField } from './PhotoUploadField';

/** Menu photos show at most about 200 px wide (cashier card), so 800 px keeps them sharp and small. */
const MENU_PHOTO_MAX_SIDE = 800;

/**
 * The menu photo: a preview with Upload (camera or gallery) and Remove. The photo is shrunk on the
 * device, stored on the server, and its address goes into the form; saving the menu keeps it.
 */
export function MenuPhotoField({ value, onChange }: { value: string; onChange: (imageUrl: string) => void }) {
  return (
    <PhotoUploadField
      value={value}
      onChange={onChange}
      upload={async (photo) => (await catalogApi.uploadMenuPhoto(photo)).imageUrl}
      label="Photo"
      alt="Menu photo"
      uploadLabel="Upload"
      changeLabel="Change"
      removeLabel="Remove photo"
      maxSide={MENU_PHOTO_MAX_SIDE}
    />
  );
}
