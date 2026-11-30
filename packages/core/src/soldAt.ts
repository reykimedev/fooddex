import type { Chain } from './types.ts';

/** A store name as Open Food Facts users typed it, and the household's chain it names (if any). */
export type SoldAt = { name: string; chain: Chain | null };

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** The household's chain a store name names: the same name, else one whose name starts it ("Coop Pronto" → Coop Pronto, "Migros Zürich" → Migros). */
export function matchChain(name: string, chains: Chain[]): Chain | null {
  const n = norm(name);
  if (!n) return null;
  const exact = chains.find((c) => norm(c.name) === n);
  if (exact) return exact;
  // The longest chain name that starts it, so "Coop Pronto Bern" finds Coop Pronto before Coop.
  return [...chains].sort((a, b) => b.name.length - a.name.length).find((c) => norm(c.name) && n.startsWith(`${norm(c.name)} `)) ?? null;
}

/** "Migros, Coop, Spar" from Open Food Facts as names linked to chains, each chain once, in the order given. */
export function soldAt(text: string | null | undefined, chains: Chain[]): SoldAt[] {
  const out: SoldAt[] = [];
  const seen = new Set<string>();
  for (const raw of (text ?? '').split(/[,;]/)) {
    const name = raw.trim();
    if (!name) continue;
    const chain = matchChain(name, chains);
    const key = chain ? `c${chain.id}` : `n${norm(name)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ name, chain });
  }
  return out;
}
