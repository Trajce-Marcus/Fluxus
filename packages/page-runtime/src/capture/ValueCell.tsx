import { listText } from '@fluxus/engine';
import { FileChips, PhotoThumbs, isDescriptorValue } from './attributeWidgets';

/** Render one value: file/photo descriptors as thumbs/chips, else plain text,
 *  several values with commas between them. */
export function ValueCell({ value, uploads }: { value: unknown; uploads: { resolveUrl(storageKey: string): Promise<string> } }) {
  if (isDescriptorValue(value)) {
    const first = (Array.isArray(value) ? value[0] : value) as Record<string, unknown>;
    return typeof first.thumb_key === 'string' || String(first.mime ?? '').startsWith('image/')
      ? <PhotoThumbs value={value} uploads={uploads} />
      : <FileChips value={value} uploads={uploads} />;
  }
  return <>{listText(value) || String(value)}</>;
}
