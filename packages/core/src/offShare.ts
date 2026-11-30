import { z } from 'zod';

/** What sharing a hand-made product with Open Food Facts would send: exactly these, plus the front photo. */
export const OffShareFields = z.object({
  barcode: z.string().nullable(),
  name: z.string(),
  brand: z.string().nullable(),
  quantity: z.string().nullable(),
});
export type OffShareFields = z.infer<typeof OffShareFields>;

/** The preview (backend/fooddex/api/off_share.py). Nothing is sent by looking. */
export const OffSharePreview = z.object({
  // Switched on on the server, and an Open Food Facts account is set there.
  enabled: z.boolean(),
  ready: z.boolean(),
  dry_run: z.boolean(),
  // Why it can't be shared: no barcode, or the product came from Open Food Facts already.
  blocked: z.enum(['no_barcode', 'from_off']).nullable(),
  fields: OffShareFields,
  photo_url: z.string().nullable(),
  shared_at: z.string().nullable(),
  photo_sent: z.boolean(),
});
export type OffSharePreview = z.infer<typeof OffSharePreview>;

export const OffShareResult = z.object({
  dry_run: z.boolean(),
  sent: OffShareFields.extend({ lang: z.string() }),
  photo: z.boolean(),
  preview: OffSharePreview,
});
export type OffShareResult = z.infer<typeof OffShareResult>;

/** Whether to offer sharing at all: a server that allows it, a product it applies to, not shared yet. */
export function canOfferShare(p: OffSharePreview | undefined): boolean {
  return !!p && p.enabled && p.ready && p.blocked === null && p.shared_at === null;
}

/** The rows of the preview, in order, without the empty ones. */
export function shareRows(f: OffShareFields): ['barcode' | 'name' | 'brand' | 'quantity', string][] {
  return (['barcode', 'name', 'brand', 'quantity'] as const)
    .map((k) => [k, f[k]] as const)
    .filter((r): r is readonly ['barcode' | 'name' | 'brand' | 'quantity', string] => !!r[1])
    .map(([k, v]) => [k, v]);
}
