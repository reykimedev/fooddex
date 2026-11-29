// Renders brand/*.svg to the PNGs the apps need. Run: node scripts/brand-assets.mjs (needs Playwright).
import { createRequire } from 'node:module';
import { copyFileSync, readFileSync } from 'node:fs';

// CommonJS require so a global Playwright install (NODE_PATH) works too.
const { chromium } = createRequire(import.meta.url)('playwright');

const jobs = [
  ['brand/icon.svg', 'mobile/assets/icon.png', 1024],
  ['brand/icon.svg', 'mobile/assets/splash-icon.png', 512],
  ['brand/icon.svg', 'mobile/assets/favicon.png', 48],
  ['brand/icon-foreground.svg', 'mobile/assets/android-icon-foreground.png', 1024],
  ['brand/icon-monochrome.svg', 'mobile/assets/android-icon-monochrome.png', 1024],
];
const browser = await chromium.launch();
const page = await browser.newPage();
for (const [src, out, size] of jobs) {
  await page.setViewportSize({ width: size, height: size });
  const svg = readFileSync(src, 'utf8').replace('<svg ', `<svg width="${size}" height="${size}" `);
  await page.setContent(`<html><body style="margin:0;background:transparent">${svg}</body></html>`);
  await page.screenshot({ path: out, omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
}
await browser.close();
copyFileSync('brand/icon.svg', 'frontend/public/icon.svg');
