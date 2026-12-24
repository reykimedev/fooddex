/** How the last change is doing: nothing changed yet, on its way, saved, or not saved (kept, to try again). */
export type SaveState = 'idle' | 'saving' | 'saved' | 'failed';

/**
 * Saves a form's changes by themselves. Only the changed fields are sent, so a change someone else made to
 * another field stays. One request runs at a time, so an older value never lands after a newer one.
 */
export class AutoSave<P extends object> {
  private waiting: Partial<P> = {};
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running = false;
  private readonly save: (patch: Partial<P>) => Promise<unknown>;
  private readonly onState: (state: SaveState) => void;

  constructor(save: (patch: Partial<P>) => Promise<unknown>, onState: (state: SaveState) => void = () => {}) {
    this.save = save;
    this.onState = onState;
  }

  /** A picked value goes out at once; typed text passes `wait`, to go out when the typing pauses. */
  change(patch: Partial<P>, wait = 0): void {
    this.waiting = { ...this.waiting, ...patch };
    this.onState('saving');
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), wait);
  }

  /** Forget a change not sent yet, such as a name typed and then emptied. */
  drop(...fields: (keyof P)[]): void {
    for (const f of fields) delete this.waiting[f];
    if (!this.running && !this.left()) this.onState('idle');
  }

  /** Send what is waiting now: the form closes, the app goes to the background, or a failed change is tried again. */
  async flush(): Promise<void> {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (this.running || !this.left()) return;
    this.running = true;
    this.onState('saving');
    try {
      // Changes made meanwhile go next, unless they still wait for the typing to pause.
      while (this.left() && this.timer === undefined) {
        const patch = this.waiting;
        this.waiting = {};
        try {
          await this.save(patch);
        } catch {
          this.waiting = { ...patch, ...this.waiting };
          if (this.timer === undefined) this.onState('failed');
          return;
        }
      }
      if (!this.left()) this.onState('saved');
    } finally {
      this.running = false;
    }
  }

  private left(): boolean {
    return Object.keys(this.waiting).length > 0;
  }
}
