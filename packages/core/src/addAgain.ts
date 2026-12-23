/** Adding something to the list that is already on it: which entry it is, and the amount it then asks for. */
import type { ListEntry } from './types.ts';

/** What is being added. */
export interface Added { name: string; product_id?: number | null; type_id?: number | null; amount?: number | null; unit?: string | null }

/** How far one more moves an amount, per unit. */
export const amountStep: Record<string, number> = { pcs: 1, pack: 1, g: 100, kg: 0.5, ml: 250, l: 0.5 };

const base: Record<string, [string, number]> = { g: ['g', 1], kg: ['g', 1000], ml: ['ml', 1], l: ['ml', 1000] };
const round = (n: number) => +n.toFixed(3);
const named = (name: string) => name.trim().toLowerCase();

/**
 * The entry that already stands for it: the same exact product, else the same item, else the same name.
 * One still to buy wins over a bought one.
 */
export function sameEntry<E extends Pick<ListEntry, 'name' | 'product_id' | 'type_id' | 'done'>>(entries: readonly E[], p: Added): E | undefined {
  const same = entries.filter((e) => {
    if (p.product_id != null) return e.product_id === p.product_id;
    if (p.type_id != null && e.type_id != null) return e.type_id === p.type_id;
    return named(e.name) === named(p.name);
  });
  return same.find((e) => !e.done) ?? same[0];
}

/**
 * The amount after adding it once more. Without an amount an entry means one, so the second makes two.
 * "500 g" and then "1 kg" make 1500 g; amounts that can't be added up take the newly typed one.
 */
export function oneMore(e: Pick<ListEntry, 'amount' | 'unit'>, p: Added, usualUnit?: string | null): { amount: number; unit: string } {
  if (p.amount != null) {
    const unit = p.unit ?? e.unit ?? usualUnit ?? 'pcs';
    if (e.amount == null) return { amount: p.amount, unit };
    const have = e.unit ?? 'pcs';
    if (have === unit) return { amount: round(e.amount + p.amount), unit };
    const [a, b] = [base[have], base[unit]];
    if (a && b && a[0] === b[0]) return { amount: round(e.amount + (p.amount * b[1]) / a[1]), unit: have };
    return { amount: p.amount, unit };
  }
  if (e.amount == null) return { amount: 2, unit: usualUnit === 'pack' ? 'pack' : 'pcs' };
  const unit = e.unit ?? 'pcs';
  return { amount: round(e.amount + (amountStep[unit] ?? 1)), unit };
}
