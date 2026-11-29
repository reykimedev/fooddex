import { z } from 'zod';

export const colourNames = ['mint', 'lilac', 'butter', 'sky', 'rose', 'aqua', 'green', 'grey'] as const;
export const Colour = z.enum(colourNames);
export type Colour = z.infer<typeof Colour>;

export const Place = z.object({
  id: z.number(),
  name: z.string(),
  kind: z.enum(['place', 'box']),
  parent_id: z.number().nullable(),
  icon: z.string(),
  colour: Colour,
  label_code: z.string().nullable(),
  check_every_days: z.number().nullable(),
  last_checked_at: z.string().nullable(),
  position: z.number(),
  item_count: z.number(),
  use_soon_count: z.number(),
});
export type Place = z.infer<typeof Place>;

export const Product = z.object({
  id: z.number(),
  name: z.string(),
  barcode: z.string().nullable(),
  brand: z.string().nullable(),
  category: z.string(),
  icon: z.string().nullable(),
  colour: Colour.nullable(),
  image_url: z.string().nullable(),
  min_stock: z.number(),
  list_id: z.number().nullable(),
  auto_list: z.boolean(),
  source: z.string(),
  in_stock: z.number(),
});
export type Product = z.infer<typeof Product>;

export const StockItem = z.object({
  id: z.number(),
  product_id: z.number(),
  product_name: z.string(),
  icon: z.string().nullable(),
  category: z.string(),
  place_id: z.number(),
  place_name: z.string(),
  quantity: z.number(),
  unit: z.string(),
  expires_on: z.string().nullable(),
  days_left: z.number().nullable(),
  opened_on: z.string().nullable(),
  colour: Colour.nullable().optional(),
});
export type StockItem = z.infer<typeof StockItem>;

export const ListEntry = z.object({
  id: z.number(),
  list_id: z.number(),
  product_id: z.number().nullable(),
  name: z.string(),
  note: z.string(),
  category: z.string(),
  done: z.boolean(),
  reason: z.enum(['manual', 'used_up', 'restock']),
  chain_id: z.number().nullable(),
  chain_name: z.string().nullable(),
});
export type ListEntry = z.infer<typeof ListEntry>;

export const Store = z.object({
  id: z.number(),
  chain_id: z.number().nullable(),
  chain_name: z.string().nullable(),
  name: z.string(),
  label: z.string(),
  own_aisles: z.boolean(),
  latitude: z.number().nullable(),
  longitude: z.number().nullable(),
});
export type Store = z.infer<typeof Store>;

export const Aisle = z.object({
  id: z.number(),
  chain_id: z.number().nullable(),
  store_id: z.number().nullable(),
  name: z.string(),
  position: z.number(),
  categories: z.array(z.string()),
});
export type Aisle = z.infer<typeof Aisle>;

export const Placement = z.object({
  id: z.number(),
  chain_id: z.number().nullable(),
  store_id: z.number().nullable(),
  item: z.string(),
  aisle_name: z.string(),
});
export type Placement = z.infer<typeof Placement>;

export const Chain = z.object({ id: z.number(), name: z.string(), colour: Colour, stores: z.array(Store) });
export type Chain = z.infer<typeof Chain>;

export const StoreDetail = Store.extend({
  aisles: z.array(Aisle),
  aisles_from: z.enum(['chain', 'store']),
  placements: z.array(Placement),
  chain_placements: z.array(Placement),
});
export type StoreDetail = z.infer<typeof StoreDetail>;

export const ShoppingList = z.object({
  id: z.number(),
  name: z.string(),
  position: z.number(),
  auto_store: z.boolean(),
  open_count: z.number(),
});
export type ShoppingList = z.infer<typeof ShoppingList>;

export const ListDetail = ShoppingList.extend({
  store: Store.nullable(),
  stores: z.array(Store),
  groups: z.array(
    z.object({ title: z.string(), aisle_id: z.number().nullable(), only_at: z.string().nullable(), entries: z.array(ListEntry) }),
  ),
});
export type ListDetail = z.infer<typeof ListDetail>;

export const Overview = z.object({
  item_count: z.number(),
  use_soon: z.array(StockItem),
  low_stock: z.array(Product),
  open_list_entries: z.number(),
});
export type Overview = z.infer<typeof Overview>;

export const UseResult = z.object({ left: z.number(), added_to_list: ListEntry.nullable() });
export type UseResult = z.infer<typeof UseResult>;

export const ApiErrorBody = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.array(z.object({ field: z.string(), message: z.string() })).optional(),
  }),
});

export const User = z.object({
  id: z.number(),
  username: z.string(),
  display_name: z.string(),
  role: z.enum(['owner', 'member']),
});
export type User = z.infer<typeof User>;

export const SignedIn = z.object({ user: User, token: z.string().nullable() });
export type SignedIn = z.infer<typeof SignedIn>;

/** A browser or phone signed in to your account. */
export const Device = z.object({ id: z.number(), client: z.enum(['web', 'app']), created_at: z.string(), current: z.boolean() });
export type Device = z.infer<typeof Device>;
