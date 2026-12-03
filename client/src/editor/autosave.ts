// Saves the document a moment after the last edit, one request at a time.

export type SaveState = 'saved' | 'dirty' | 'saving' | 'error';

const DELAY_MS = 900;

export class Autosaver {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private inflight: Promise<void> | null = null;
  private pending = false;

  constructor(
    private readonly save: () => Promise<void>,
    private readonly onState: (state: SaveState) => void,
  ) {}

  /** Note that the document changed. */
  touch(): void {
    this.pending = true;
    this.onState('dirty');
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), DELAY_MS);
  }

  /** Save now if anything is unsaved. Resolves when the server has the latest document (or the save failed). */
  async flush(): Promise<void> {
    clearTimeout(this.timer);
    while (this.inflight) await this.inflight;
    if (!this.pending) return;
    this.pending = false;
    this.onState('saving');
    this.inflight = this.save()
      .then(
        () => this.onState(this.pending ? 'dirty' : 'saved'),
        () => {
          // Keep the edit marked as unsaved; the next edit or a manual retry saves it.
          this.pending = true;
          this.onState('error');
        },
      )
      .finally(() => {
        this.inflight = null;
      });
    await this.inflight;
  }

  /** Forget unsaved edits (the document they belong to is gone). */
  discard(): void {
    clearTimeout(this.timer);
    this.pending = false;
    this.onState('saved');
  }
}
