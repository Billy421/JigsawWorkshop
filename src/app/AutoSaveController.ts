import { Jigsaw } from '../core/Jigsaw';
import { Settings } from '../core/Settings';
import { calculateProgress } from '../storage/ImageUtils';
import { PuzzleRepository } from '../storage/PuzzleRepository';
import { PuzzleBackgroundConfig, StoredPuzzleMeta, StoredPuzzleState, ViewMatrixTuple } from '../storage/types';

export type SaveStatusState = 'hidden' | 'dirty' | 'saving' | 'saved';

export interface AutoSaveHost {
  getJigsaw(): Jigsaw | null;
  getCurrentPuzzleId(): string | null;
  getCurrentPuzzleMeta(): StoredPuzzleMeta | null;
  setCurrentPuzzleMeta(meta: StoredPuzzleMeta): void;
  getViewMatrixTuple(): ViewMatrixTuple;
  getCurrentBackgroundConfig(): PuzzleBackgroundConfig;
  isPointerActive(): boolean;
}

export class AutoSaveController {
  private static readonly AUTO_SAVE_INTERVAL_MS = 30_000;

  private readonly autosaveSegment = document.getElementById('autosave-segment')!;
  private readonly btnAutosaveToggle = document.getElementById('btn-autosave-toggle') as HTMLButtonElement;
  private readonly btnAutosaveSave = document.getElementById('btn-autosave-save') as HTMLButtonElement;
  private readonly autosaveStatusLabel = document.getElementById('autosave-status-label')!;

  private isDirty = false;
  private isSaving = false;
  private autoSaveTimer: number | undefined;
  private autoSaveCountdownInterval: number | undefined;
  private autoSaveDueAt = 0;
  private saveFeedbackTimer: number | undefined;
  private saveStatusState: SaveStatusState = 'hidden';

  constructor(
    private readonly repo: PuzzleRepository,
    private readonly host: AutoSaveHost
  ) {
    this.initUI();
    this.setStatus('hidden');
  }

  public get dirty(): boolean {
    return this.isDirty;
  }

  public reset(status: SaveStatusState = 'hidden'): void {
    this.clearTimers();
    this.isDirty = false;
    this.setStatus(status);
  }

  public markDirty(immediate = false): void {
    const jigsaw = this.host.getJigsaw();
    if (!jigsaw || !this.host.getCurrentPuzzleId()) return;
    this.isDirty = true;

    if (!Settings.instance.autoSaveEnabled) {
      this.setStatus('dirty');
      return;
    }

    if (immediate || jigsaw.getTileGroupsLeft() <= 1) {
      void this.flush();
      return;
    }

    this.schedule();
  }

  public async flush(force = false): Promise<void> {
    if (!force && !Settings.instance.autoSaveEnabled) return;
    this.clearTimers();
    const jigsaw = this.host.getJigsaw();
    const puzzleId = this.host.getCurrentPuzzleId();
    if (!this.isDirty || this.isSaving || !jigsaw || !puzzleId) return;

    this.isSaving = true;
    this.isDirty = false;
    this.setStatus('saving');
    try {
      const snap = this.buildSnapshot();
      if (snap) {
        await this.repo.savePuzzle(snap.meta, snap.state);
        this.host.setCurrentPuzzleMeta(snap.meta);
      } else {
        const bytes = jigsaw.serialize();
        const bufferCopy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
        const updated = await this.repo.updatePuzzleState(
          puzzleId,
          bufferCopy,
          jigsaw.getTileGroupsLeft(),
          this.host.getViewMatrixTuple(),
          this.host.getCurrentBackgroundConfig(),
          jigsaw.totalTiles
        );
        if (updated) this.host.setCurrentPuzzleMeta(updated);
      }

      if (this.isDirty) {
        if (Settings.instance.autoSaveEnabled) {
          this.schedule();
        } else {
          this.setStatus('dirty');
        }
      } else {
        this.setStatus('saved', force ? '✓ Gespeichert' : undefined);
      }
    } catch {
      this.isDirty = true;
      if (Settings.instance.autoSaveEnabled) {
        this.schedule();
      } else {
        this.setStatus('dirty');
      }
    } finally {
      this.isSaving = false;
    }
  }

  /**
   * Synchronously starts the IndexedDB write on tab switch / page close without awaiting microtasks,
   * maximizing reliability when the browser closes the tab or window.
   */
  public flushSync(): void {
    if (!Settings.instance.autoSaveEnabled) return;
    this.clearTimers();
    if (!this.isDirty || !this.host.getJigsaw() || !this.host.getCurrentPuzzleId()) return;

    const snap = this.buildSnapshot();
    if (snap && this.repo.savePuzzleSnapshotSync(snap.meta, snap.state)) {
      this.host.setCurrentPuzzleMeta(snap.meta);
      this.isDirty = false;
      this.setStatus('saved');
      return;
    }
    void this.flush();
  }

  public async saveManual(): Promise<void> {
    if (!this.host.getJigsaw()) return;
    this.isDirty = true;
    await this.flush(true);
  }

  public setStatus(state: SaveStatusState, customText?: string): void {
    window.clearTimeout(this.saveFeedbackTimer);
    this.saveStatusState = state;
    const enabled = Settings.instance.autoSaveEnabled;
    const jigsaw = this.host.getJigsaw();
    this.refreshToggleUI();
    this.autosaveSegment.classList.remove('is-dirty', 'is-saving', 'is-saved');

    if (state === 'hidden' || !jigsaw) {
      this.autosaveStatusLabel.textContent = enabled ? 'Auto' : 'Aus';
      this.btnAutosaveSave.disabled = true;
      this.btnAutosaveSave.title = enabled
        ? 'Automatisches Speichern aktiv (kein Puzzle geladen)'
        : 'Automatisches Speichern deaktiviert (kein Puzzle geladen)';
      return;
    }

    if (state === 'saving') {
      this.autosaveSegment.classList.add('is-saving');
      this.autosaveStatusLabel.textContent = customText ?? 'Speichert…';
      this.btnAutosaveSave.disabled = true;
      this.btnAutosaveSave.title = 'Spielstand wird gespeichert…';
      return;
    }

    this.btnAutosaveSave.disabled = false;

    if (state === 'dirty') {
      this.autosaveSegment.classList.add('is-dirty');
      if (enabled) {
        this.autosaveStatusLabel.textContent = customText ?? 'Auto';
        this.btnAutosaveSave.title = 'Wird automatisch gespeichert – klicken zum sofortigen Speichern (Strg+S)';
      } else {
        this.autosaveStatusLabel.textContent = customText ?? 'Speichern';
        this.btnAutosaveSave.title = 'Ungespeicherte Änderungen (Auto-Save aus) – klicken zum Speichern (Strg+S)';
      }
      return;
    }

    // state === 'saved'
    if (customText) {
      this.autosaveSegment.classList.add('is-saved');
      this.autosaveStatusLabel.textContent = customText;
      this.btnAutosaveSave.title = 'Spielstand ist lokal im Browser gespeichert';
      this.saveFeedbackTimer = window.setTimeout(() => {
        if (!this.isDirty && !this.isSaving && this.host.getJigsaw() && this.saveStatusState === 'saved') {
          this.setStatus('saved');
        }
      }, 2000);
      return;
    }

    if (enabled) {
      this.autosaveSegment.classList.add('is-saved');
      this.autosaveStatusLabel.textContent = '✓ Auto';
      this.btnAutosaveSave.title = 'Spielstand ist lokal im Browser gespeichert – klicken zum erneuten Speichern (Strg+S)';
    } else {
      this.autosaveStatusLabel.textContent = 'Aus';
      this.btnAutosaveSave.title = 'Auto-Save ist deaktiviert – klicken zum manuellen Speichern (Strg+S)';
    }
  }

  private initUI(): void {
    this.btnAutosaveToggle.addEventListener('click', () => {
      const next = !Settings.instance.autoSaveEnabled;
      Settings.instance.autoSaveEnabled = next;
      const jigsaw = this.host.getJigsaw();
      if (!next) {
        this.clearTimers();
        if (!this.isSaving) {
          this.setStatus(jigsaw ? (this.isDirty ? 'dirty' : 'saved') : 'hidden');
        } else {
          this.refreshToggleUI();
        }
      } else {
        if (jigsaw && this.isDirty && !this.isSaving) {
          if (jigsaw.getTileGroupsLeft() <= 1) {
            void this.flush();
          } else {
            this.schedule();
          }
        } else if (!this.isSaving) {
          this.setStatus(jigsaw ? (this.isDirty ? 'dirty' : 'saved') : 'hidden');
        } else {
          this.refreshToggleUI();
        }
      }
    });

    this.btnAutosaveSave.addEventListener('click', () => {
      if (this.host.getJigsaw() && !this.isSaving) {
        void this.saveManual();
      }
    });
  }

  private clearTimers(): void {
    window.clearTimeout(this.autoSaveTimer);
    this.autoSaveTimer = undefined;
    window.clearInterval(this.autoSaveCountdownInterval);
    this.autoSaveCountdownInterval = undefined;
    this.autoSaveDueAt = 0;
  }

  private schedule(delayMs = AutoSaveController.AUTO_SAVE_INTERVAL_MS): void {
    if (!Settings.instance.autoSaveEnabled) return;
    if (this.autoSaveTimer !== undefined) return;
    this.autoSaveDueAt = Date.now() + delayMs;
    this.autoSaveTimer = window.setTimeout(() => {
      this.clearTimers();
      if (this.host.isPointerActive()) {
        // Defer auto-save briefly while the user is actively dragging/panning
        this.schedule(500);
        return;
      }
      void this.flush();
    }, delayMs);

    this.updateDirtyCountdown();
    this.autoSaveCountdownInterval = window.setInterval(() => {
      this.updateDirtyCountdown();
    }, 1000);
  }

  private updateDirtyCountdown(): void {
    if (!this.isDirty || this.isSaving || !Settings.instance.autoSaveEnabled) return;
    const remainingSec = Math.max(1, Math.ceil((this.autoSaveDueAt - Date.now()) / 1000));
    this.setStatus('dirty', `In ${remainingSec} s`);
  }

  private refreshToggleUI(): void {
    const enabled = Settings.instance.autoSaveEnabled;
    this.autosaveSegment.classList.toggle('is-disabled', !enabled);
    this.btnAutosaveToggle.setAttribute('aria-pressed', String(!enabled));
    this.btnAutosaveToggle.title = enabled
      ? 'Automatisches Speichern deaktivieren'
      : 'Automatisches Speichern aktivieren';
  }

  private buildSnapshot(): { meta: StoredPuzzleMeta; state: StoredPuzzleState } | null {
    const jigsaw = this.host.getJigsaw();
    const puzzleId = this.host.getCurrentPuzzleId();
    const meta = this.host.getCurrentPuzzleMeta();
    if (!jigsaw || !puzzleId || !meta) return null;

    const bytes = jigsaw.serialize();
    const bufferCopy =
      bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
        ? (bytes.buffer as ArrayBuffer)
        : (bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
    const groupsLeft = jigsaw.getTileGroupsLeft();
    const updatedMeta: StoredPuzzleMeta = {
      ...meta,
      totalTiles: jigsaw.totalTiles,
      groupsLeft,
      progress: calculateProgress(jigsaw.totalTiles, groupsLeft),
      updatedAt: Date.now(),
    };
    return {
      meta: updatedMeta,
      state: {
        puzzleId,
        jgwBytes: bufferCopy,
        viewMatrix: this.host.getViewMatrixTuple(),
        background: this.host.getCurrentBackgroundConfig(),
      },
    };
  }
}
