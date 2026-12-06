import { ApiError, offDetails, type Client, type SyncEngine, type SyncStorage, type Tables } from '@fooddex/core';
import { Directory, File, Paths } from 'expo-file-system';
import { photoFile } from './photo';

/**
 * Product photos on the phone (#262). A photo taken for a product is kept in the app's files and sent
 * when the server is reachable; until then the app shows the kept file. Photos the household's products
 * show (its own and Open Food Facts' pictures) are downloaded once and kept, so they show offline too.
 * Up to BUDGET of them: past it, the ones looked at least recently go first.
 */

const KEY = 'fooddex.photos.v1';
/** Mike: 1-2 GB on the phone is fine. */
const BUDGET = 1024 ** 3;
/** Downloads per round, so a first sync of a big catalog doesn't hold the network for long. */
const PER_ROUND = 100;

type Kept = { name: string; size: number; used: number };
type Index = {
  /** Photo address → kept file. */
  kept: Record<string, Kept>;
  /** Product uid → a photo taken on this phone, still to be sent. */
  waiting: Record<string, { name: string; type: string }>;
};

const folder = () => new Directory(Paths.document, 'photos');
const fileOf = (name: string) => new File(folder(), name);
const remote = (url: string | null | undefined): url is string => !!url && /^https?:\/\//.test(url);
const extOf = (url: string, type?: string) =>
  (type?.split('/')[1] ?? url.split('?')[0].split('.').pop() ?? 'jpg').replace('jpeg', 'jpg').slice(0, 4).replace(/[^a-z0-9]/gi, '') || 'jpg';
const randomName = (ext: string) => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}.${ext}`;

export function createPhotoKeeper(storage: SyncStorage) {
  let index: Index = { kept: {}, waiting: {} };
  let loaded: Promise<void> | null = null;
  let running: Promise<void> | null = null;
  let dirty = false;

  const load = () =>
    (loaded ??= (async () => {
      try {
        const raw = await storage.get(KEY);
        if (raw) index = { kept: {}, waiting: {}, ...(JSON.parse(raw) as Partial<Index>) };
      } catch {
        // a broken index: start over, the files are downloaded again
      }
    })());
  const save = async () => {
    dirty = false;
    await storage.set(KEY, JSON.stringify(index)).catch(() => undefined);
  };
  const forget = (name: string) => {
    try {
      const f = fileOf(name);
      if (f.exists) f.delete();
    } catch {
      // already gone
    }
  };

  /** What to show for a photo: a waiting photo of the product, the kept file, else the address itself. */
  function uri(url: string | null, productUid: string): string | null {
    const waiting = productUid ? index.waiting[productUid] : undefined;
    if (waiting) return fileOf(waiting.name).uri;
    const kept = url ? index.kept[url] : undefined;
    if (!kept) return url;
    if (Date.now() - kept.used > 864e5) {
      kept.used = Date.now(); // looked at today: stays longer when space runs out
      dirty = true;
    }
    return fileOf(kept.name).uri;
  }

  /** Keeps a photo taken on the phone; false when it has none (a photo picked in a browser). */
  async function keep(productUid: string, form: FormData): Promise<boolean> {
    const picked = photoFile(form);
    if (!picked) return false;
    await load();
    try {
      folder().create({ idempotent: true, intermediates: true });
      const name = randomName(extOf(picked.name, picked.type));
      await new File(picked.uri).copy(fileOf(name));
      const before = index.waiting[productUid];
      if (before) forget(before.name);
      index.waiting[productUid] = { name, type: picked.type };
      await save();
      return true;
    } catch {
      return false; // no room or no file: send it straight away instead
    }
  }

  /** Sends the waiting photos to products the server has. A refused one (product gone, not a picture) is dropped. */
  async function send(engine: SyncEngine, online: Client): Promise<boolean> {
    let sent = false;
    for (const [productUid, w] of Object.entries(index.waiting)) {
      const product = engine.view.products[engine.shownAs(productUid)];
      if (product && product.id == null) continue; // made offline: not on the server yet
      try {
        if (product) {
          const form = new FormData();
          form.append('photo', { uri: fileOf(w.name).uri, name: w.name, type: w.type } as unknown as Blob);
          const p = await online.uploadPhoto(product.id!, form);
          // Its new address shows the file already here: no download.
          if (p.image_url) index.kept[p.image_url] = { name: w.name, size: fileOf(w.name).size ?? 0, used: Date.now() };
          sent = true;
        } else {
          forget(w.name);
        }
        delete index.waiting[productUid];
        await save();
      } catch (e) {
        if (e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 401) {
          forget(w.name);
          delete index.waiting[productUid];
          await save();
        } else {
          return sent; // offline or the server is down: try again after the next sync
        }
      }
    }
    return sent;
  }

  /** Every photo the products show: their own and Open Food Facts' pictures. */
  function wanted(t: Tables): string[] {
    const out = new Set<string>();
    for (const p of Object.values(t.products)) {
      if (remote(p.image_url)) out.add(p.image_url);
      const d = offDetails(p.off_data);
      for (const u of [d.image_front, d.image_ingredients, d.image_nutrition]) if (remote(u)) out.add(u);
    }
    return [...out];
  }

  /** Downloads photos not kept yet, drops ones no product shows any more, and keeps within BUDGET. */
  async function fetchMissing(t: Tables): Promise<void> {
    const want = wanted(t);
    const wantSet = new Set(want);
    for (const [url, k] of Object.entries(index.kept)) {
      if (!wantSet.has(url)) {
        forget(k.name);
        delete index.kept[url];
        dirty = true;
      }
    }
    let used = Object.values(index.kept).reduce((n, k) => n + k.size, 0);
    folder().create({ idempotent: true, intermediates: true });
    let fetched = 0;
    for (const url of want) {
      if (index.kept[url] || fetched >= PER_ROUND || used >= BUDGET) continue;
      const name = randomName(extOf(url));
      try {
        const f = await File.downloadFileAsync(url, fileOf(name));
        const size = f.size ?? 0;
        index.kept[url] = { name, size, used: 0 };
        used += size;
        fetched++;
        dirty = true;
      } catch {
        forget(name); // gone or offline: try again next round
        if (fetched === 0) break;
      }
    }
    // Over the budget: the ones looked at least recently go.
    const byUse = Object.entries(index.kept).sort((a, b) => a[1].used - b[1].used);
    while (used > BUDGET && byUse.length) {
      const [url, k] = byUse.shift()!;
      forget(k.name);
      used -= k.size;
      delete index.kept[url];
      dirty = true;
    }
    if (dirty) await save();
  }

  /** After a sync with the server: send what waits, then fetch what is missing. One round at a time. */
  function afterSync(engine: SyncEngine, online: Client): Promise<void> {
    return (running ??= (async () => {
      try {
        await load();
        if (await send(engine, online)) await engine.sync();
        await fetchMissing(engine.view);
      } catch {
        // photos are a nice-to-have: never stop the app over them
      } finally {
        running = null;
      }
    })());
  }

  /** Signed out: the household's photos leave the phone too. */
  async function clear(): Promise<void> {
    index = { kept: {}, waiting: {} };
    try {
      const dir = folder();
      if (dir.exists) dir.delete();
    } catch {
      // nothing to remove
    }
    await storage.remove(KEY).catch(() => undefined);
  }

  return { load, uri, keep, afterSync, clear };
}
