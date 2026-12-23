/**
 * Fooddex colours, radii and type. The web reads them as CSS variables (see cssVariables),
 * the Android app reads the same values directly (handbook decision 0019).
 * Dark is the default theme.
 */
import type { Colour } from './types.ts';

export const brand = {
  green: '#116315', // primary: hero cards, main actions
  greenPressed: '#0D5011',
  greenDeep: '#0A3D0D', // text on mint
  greenLight: '#C3E4C6', // text on green
} as const;

/** Accents: each place and aisle gets one. Text on an accent fill is `ink`. */
export const accents: Record<Colour, string> = {
  mint: '#8EEBB0',
  lilac: '#C4B8FF',
  butter: '#F2DE7A',
  sky: '#9AD0F5',
  rose: '#F5A3B5',
  aqua: '#7FDCD0',
  green: '#116315',
  grey: '#A9A89F',
};

/**
 * Deep shades for icons on a filled shopping-list tile: forest green, brown, navy, wine, plum, teal.
 * `green` tiles are dark, so their icon is light instead.
 */
export const accentsDeep: Record<Colour, string> = {
  mint: '#0A4D10',
  lilac: '#33236E',
  butter: '#4A3412',
  sky: '#14385E',
  rose: '#6A1A2E',
  aqua: '#08494A',
  green: '#C3E4C6',
  grey: '#3A3B36',
};

function mixHex(a: string, b: string, t: number): string {
  const parse = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const x = parse(a);
  const y = parse(b);
  return `#${x.map((v, i) => Math.round(v * (1 - t) + y[i] * t).toString(16).padStart(2, '0')).join('')}`;
}

/**
 * A shopping-list tile filled with its section colour (70% colour on the dark surface), with a deep
 * shade of that colour for the icon and the name. Takes the accent's hex, as the list passes it.
 */
export function tileFill(colour: string): { fill: string; icon: string; text: string } {
  const key = (Object.keys(accents) as Colour[]).find((k) => accents[k].toLowerCase() === colour.toLowerCase());
  const fill = mixHex(dark.surface, colour, 0.7);
  // The name takes the icon's deep shade too. A colour without one gets a darker mix of itself.
  const deep = key ? accentsDeep[key] : mixHex(colour, dark.ink, 0.6);
  return { fill, icon: deep, text: deep };
}

export const dark = {
  ground: '#1F201D',
  bar: '#151613', // header and dock
  barLine: '#2C2D29',
  surface: '#2A2B27',
  line: '#34352F',
  lineStrong: '#3A3B36',
  text: '#ECEBE6',
  muted: '#A9A89F',
  faint: '#6E6E66',
  ink: '#1F201D',
} as const;

export const light = {
  ground: '#F4F3EE',
  bar: '#FFFFFF',
  barLine: '#E2E1DA',
  surface: '#FFFFFF',
  line: '#E6E5DE',
  lineStrong: '#D6D5CD',
  text: '#1F201D',
  muted: '#5E5E57',
  faint: '#9A9A92',
  ink: '#1F201D',
} as const;

/** Less rounded than the first mockups: cards 12, chips 8, badges 4, header and dock 16 (inner corners only). */
export const radii = { badge: 4, chip: 8, button: 10, card: 12, hero: 14, bar: 16 } as const;
export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 } as const;
export const fonts = { body: "'Space Grotesk', system-ui, sans-serif", mono: "'Geist Mono', ui-monospace, monospace" } as const;

/** Status colours used for expiry: rose = today/tomorrow, butter = soon, mint = fine. */
export function expiryColour(daysLeft: number | null): Colour {
  if (daysLeft === null) return 'grey';
  if (daysLeft <= 1) return 'rose';
  if (daysLeft <= 3) return 'butter';
  return 'mint';
}

// As the starter categories (backend/fooddex/categories.json).
const categoryColours: Record<string, Colour> = {
  Fruit: 'mint', Vegetables: 'mint', Bread: 'butter', Pastries: 'butter', Dairy: 'sky', Eggs: 'butter',
  Cheese: 'butter', Meat: 'rose', Fish: 'aqua', 'Meat alternatives': 'mint', Frozen: 'lilac', 'Ready meals': 'rose',
  Soups: 'butter', Stock: 'butter', Pasta: 'butter', Rice: 'butter', Grains: 'butter', Pulses: 'mint', Sauces: 'rose',
  Oil: 'butter', Vinegar: 'butter', Spices: 'mint', Tins: 'rose', Jars: 'rose', Baking: 'butter', Cereals: 'butter',
  Jam: 'rose', Honey: 'butter', Spreads: 'rose', Drinks: 'aqua', Coffee: 'butter', Tea: 'mint', Cocoa: 'butter',
  Alcohol: 'rose', Sweets: 'lilac', 'Savoury snacks': 'butter', Nuts: 'butter', Seeds: 'mint', 'Dried fruit': 'rose',
  Cleaning: 'sky', Laundry: 'sky', Paper: 'grey', Foil: 'grey', Bags: 'grey', Household: 'sky', Kitchenware: 'grey',
  Tools: 'butter', Garden: 'mint', Stationery: 'lilac', 'Body care': 'aqua', Pharmacy: 'rose', Baby: 'lilac',
  Pets: 'mint', Clothes: 'rose', Sport: 'aqua', Tech: 'sky', Furniture: 'butter', Hobby: 'lilac', 'Free time': 'mint',
  // The broader ones from before; a household may still have things of its own in them.
  'Fruit and veg': 'mint', 'Meat and fish': 'rose', 'Bathroom and pharmacy': 'aqua', Breakfast: 'butter',
  'Pasta and rice': 'butter', 'Pets and baby': 'lilac', Snacks: 'lilac', 'Spices and sauces': 'mint',
  Bakery: 'butter', 'Soups and stock': 'butter', 'Rice and grains': 'butter', 'Oil and vinegar': 'butter',
  'Tins and jars': 'rose', 'Jam and spreads': 'rose', 'Coffee and tea': 'butter', 'Nuts and dried fruit': 'butter',
  'Tools and garden': 'butter',
};

export function categoryColour(category: string): Colour {
  // A sub-category ("Sauces/Pasta sauces") looks like its category.
  return categoryColours[category] ?? categoryColours[category.split('/')[0]] ?? 'grey';
}

export function cssVariables(theme: 'dark' | 'light' = 'dark'): Record<string, string> {
  const t = theme === 'dark' ? dark : light;
  const vars: Record<string, string> = {
    '--accent': brand.green,
    '--fdx-green': brand.green,
    '--fdx-green-pressed': brand.greenPressed,
    '--fdx-green-deep': brand.greenDeep,
    '--fdx-green-light': brand.greenLight,
    '--fdx-font': fonts.body,
  };
  for (const [k, v] of Object.entries(t)) vars[`--fdx-${k.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}`] = v;
  for (const [k, v] of Object.entries(accents)) vars[`--fdx-${k}`] = v;
  for (const [k, v] of Object.entries(radii)) vars[`--fdx-radius-${k}`] = `${v}px`;
  return vars;
}
