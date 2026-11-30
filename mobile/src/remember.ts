/** Where the last answers are kept: the phone's app storage, next to its copy of the household. */
export interface Keep {
  get: (key: string) => Promise<string | null>;
  set: (key: string, value: string) => Promise<void>;
  remove: (key: string) => Promise<void>;
}

/** The answers kept so that the account still shows without the server (who you are, your household). */
export const rememberedKeys = ['me', 'members', 'devices', 'cards'] as const;

/**
 * A server call that remembers its last answer. Without a connection (no answer, or the server or its
 * proxy failing with 5xx) it gives the remembered one instead, so the avatar shows your initial and
 * not "?". A refusal such as 401 still fails: a revoked session must bring back the sign-in.
 */
export function remembered<A extends unknown[], T>(keep: Keep, key: string, call: (...a: A) => Promise<T>) {
  return async (...a: A): Promise<T> => {
    try {
      const value = await call(...a);
      await keep.set(`remembered.${key}`, JSON.stringify(value)).catch(() => undefined);
      return value;
    } catch (e) {
      if (!unreachable(e)) throw e;
      const kept = await keep.get(`remembered.${key}`).catch(() => null);
      if (kept === null) throw e;
      try {
        return JSON.parse(kept) as T;
      } catch {
        throw e;
      }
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
