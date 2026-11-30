/** Ingredient texts from Open Food Facts as a readable list (#101). */

/** A run of an ingredient's text; `allergen` runs are shown highlighted. */
export type IngredientPart = { text: string; allergen: boolean };
export type Ingredient = IngredientPart[];

/**
 * Splits "Zucker, Kakaobutter, _VOLLMILCH_pulver (12 %), Emulgator (Lecithine [Soja]), Vanille."
 * into one entry per ingredient. Commas and semicolons inside brackets stay with their ingredient.
 * Open Food Facts marks allergens as _word_; those parts, and words naming one of `allergens`
 * (the product's allergen names), come back with `allergen: true`.
 */
export function ingredientList(text: string, allergens: string[] = []): Ingredient[] {
  const items: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of text.replace(/^[^:]{0,30}(ingredients|zutaten|ingrédients|ingredienti)\s*:\s*/i, '')) {
    if ('([{'.includes(ch)) depth++;
    if (')]}'.includes(ch)) depth = Math.max(0, depth - 1);
    if (depth === 0 && (ch === ',' || ch === ';')) { items.push(cur); cur = ''; } else cur += ch;
  }
  items.push(cur);
  const names = allergens.map((a) => a.replace(/^[a-z]{2}:/, '').replace(/-/g, ' ').toLowerCase()).filter((a) => a.length > 2);
  return items
    .map((x) => x.trim().replace(/\.$/, '').trim())
    .filter(Boolean)
    .map((x) => mark(x, names));
}

function mark(text: string, names: string[]): Ingredient {
  const parts: Ingredient = [];
  // _x_ is Open Food Facts' allergen mark.
  text.split(/(_[^_]+_)/).forEach((seg) => {
    if (!seg) return;
    if (/^_[^_]+_$/.test(seg)) parts.push({ text: seg.slice(1, -1), allergen: true });
    else parts.push(...byName(seg, names));
  });
  return merge(parts);
}

function byName(seg: string, names: string[]): Ingredient {
  if (!names.length) return [{ text: seg, allergen: false }];
  const esc = names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const re = new RegExp(`\\b(${esc.join('|')})\\b`, 'gi');
  return seg.split(re).filter(Boolean).map((x) => ({ text: x, allergen: names.includes(x.toLowerCase()) }));
}

function merge(parts: Ingredient): Ingredient {
  const out: Ingredient = [];
  for (const p of parts) {
    const last = out[out.length - 1];
    if (last && last.allergen === p.allergen) last.text += p.text;
    else out.push({ ...p });
  }
  return out;
}
