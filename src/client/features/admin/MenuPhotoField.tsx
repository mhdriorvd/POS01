import { catalogApi } from '../../lib/api';
import { PhotoUploadField } from './PhotoUploadField';
import { CROPPED_PHOTO_WIDTH } from './photoCrop';

/**
 * The menu photo: a 4:3 preview with Upload (camera or gallery), Adjust and Remove. A chosen photo
 * opens Adjust photo first; the framed part is cut to 800 x 600 on the device, stored on the server,
 * and its address goes into the form; saving the menu keeps it.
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
      maxSide={CROPPED_PHOTO_WIDTH}
      previewSizeClass="h-[5.625rem] w-[7.5rem]"
      adjust={{ label: 'Adjust' }}
    />
  );
}
