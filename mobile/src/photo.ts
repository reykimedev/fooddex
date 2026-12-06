import * as ImagePicker from 'expo-image-picker';
import { Platform } from 'react-native';

/** The picked file behind a form, so the phone can keep it and send it later (#262, photos.ts). */
const files = new WeakMap<FormData, { uri: string; name: string; type: string }>();
export const photoFile = (form: FormData) => files.get(form);

/** A picked photo: `uri` to show it, `form` to upload it (api.uploadPhoto). */
export type Photo = { uri: string; form: FormData };

/**
 * Take a photo of a product, or pick one. Square crop and JPEG quality 0.6 keep it small (well under the
 * server's 6 MB). Null when cancelled or the camera is not allowed.
 */
export async function pickPhoto(source: 'camera' | 'library'): Promise<Photo | null> {
  const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.6, allowsEditing: true, aspect: [1, 1] };
  if (source === 'camera' && Platform.OS !== 'web') {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) return null;
  }
  const r = source === 'camera' ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
  if (r.canceled || !r.assets?.length) return null;
  const a = r.assets[0];
  const type = a.mimeType ?? 'image/jpeg';
  const name = a.fileName ?? `photo.${type.split('/')[1] ?? 'jpg'}`;
  const form = new FormData();
  // In a browser the picker gives a blob or data URL; on the phone a file URI the native fetch reads.
  if (Platform.OS === 'web') form.append('photo', await (await fetch(a.uri)).blob(), name);
  else {
    form.append('photo', { uri: a.uri, name, type } as unknown as Blob);
    files.set(form, { uri: a.uri, name, type });
  }
  return { uri: a.uri, form };
}
