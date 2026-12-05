import { nextStamp, seen } from './clock.ts';
import { applyLocal, type Action, type ActionData, type ActionResult, type ActionType } from './actions.ts';
import { within } from '../refresh.ts';
import { cloneTables, emptyTables, removeRow, tableNames, type TableName, type Tables } from './rows.ts';

/** Where the phone keeps its copy: SQLite on Android, a Map in tests. Values are JSON text. */
export interface SyncStorage {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

export type PullResponse = {
  cursor: number;
  reset: boolean;
  changes: Partial<Record<TableName, Record<string, unknown>[]>>;
  deleted: { table: string; uid: string }[];
  /** Server time (ISO); older servers leave it out. */
  clock?: string;
};
export type PushResponse = { results: ActionResult[]; cursor: number; clock?: string };

/** The two sync calls; createClient(...).syncPull / syncPush fit. */
export interface SyncTransport {
  pull(since: number): Promise<PullResponse>;
  push(actions: Action[]): Promise<PushResponse>;
}

/** A change the server did not take as sent, for the "couldn't sync" sheet. */
export type Problem = { action: Action; result: ActionResult };

export type SyncStatus = {
  /** null until the first try. */
  online: boolean | null;
  syncing: boolean;
  /** Changes not yet confirmed by the server. */
  pending: number;
  lastSync: string | null;
  /** The server refused the session: changes wait until signing in again. */
  signedOut: boolean;
  problems: Problem[];
};

type Saved = {
  cursor: number;
  tables: Tables;
  queue: Action[];
  /** Sent and confirmed, but the pull that brings them back has not happened yet. */
  sent: { action: Action; until: number }[];
  aliases: Record<string, string>;
  problems: Problem[];
  lastSync: string | null;
  /** The hybrid clock: the last stamp given out or the newest server time seen, in ms. Missing in older copies. */
  clock?: number;
};

const KEY = 'fooddex.sync.v1';
const BATCH = 200;

/** An error the transport throws when the server answered with this HTTP status. */
const statusOf = (e: unknown): number | undefined =>
  typeof e === 'object' && e !== null && typeof (e as { status?: unknown }).status === 'number' ? (e as { status: number }).status : undefined;

export function randomUid(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return c.randomUUID();
  // Hermes has no crypto.randomUUID; uids only need to be unique, not secret.
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (ch) => {
    const r = (Math.random() * 16) | 0;
    return (ch === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

export type EngineOptions = {
  storage: SyncStorage;
  transport: SyncTransport;
  newUid?: () => string;
  now?: () => Date;
  /** How long any sync may take before the status says offline (default SYNC_PATIENCE_MS). A late answer still brings it back. */
  patienceMs?: number;
};

/** A sync with no answer after this long reads as "not reachable", also for the sync every 30 seconds. */
export const SYNC_PATIENCE_MS = 10_000;

/** A gateway in front of the server answering "bad gateway / unavailable / timed out" means the server itself is not reachable. */
const GATEWAY_DOWN = new Set([502, 503, 504]);

/**
 * The phone's copy of the household's data, the queue of changes made on it, and syncing both ways.
 *
 * What the screens read (`view`) is the server's copy with the queued changes applied on top, so a
 * change shows at once and stays visible until the server's own version of it arrives.
 */
export class SyncEngine {
  private state: Saved = { cursor: 0, tables: emptyTables(), queue: [], sent: [], aliases: {}, problems: [], lastSync: null };
  private viewCache: Tables | null = null;
  /** Merges the phone made while showing queued changes (a second "Migros" is the one there is). */
  private viewAliases: Record<string, string> = {};
  private statusCache: SyncStatus | null = null;
  private listeners = new Set<() => void>();
  private running: Promise<void> | null = null;
  private again = false;
  private online: boolean | null = null;
  private signedOut = false;
  private readonly newUid: () => string;
  private readonly now: () => Date;

  private readonly opts: EngineOptions;

  constructor(opts: EngineOptions) {
    this.opts = opts;
    this.newUid = opts.newUid ?? randomUid;
    this.now = opts.now ?? (() => new Date());
  }

  async load(): Promise<void> {
    const raw = await this.opts.storage.get(KEY);
    if (raw) {
      const saved = JSON.parse(raw) as Saved;
      // A copy saved by an older app lacks newer tables (types): start those empty, the next pull fills them.
      this.state = { ...this.state, ...saved, tables: { ...emptyTables(), ...saved.tables } };
      // Rows from before a table came to the phones (history, #256) never come in a pull "since": get everything once.
      if (tableNames.some((name) => !(name in (saved.tables ?? {})))) this.state.cursor = 0;
    }
    this.changed();
  }

  /** Signing out (or a revoked phone) removes the copy. Queued changes are lost, so the app asks first. */
  async clear(): Promise<void> {
    this.state = { cursor: 0, tables: emptyTables(), queue: [], sent: [], aliases: {}, problems: [], lastSync: null };
    this.signedOut = false;
    await this.opts.storage.remove(KEY);
    this.changed();
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** The same object until something changes (fits React's useSyncExternalStore). */
  get status(): SyncStatus {
    return (this.statusCache ??= {
      online: this.online,
      syncing: this.running !== null,
      pending: this.state.queue.length,
      lastSync: this.state.lastSync,
      signedOut: this.signedOut,
      problems: this.state.problems,
    });
  }

  get cursor(): number {
    return this.state.cursor;
  }

  /** The server copy with every change not yet back from the server applied on top. */
  get view(): Tables {
    if (!this.viewCache) {
      const t = cloneTables(this.state.tables);
      const aliases = { ...this.state.aliases };
      for (const s of this.state.sent) if (s.until > this.state.cursor) applyLocal(t, s.action, aliases);
      for (const a of this.state.queue) applyLocal(t, a, aliases);
      this.viewCache = t;
      this.viewAliases = aliases;
    }
    return this.viewCache;
  }

  /** A fresh uid, for a row an action will create. */
  newId(): string {
    return this.newUid();
  }

  /** The uid a row ended up with (after a merge the server or the phone made). */
  resolve(uid: string): string {
    return this.state.aliases[uid] ?? uid;
  }

  /** The uid a row has in `view`: also after a merge the phone made for a change not sent yet. */
  shownAs(uid: string): string {
    void this.view; // fills viewAliases
    const aliases = this.viewAliases;
    let u = uid;
    for (let i = 0; i < 10 && aliases[u]; i++) u = aliases[u];
    return u;
  }

  /** Queue a change, show it at once, and try to send it. Returns the row's uid. */
  async apply<T extends ActionType>(type: T, data: ActionData[T], uid: string = this.newUid()): Promise<string> {
    const at = nextStamp(this.state.clock ?? 0, this.now().getTime());
    this.state.clock = at;
    const action: Action = { id: this.newUid(), type, uid: this.resolve(uid), data, at: new Date(at).toISOString() };
    this.state.queue.push(action);
    await this.save();
    this.changed();
    return action.uid;
  }

  /** "Used one": also names the list entry the phone shows when it was the last one. */
  useStock(stockUid: string, amount = 1): Promise<string> {
    return this.apply('stock.use', { amount, entry_uid: this.newUid() }, stockUid);
  }

  dismissProblem(actionId: string): Promise<void> {
    this.state.problems = this.state.problems.filter((p) => p.action.id !== actionId);
    this.changed();
    return this.save();
  }

  /** Push the queue, then pull. Calls while one runs are folded into one more run. */
  sync(): Promise<void> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = (async () => {
      try {
        do {
          this.again = false;
          await this.pushAll();
          await this.pull();
          this.online = true;
          this.signedOut = false;
          this.state.lastSync = this.now().toISOString();
          await this.save();
        } while (this.again);
      } catch (e) {
        const status = statusOf(e);
        if (status === 401) this.signedOut = true;
        else if (status === undefined || GATEWAY_DOWN.has(status)) this.online = false;
        // Other server errors: the server answered, so keep the queue and try again at the next trigger.
      } finally {
        this.running = null;
        this.changed();
      }
    })();
    const run = this.running;
    // Online only after a real answer: a request that hangs (a server cut off from mobile data can
    // leave it open for minutes) must not leave the last "connected" standing.
    const timer = setTimeout(() => this.slow(run), this.opts.patienceMs ?? SYNC_PATIENCE_MS);
    (timer as { unref?: () => void }).unref?.();
    void run.finally(() => clearTimeout(timer));
    this.changed();
    return run;
  }

  /**
   * A sync the user is waiting on (pull down, Retry): gives up waiting after `ms`. A server that is
   * down without refusing the connection can keep a request open for minutes; after `ms` the bar says
   * offline and the spinner can stop. The sync carries on and sets the status again when it ends.
   */
  async syncWithin(ms: number): Promise<'done' | 'slow'> {
    const run = this.sync();
    if ((await within(run, ms)) === 'done') return 'done';
    this.slow(run);
    return 'slow';
  }

  /** `run` is still waiting for the server: say offline until it answers. */
  private slow(run: Promise<void>): void {
    if (this.running !== run || this.online === false) return;
    this.online = false;
    this.changed();
  }

  private async pushAll(): Promise<void> {
    while (this.state.queue.length) {
      const batch = this.state.queue.slice(0, BATCH);
      const res = await this.opts.transport.push(batch);
      this.state.clock = seen(this.state.clock ?? 0, res.clock);
      const byId = new Map(res.results.map((r) => [r.id, r]));
      for (const action of batch) {
        const r = byId.get(action.id);
        if (!r) continue;
        if (r.status === 'merged' && r.into) this.state.aliases[action.uid] = r.into;
        if (r.status === 'skipped' || r.status === 'rejected') this.state.problems.push({ action, result: r });
        else this.state.sent.push({ action, until: res.cursor });
      }
      this.state.queue = this.state.queue.filter((a) => !byId.has(a.id));
      this.viewCache = null;
      await this.save();
      if (!byId.size) break; // a server that answers nothing: don't loop
    }
  }

  private async pull(): Promise<void> {
    const res = await this.opts.transport.pull(this.state.cursor);
    this.state.clock = seen(this.state.clock ?? 0, res.clock);
    const t = res.reset ? emptyTables() : this.state.tables;
    for (const name of tableNames) {
      const rows = (res.changes[name] ?? []) as { uid: string }[];
      const table = t[name] as Record<string, unknown>;
      for (const row of rows) table[row.uid] = row;
    }
    for (const d of res.deleted) if ((tableNames as string[]).includes(d.table)) removeRow(t, d.table as TableName, d.uid);
    this.state.tables = t;
    this.state.cursor = res.cursor;
    this.state.sent = this.state.sent.filter((s) => s.until > res.cursor);
    this.viewCache = null;
  }

  private save(): Promise<void> {
    return this.opts.storage.set(KEY, JSON.stringify(this.state));
  }

  private changed(): void {
    this.viewCache = null;
    this.statusCache = null;
    for (const l of this.listeners) l();
  }
}

/** A storage for tests and for the first start before SQLite is open. */
export function memoryStorage(): SyncStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    get: async (k) => data.get(k) ?? null,
    set: async (k, v) => void data.set(k, v),
    remove: async (k) => void data.delete(k),
  };
}
