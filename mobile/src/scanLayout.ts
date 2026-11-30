/**
 * Whether the scanner shows its viewfinder. It gives way to an open result, to typing a code by hand,
 * to a search in Check, and to the keyboard: while typing, the sheet gets all the space above the
 * keyboard instead of sharing it with the viewfinder.
 */
export function showViewfinder(v: { tab: 'items' | 'check' | 'labels'; found: boolean; manual: boolean; search: string; typing: boolean }): boolean {
  if (v.found || v.manual || v.typing) return false;
  return !(v.tab === 'check' && v.search.trim() !== '');
}
