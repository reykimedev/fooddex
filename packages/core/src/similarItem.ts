import type { ItemType } from './types.ts';

/**
 * The item a new own item is most like, so it starts in that one's category instead of in Other:
 * "Erdbeerjoghurt" like Joghurt, "Rivella blau" like the household's own "Rivella rot".
 * The server does the same (fooddex/similar_item.py); both run the cases in similarItem.cases.json.
 */
type Known = Pick<ItemType, 'name_de' | 'name_en' | 'category'> & {
  key?: string | null; subcategory?: string | null; aliases?: string[]; hidden?: boolean;
};

/** What something is made of: "Chips Paprika" are chips and "Apple juice" is a drink, in any word order. */
const INGREDIENTS = new Set(['Fruit', 'Vegetables', 'Dried fruit', 'Spices', 'Nuts', 'Seeds', 'Honey', 'Eggs', 'Meat', 'Fish', 'Cheese']);
/** After these comes what is in it or what it is for: "Nudeln mit Tomatensauce" are noodles. */
const JOINERS = new Set(['mit', 'ohne', 'für', 'in', 'im', 'an', 'aus', 'zum', 'zur', 'with', 'without', 'for', 'from', 'of', 'au', 'aux', 'à', 'al', 'alla']);
/** Words two unlike things can start with. */
const PLAIN = new Set([
  'bio', 'organic', 'vegan', 'vegane', 'veganer', 'veganes', 'classic', 'original', 'light', 'mini', 'maxi', 'swiss', 'schweizer', 'the', 'der', 'die', 'das',
  'neue', 'neuer', 'neues', 'new', 'alte', 'alter', 'altes', 'old', 'my', 'mein', 'meine', 'frisch', 'frische', 'frischer', 'frisches', 'fresh', 'frozen',
  'gross', 'grosse', 'grosser', 'grosses', 'big', 'large', 'klein', 'kleine', 'kleiner', 'kleines', 'small', 'little', 'süss', 'süsse', 'süsser', 'süsses',
  'sweet', 'hot', 'heiss', 'heisse', 'cold', 'kalt', 'kalte', 'dry', 'getrocknete', 'dried', 'rot', 'rote', 'roter', 'rotes', 'red', 'blau', 'blaue', 'blauer', 'blaues',
  'blue', 'grün', 'grüne', 'grüner', 'grünes', 'green', 'gelb', 'gelbe', 'gelber', 'gelbes', 'yellow', 'weiss', 'weisse', 'weisser', 'weisses', 'white',
  'schwarz', 'schwarze', 'schwarzer', 'schwarzes', 'black', 'braun', 'braune', 'brauner', 'braunes', 'brown', 'rosa', 'pink', 'orange',
]);

const words = (name: string) => name.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

const PLURALS = ['', 'e', 'n', 's', 'en', 'es', 'er'];
/** Short words that end many compounds ("Früchtetee", "Walnussöl"); others would turn up by chance ("Aubergine", Gin). */
const SHORT_ENDS = new Set(['tee', 'öl', 'eis']);

/** Same word, also when one is the plural of the other ("Tomate", "Tomaten"). */
function sameWord(a: string, b: string): boolean {
  const [short, long] = a.length < b.length ? [a, b] : [b, a];
  return short === long || (short.length >= 4 && long.startsWith(short) && PLURALS.includes(long.slice(short.length)));
}

/** The known word ends the word as a compound: "Erdbeerjoghurt" is a Joghurt. */
function endsWord(w: string, known: string): boolean {
  if (PLAIN.has(w) || (known.length < 4 && !SHORT_ENDS.has(known))) return false;
  if (w.length >= known.length + 3 && w.endsWith(known)) return true;
  // The ends may differ in number ("Rispentomate", "Tomaten"); not for short names ("Hagebuttentee", Ente).
  for (let at = 3; at <= w.length - 5; at++) {
    const end = w.slice(at);
    const [short, long] = end.length < known.length ? [end, known] : [known, end];
    if (short.length >= 5 && long.startsWith(short) && ['n', 's', 'en', 'es'].includes(long.slice(short.length))) return true;
  }
  return false;
}

const better = (a: number[], b: number[]) => (a.map((x, i) => x - b[i]).find((d) => d !== 0) ?? 0) > 0;

export function similarItem<T extends Known>(items: T[], name: string): T | null {
  const all = words(name);
  if (!all.length) return null;
  const cut = all.findIndex((w, i) => i > 0 && JOINERS.has(w));
  const own = cut < 0 ? all : all.slice(0, cut);
  const known = items.filter((x) => !x.hidden && x.category !== 'Other');
  const names = known.flatMap((item) => [item.name_de, item.name_en, ...(item.aliases ?? [])].map((n, i) => ({ item, i, theirs: words(n) })));
  let best: { rank: number[]; item: T } | null = null;
  for (let end = 1; end <= own.length; end++) {
    // The best item named by the words up to here: the longest name, then a real one before an other name,
    // then the same form, then the household's own.
    let here: { rank: number[]; item: T } | null = null;
    for (const { item, i, theirs } of names) {
      const at = end - theirs.length;
      if (!theirs.length || at < 0) continue;
      // Only the first word of the known name can be the end of a compound.
      if (!theirs.every((k, j) => sameWord(own[at + j], k) || (j === 0 && endsWord(own[at], k)))) continue;
      const rank = [theirs.join(' ').length, i < 2 ? 1 : 0, own[end - 1].endsWith(theirs[theirs.length - 1]) ? 1 : 0, item.key ? 0 : 1];
      if (!here || better(rank, here.rank)) here = { rank, item };
    }
    // What it is comes before what is in it, then the later word ("Apple juice", "Chips Paprika").
    const rank = here && [INGREDIENTS.has(here.item.category) ? 0 : 1, end];
    if (here && rank && (!best || better(rank, best.rank))) best = { rank, item: here.item };
  }
  if (best) return best.item;
  // The household's own items that start the same ("Rivella blau", "Rivella rot"), when they agree.
  if (all[0].length < 4 || PLAIN.has(all[0])) return null;
  const alike = known.filter((x) => !x.key && [x.name_de, x.name_en].some((n) => words(n)[0] === all[0]));
  return alike.length && alike.every((x) => x.category === alike[0].category) ? alike[0] : null;
}
