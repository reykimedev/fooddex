import { z } from 'zod';
import { Product, StockItem } from './types.ts';

/** One member's rating (1-5 stars) and short taste note on a product. Both are optional. */
export const ProductRating = z.object({
  user_id: z.number(),
  user_name: z.string(),
  mine: z.boolean(),
  stars: z.number().nullable(),
  note: z.string().nullable(),
  updated_at: z.string().nullable(),
});
export type ProductRating = z.infer<typeof ProductRating>;

/**
 * A product the household has had (backend/fooddex/api/history.py), kept apart from stock: `stock` says
 * what is at home now, which may be nothing. `never_buy` is one flag for the whole household.
 */
export const HistoryEntry = z.object({
  product: Product,
  in_history: z.boolean(),
  /** Read from the phone's copy while the server is not reachable: no ratings, never buy or dates yet (#237). */
  offline: z.boolean().optional(),
  first_seen_at: z.string().nullable(),
  last_added_at: z.string().nullable(),
  last_bought_at: z.string().nullable(),
  times_added: z.number(),
  never_buy: z.boolean(),
  never_buy_by: z.string().nullable(),
  never_buy_at: z.string().nullable(),
  ratings: z.array(ProductRating),
  my_rating: ProductRating.nullable(),
  average_stars: z.number().nullable(),
  stock: z.array(StockItem),
});
export type HistoryEntry = z.infer<typeof HistoryEntry>;

/**
 * A history product worth a look in the store being shopped (#112): on sale there (the latest own price is a
 * discounted one), or liked, none at home, in an aisle the list walks. No ratings or notes on the list.
 */
export const StoreMatch = z.object({
  product: Product,
  reason: z.enum(['on_sale', 'in_aisle']),
  aisle_id: z.number().nullable(),
  aisle: z.string().nullable(),
  amount_cents: z.number().nullable(),
});
export type StoreMatch = z.infer<typeof StoreMatch>;

/** "5 stars" style rounding for a row: 3.5 shows as 3.5, 4 as 4. */
export function starsLabel(avg: number | null): string {
  if (avg == null) return '';
  return Number.isInteger(avg) ? `${avg}` : avg.toFixed(1);
}
