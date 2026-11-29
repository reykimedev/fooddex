import { accents, iconPath, light, type Place } from '@fooddex/core';
import qrcode from 'qrcode-generator';

/** Label formats: A4 sticker sheets (Avery-style sizes) and a 62 mm label-printer roll. Sizes in mm. */
export type LabelFormat = 'small' | 'medium' | 'large' | 'roll';

type Sheet = { w: number; h: number; cols: number; rows: number; top: number; left: number; gapX: number; gapY: number };

export const formats: Record<LabelFormat, Sheet & { page: 'A4' | 'roll' }> = {
  // 65 per sheet, like Avery L7651
  small: { page: 'A4', w: 38.1, h: 21.2, cols: 5, rows: 13, top: 10.7, left: 4.75, gapX: 2.5, gapY: 0 },
  // 21 per sheet, like Avery L7160
  medium: { page: 'A4', w: 63.5, h: 38.1, cols: 3, rows: 7, top: 15.15, left: 7.25, gapX: 2.5, gapY: 0 },
  // 8 per sheet, like Avery L7165
  large: { page: 'A4', w: 99.1, h: 67.7, cols: 2, rows: 4, top: 13.1, left: 4.65, gapX: 2.5, gapY: 0 },
  // One per label, 62 x 29 mm like Brother DK-11209
  roll: { page: 'roll', w: 62, h: 29, cols: 1, rows: 1, top: 0, left: 0, gapX: 0, gapY: 0 },
};

export const perSheet = (f: LabelFormat) => formats[f].cols * formats[f].rows;

/** What a label links to: opening it in any phone camera opens the box in Fooddex. */
export const labelLink = (server: string, code: string) => `${server.replace(/\/+$/, '')}/l/${code}`;

/** The QR code as one SVG path in a size x size box (one unit per module, quiet zone included). */
export function qrPath(text: string): { d: string; size: number } {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  let d = '';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c + 2} ${r + 2}h1v1h-1z`;
  return { d, size: n + 4 };
}

export type LabelData = { place: Place; parent: Place | null; link: string };

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

function label(l: LabelData, f: Sheet): string {
  const pad = Math.min(2.5, f.h * 0.09);
  const qrSize = f.h - 2 * pad;
  const big = f.h >= 35;
  const nameSize = big ? Math.min(7, f.h * 0.11) : f.h * 0.17;
  const qr = qrPath(l.link);
  const stripe = accents[l.place.colour] ?? accents.grey;
  const iconSize = big ? nameSize * 1.4 : nameSize * 1.1;
  return `<div class="label" style="width:${f.w}mm;height:${f.h}mm">
  <div class="stripe" style="background:${stripe}"></div>
  <svg class="qr" style="width:${qrSize}mm;height:${qrSize}mm;margin:${pad}mm" viewBox="0 0 ${qr.size} ${qr.size}" shape-rendering="crispEdges"><path d="${qr.d}" fill="${light.ink}"/></svg>
  <div class="text" style="padding:${pad}mm ${pad}mm ${pad}mm 0">
    <svg style="width:${iconSize}mm;height:${iconSize}mm" viewBox="0 0 24 24" fill="none" stroke="${light.ink}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${iconPath(l.place.icon)}"/></svg>
    <div class="name" style="font-size:${nameSize}mm">${esc(l.place.name)}</div>
    ${l.parent ? `<div class="parent" style="font-size:${nameSize * 0.62}mm">${esc(l.parent.name)}</div>` : ''}
    ${big ? `<div class="code" style="font-size:${nameSize * 0.5}mm">${esc(l.place.label_code ?? '')}</div>` : ''}
  </div>
</div>`;
}

/** A print-ready HTML page: A4 sheets (skipping used positions on the first one) or one roll label per page. */
export function labelsHtml(labels: LabelData[], format: LabelFormat, skip = 0): string {
  const f = formats[format];
  const slots: (LabelData | null)[] = format === 'roll' ? labels : [...Array(skip).fill(null), ...labels];
  const n = perSheet(format);
  const pages: string[] = [];
  for (let i = 0; i < slots.length; i += n) {
    const cells = slots.slice(i, i + n).map((l, k) => {
      const col = k % f.cols;
      const row = Math.floor(k / f.cols);
      const x = f.left + col * (f.w + f.gapX);
      const y = f.top + row * (f.h + f.gapY);
      return l ? `<div class="cell" style="left:${x}mm;top:${y}mm">${label(l, f)}</div>` : '';
    });
    pages.push(`<section class="page">${cells.join('')}</section>`);
  }
  const page = f.page === 'A4' ? { w: 210, h: 297 } : { w: f.w, h: f.h };
  return `<!doctype html><html><head><meta charset="utf-8"><title>Fooddex labels</title><style>
@page { size: ${page.w}mm ${page.h}mm; margin: 0; }
* { box-sizing: border-box; margin: 0; padding: 0; }
html, body { background: ${light.surface}; color: ${light.ink}; font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.page { position: relative; width: ${page.w}mm; height: ${page.h}mm; overflow: hidden; page-break-after: always; break-after: page; }
.page:last-child { page-break-after: auto; break-after: auto; }
.cell { position: absolute; }
.label { position: relative; display: flex; align-items: center; overflow: hidden; }
.stripe { position: absolute; left: 0; top: 0; bottom: 0; width: 1.2mm; }
.qr { flex: none; }
.text { flex: 1; min-width: 0; display: flex; flex-direction: column; justify-content: center; gap: 0.6mm; }
.name { font-weight: 700; line-height: 1.1; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; word-break: break-word; }
.parent { color: ${light.muted}; line-height: 1.1; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.code { color: ${light.faint}; font-family: ui-monospace, monospace; letter-spacing: 0.3mm; }
</style></head><body>${pages.join('')}</body></html>`;
}
