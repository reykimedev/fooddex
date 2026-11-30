/** Places and the boxes inside them. */

type Counted = { id: number; parent_id: number | null; item_count: number };

/** Items in a place plus those in every box inside it, however deeply nested (#104). */
export function itemsWithin(place: Counted, places: readonly Counted[]): number {
  const children = new Map<number, Counted[]>();
  for (const p of places) if (p.parent_id != null) children.set(p.parent_id, [...(children.get(p.parent_id) ?? []), p]);
  const seen = new Set<number>();
  const walk = (p: Counted): number => {
    if (seen.has(p.id)) return 0; // a loop in bad data counts once
    seen.add(p.id);
    return p.item_count + (children.get(p.id) ?? []).reduce((n, c) => n + walk(c), 0);
  };
  return walk(place);
}
