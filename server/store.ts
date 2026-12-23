import { constants, copyFileSync, existsSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { createDefaultLayout, parseLayout, type Layout } from '../shared/model.js';

/** Holds the room layout and mirrors it to a JSON file. */
export class LayoutStore {
  layout: Layout;
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly file: string) {
    this.layout = this.load();
  }

  private load(): Layout {
    let raw: string;
    try {
      raw = readFileSync(this.file, 'utf8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return createDefaultLayout();
      throw err;
    }
    try {
      const layout = parseLayout(JSON.parse(raw));
      // A hand-edited or restored file must win over older copies kept in browsers.
      layout.updatedAt = Math.max(layout.updatedAt, Math.floor(statSync(this.file).mtimeMs));
      return layout;
    } catch (err) {
      const backup = `${this.file}.broken-${Date.now()}`;
      renameSync(this.file, backup);
      console.warn(`room-layout.json is unreadable (${(err as Error).message}). Kept as ${backup}; using the default room.`);
      return createDefaultLayout();
    }
  }

  /** Returns false when `next` is older than what we already have. */
  set(next: Layout): boolean {
    if (next.updatedAt < this.layout.updatedAt) return false;
    this.layout = next;
    this.timer ??= setTimeout(() => this.tryFlush(), 300);
    return true;
  }

  private tryFlush() {
    try {
      this.flush();
    } catch (err) {
      console.error(`Could not save ${this.file}: ${(err as Error).message}`);
    }
  }

  /** Writes now. Goes through a temp file so a crash never leaves half a layout. */
  flush() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(this.layout, null, 2)}\n`);
    renameSync(tmp, this.file);
  }

  /**
   * Saves a scanned room at once. The first time, the file as it was is kept as
   * `<file>.before-scan`. On any error the old layout stays in place.
   */
  saveScan(next: Layout) {
    const backup = `${this.file}.before-scan`;
    const old = this.layout;
    if (!existsSync(backup)) {
      if (this.dirty || !existsSync(this.file)) this.flush();
      copyFileSync(this.file, backup, constants.COPYFILE_EXCL);
    }
    this.layout = next;
    try {
      this.flush();
    } catch (err) {
      this.layout = old;
      throw err;
    }
  }

  get dirty() {
    return this.timer !== null;
  }
}
