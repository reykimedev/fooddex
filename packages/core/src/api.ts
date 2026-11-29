import { z } from 'zod';
import {
  ApiErrorBody, ListDetail, ListEntry, Overview, Place, Product, ShoppingList, StockItem, Store, UseResult,
} from './types.ts';

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: { field: string; message: string }[]) {
    super(message);
  }
}

type Fetch = typeof fetch;

/** One typed client for the web and the Android app. `baseUrl` is '' on the web, the server address on Android. */
export function createClient(baseUrl: string, fetchImpl: Fetch = fetch) {
  async function call<T>(schema: z.ZodType<T>, method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetchImpl(`${baseUrl}/api${path}`, {
      method,
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: 'include',
    });
    if (res.status === 204) return undefined as T;
    const json = await res.json().catch(() => null);
    if (!res.ok) {
      const err = ApiErrorBody.safeParse(json);
      if (err.success) throw new ApiError(res.status, err.data.error.code, err.data.error.message, err.data.error.details);
      throw new ApiError(res.status, 'error', res.statusText);
    }
    return schema.parse(json);
  }
  const none = z.undefined();

  return {
    overview: () => call(Overview, 'GET', '/overview'),
    places: () => call(z.array(Place), 'GET', '/places'),
    place: (id: number) => call(Place.extend({ stock: z.array(StockItem) }), 'GET', `/places/${id}`),
    placeByLabel: (code: string) => call(Place.extend({ stock: z.array(StockItem) }), 'GET', `/places/by-label/${encodeURIComponent(code)}`),
    createPlace: (p: Partial<Place> & { name: string }) => call(Place, 'POST', '/places', p),
    markChecked: (id: number) => call(Place, 'POST', `/places/${id}/checked`),

    products: (q = '') => call(z.array(Product), 'GET', `/products?q=${encodeURIComponent(q)}`),
    createProduct: (p: Partial<Product> & { name: string }) => call(Product, 'POST', '/products', p),
    byBarcode: (code: string) =>
      call(Product.extend({ found: z.enum(['local', 'open_food_facts']) }), 'GET', `/products/barcode/${code}`),

    stock: (filter: { place_id?: number; product_id?: number } = {}) => {
      const q = new URLSearchParams(Object.entries(filter).map(([k, v]) => [k, String(v)]));
      return call(z.array(StockItem), 'GET', `/stock?${q}`);
    },
    addStock: (s: { product_id: number; place_id: number; quantity?: number; unit?: string; expires_on?: string | null }) =>
      call(StockItem, 'POST', '/stock', s),
    useStock: (id: number, amount = 1) => call(UseResult, 'POST', `/stock/${id}/use`, { amount }),

    lists: () => call(z.array(ShoppingList), 'GET', '/lists'),
    list: (id: number, storeId?: number) => call(ListDetail, 'GET', `/lists/${id}${storeId ? `?store_id=${storeId}` : ''}`),
    createList: (name: string) => call(ShoppingList, 'POST', '/lists', { name }),
    addEntry: (listId: number, e: { name: string; note?: string; category?: string; product_id?: number }) =>
      call(ListEntry, 'POST', `/lists/${listId}/entries`, e),
    updateEntry: (id: number, e: Partial<Pick<ListEntry, 'name' | 'note' | 'category' | 'done'>>) =>
      call(ListEntry, 'PATCH', `/entries/${id}`, e),
    deleteEntry: (id: number) => call(none, 'DELETE', `/entries/${id}`),
    clearDone: (listId: number) => call(none, 'POST', `/lists/${listId}/clear-done`),
    addStore: (listId: number, s: { name: string; branch?: string; category_order?: string[] }) =>
      call(Store, 'POST', `/lists/${listId}/stores`, s),
    setStoreOrder: (storeId: number, order: string[]) => call(Store, 'PUT', `/stores/${storeId}/order`, { category_order: order }),
  };
}

export type Client = ReturnType<typeof createClient>;
