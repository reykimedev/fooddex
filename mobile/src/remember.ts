/** Where the last answers are kept: the phone's app storage, or localStorage in a browser. */
export interface Keep {
  get: (key: string) => Promise<string | null>;
  set: (key: string, value: string) => Promise<void>;
  remove: (key: string) => Promise<void>;
}

/** The answers kept so that the account still shows without the server (who you are, your household). */
export const rememberedKeys = ['me', 'members', 'devices', 'cards', 'scans', 'searches'] as const;

/** Keep an answer that came another way (who you are, from signing in). */
export async function keepAnswer(keep: Keep, key: string, value: unknown): Promise<void> {
  await keep.set(`remembered.${key}`, JSON.stringify(value)).catch(() => undefined);
}

async function kept<T>(keep: Keep, key: string): Promise<T | undefined> {
  const raw = await keep.get(`remembered.${key}`).catch(() => null);
  if (raw === null) return undefined;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return undefined;
  }
}

/**
 * A server call that remembers its last answer. Without a connection (no answer, or the server or its
 * proxy failing with 5xx) it gives the remembered one instead, so the avatar shows your initial and
 * not "?". A refusal such as 401 still fails: a revoked session must bring back the sign-in.
 *
 * A phone with a weak or captive network can wait a long time before fetch gives up. After `patience`
 * ms the remembered answer is given while the call carries on and keeps its answer for next time.
 */
export function remembered<A extends unknown[], T>(keep: Keep, key: string, call: (...a: A) => Promise<T>, patience = 1500) {
  return async (...a: A): Promise<T> => {
    const fresh = call(...a).then(async (value) => {
      await keepAnswer(keep, key, value);
      return value;
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const slow = new Promise<'slow'>((resolve) => { timer = setTimeout(() => resolve('slow'), patience); });
    try {
      const first = await Promise.race([fresh, slow]);
      if (first !== 'slow') return first;
      const old = await kept<T>(keep, key);
      if (old !== undefined) {
        fresh.catch(() => undefined);
        return old;
      }
      return await fresh;
    } catch (e) {
      if (!unreachable(e)) throw e;
      const old = await kept<T>(keep, key);
      if (old === undefined) throw e;
      return old;
    } finally {
      clearTimeout(timer);
    }
  };
}

/** Forget every remembered answer (at sign-out). */
export async function forgetRemembered(keep: Keep): Promise<void> {
  await Promise.all(rememberedKeys.map((k) => keep.remove(`remembered.${k}`).catch(() => undefined)));
}

/** No answer at all (fetch failed) or the server side is down; not a refusal of this session. */
export function unreachable(e: unknown): boolean {
  const status = (e as { status?: unknown } | null)?.status;
  return typeof status !== 'number' || status >= 500;
}
