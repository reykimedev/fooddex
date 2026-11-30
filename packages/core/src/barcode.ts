/** Drawing product barcodes: EAN-13, UPC-A (as EAN-13 with a leading 0) and EAN-8. */

const L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
const R = L.map((c) => c.replace(/./g, (b) => (b === '0' ? '1' : '0')));
const G = R.map((c) => [...c].reverse().join(''));
// Which left-hand digits use the G set, from the first digit of an EAN-13.
const PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];

/**
 * The barcode's modules, left to right: '1' a bar, '0' a space (95 for EAN-13, 67 for EAN-8).
 * Null for anything else (a code Fooddex can't draw), which is then shown as its number only.
 */
export function barcodeModules(code: string): string | null {
  if (!/^\d+$/.test(code)) return null;
  const d = [...code].map(Number);
  if (code.length === 12) return barcodeModules(`0${code}`);
  if (code.length === 13) {
    const left = d.slice(1, 7).map((n, i) => (PARITY[d[0]][i] === 'L' ? L : G)[n]).join('');
    return `101${left}01010${d.slice(7).map((n) => R[n]).join('')}101`;
  }
  if (code.length === 8) return `101${d.slice(0, 4).map((n) => L[n]).join('')}01010${d.slice(4).map((n) => R[n]).join('')}101`;
  return null;
}

/** The bars as [start, width] runs, for drawing one rectangle each. */
export function barRuns(modules: string): [number, number][] {
  const runs: [number, number][] = [];
  for (let i = 0; i < modules.length; i++) {
    if (modules[i] !== '1') continue;
    const last = runs[runs.length - 1];
    if (last && last[0] + last[1] === i) last[1]++;
    else runs.push([i, 1]);
  }
  return runs;
}
