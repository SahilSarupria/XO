import { useSession } from './session';

/**
 * Why a folder on the computer XO runs on cannot be connected yet. Whoever runs XO allows it; the setting's name is for them, so it
 * is shown in Builder mode only.
 */
export function FolderRootsNote() {
  const { mode } = useSession();
  return mode === 'builder' ? (
    <>
      XO is not allowed to read folders on this computer yet. Set <code>XO_SOURCE_FOLDER_ROOTS</code> to the folders it may read, and
      restart (<code>npm run dev</code> allows your home folder).
    </>
  ) : (
    <>XO is not allowed to read folders on this computer yet. Whoever runs XO can allow the folders it may read.</>
  );
}
