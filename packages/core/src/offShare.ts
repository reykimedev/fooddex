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
  // Switched on on the server; this member connected their own Open Food Facts account; ready to send
  // (switched on, and an account or the server's test mode).
  enabled: z.boolean(),
  account: z.boolean(),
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

/** The signed-in member's own Open Food Facts login, as the server shows it: never the password. */
export const OffAccount = z.object({
  enabled: z.boolean(),
  connected: z.boolean(),
  username: z.string().nullable(),
  connected_at: z.string().nullable(),
});
export type OffAccount = z.infer<typeof OffAccount>;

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

/** Sharing would apply here, but this member has no Open Food Facts account yet: point them to Settings. */
export function needsOffAccount(p: OffSharePreview | undefined): boolean {
  return !!p && p.enabled && !p.ready && !p.account && p.blocked === null && p.shared_at === null;
}

/** The rows of the preview, in order, without the empty ones. */
export function shareRows(f: OffShareFields): ['barcode' | 'name' | 'brand' | 'quantity', string][] {
  return (['barcode', 'name', 'brand', 'quantity'] as const)
    .map((k) => [k, f[k]] as const)
    .filter((r): r is readonly ['barcode' | 'name' | 'brand' | 'quantity', string] => !!r[1])
    .map(([k, v]) => [k, v]);
}
