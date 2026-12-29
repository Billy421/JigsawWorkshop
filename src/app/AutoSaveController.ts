import { Jigsaw } from '../core/Jigsaw';
import { Settings } from '../core/Settings';
import { t } from '../i18n';
import { calculateProgress } from '../storage/ImageUtils';
import { PuzzleRepository } from '../storage/PuzzleRepository';
import { BoxNamesMap, PuzzleBackgroundConfig, StoredPuzzleMeta, StoredPuzzleState, ViewMatrixTuple } from '../storage/types';

export type SaveStatusState = 'hidden' | 'dirty' | 'saving' | 'saved';

export interface AutoSaveHost {
  getJigsaw(): Jigsaw | null;
  getCurrentPuzzleId(): string | null;
  getCurrentPuzzleMeta(): StoredPuzzleMeta | null;
  setCurrentPuzzleMeta(meta: StoredPuzzleMeta): void;
  getViewMatrixTuple(): ViewMatrixTuple;
  getCurrentBackgroundConfig(): PuzzleBackgroundConfig;
  getBoxNames?(): BoxNamesMap | undefined;
  isPointerActive(): boolean;
  flushPlayTime?(): void;
}

export interface AutoSaveUI {
  autosaveSegment: {
    classList: {
      add: (...tokens: string[]) => void;
      remove: (...tokens: string[]) => void;
      toggle: (token: string, force?: boolean) => boolean;
    };
  };
  btnAutosaveToggle: {
    addEventListener: (type: 'click', listener: () => void) => void;
    setAttribute: (name: string, value: string) => void;
    title: string;
  };
  btnAutosaveSave: {
    addEventListener: (type: 'click', listener: () => void) => void;
    disabled: boolean;
    title: string;
  };
  autosaveStatusLabel: {
    textContent: string | null;
  };
}

function getTimerApi(): Pick<typeof globalThis, 'setTimeout' | 'clearTimeout' | 'setInterval' | 'clearInterval'> {
  return typeof window !== 'undefined' ? window : globalThis;
}

export class AutoSaveController {
  private static readonly AUTO_SAVE_INTERVAL_MS = 30_000;

  private readonly autosaveSegment: AutoSaveUI['autosaveSegment'];
  private readonly btnAutosaveToggle: AutoSaveUI['btnAutosaveToggle'];
  private readonly btnAutosaveSave: AutoSaveUI['btnAutosaveSave'];
  private readonly autosaveStatusLabel: AutoSaveUI['autosaveStatusLabel'];

  private isDirty = false;
  private isSaving = false;
  private inFlightFlush: Promise<void> | null = null;
  private pendingForceFlush = false;
  private autoSaveTimer: ReturnType<typeof setTimeout> | undefined;
  private autoSaveCountdownInterval: ReturnType<typeof setInterval> | undefined;
  private autoSaveDueAt = 0;
  private saveFeedbackTimer: ReturnType<typeof setTimeout> | undefined;
  private saveStatusState: SaveStatusState = 'hidden';

  constructor(
    private readonly repo: PuzzleRepository,
    private readonly host: AutoSaveHost,
    ui?: AutoSaveUI
  ) {
    const resolved = ui ?? {
      autosaveSegment: document.getElementById('autosave-segment')!,
      btnAutosaveToggle: document.getElementById('btn-autosave-toggle') as HTMLButtonElement,
      btnAutosaveSave: document.getElementById('btn-autosave-save') as HTMLButtonElement,
      autosaveStatusLabel: document.getElementById('autosave-status-label')!,
    };
    this.autosaveSegment = resolved.autosaveSegment;
    this.btnAutosaveToggle = resolved.btnAutosaveToggle;
    this.btnAutosaveSave = resolved.btnAutosaveSave;
    this.autosaveStatusLabel = resolved.autosaveStatusLabel;
    this.initUI();
    this.setStatus('hidden');
  }

  public get dirty(): boolean {
    return this.isDirty;
  }

  public get saving(): boolean {
    return this.isSaving;
  }

  public reset(status: SaveStatusState = 'hidden'): void {
    this.clearTimers();
    this.isDirty = false;
    this.pendingForceFlush = false;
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

    if (force) {
      this.pendingForceFlush = true;
    }

    while (true) {
      if (this.inFlightFlush) {
        await this.inFlightFlush;
        if (!this.isDirty || (!force && !this.pendingForceFlush && !Settings.instance.autoSaveEnabled)) {
          return;
        }
        continue;
      }

      const jigsaw = this.host.getJigsaw();
      const puzzleId = this.host.getCurrentPuzzleId();
      if (!this.isDirty || !jigsaw || !puzzleId) {
        this.pendingForceFlush = false;
        return;
      }

      const isForced = force || this.pendingForceFlush;
      this.pendingForceFlush = false;
      this.isSaving = true;
      this.isDirty = false;
      this.setStatus('saving');

      let saveSucceeded = false;
      const runPromise = (async () => {
        try {
          const snap = this.buildSnapshot();
          if (snap) {
            await this.repo.savePuzzle(snap.meta, snap.state);
            if (this.host.getCurrentPuzzleId() === puzzleId && this.host.getJigsaw() === jigsaw) {
              this.host.setCurrentPuzzleMeta(snap.meta);
            }
          } else {
            const bytes = jigsaw.serialize();
            const bufferCopy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
            const updated = await this.repo.updatePuzzleState(
              puzzleId,
              bufferCopy,
              jigsaw.getTileGroupsLeft(),
              this.host.getViewMatrixTuple(),
              this.host.getCurrentBackgroundConfig(),
              jigsaw.totalTiles,
              this.host.getBoxNames?.()
            );
            if (updated && this.host.getCurrentPuzzleId() === puzzleId && this.host.getJigsaw() === jigsaw) {
              this.host.setCurrentPuzzleMeta(updated);
            }
          }
          saveSucceeded = true;
        } catch {
          if (this.host.getCurrentPuzzleId() === puzzleId && this.host.getJigsaw() === jigsaw) {
            this.isDirty = true;
          }
        } finally {
          this.isSaving = false;
          this.inFlightFlush = null;
        }
      })();

      this.inFlightFlush = runPromise;
      await runPromise;

      const stillSamePuzzle = this.host.getCurrentPuzzleId() === puzzleId && this.host.getJigsaw() === jigsaw;
      if (!stillSamePuzzle) {
        return;
      }

      if (!saveSucceeded) {
        if (Settings.instance.autoSaveEnabled) {
          this.schedule();
        } else {
          this.setStatus('dirty');
        }
        return;
      }

      if (this.isDirty) {
        if (this.pendingForceFlush || jigsaw.getTileGroupsLeft() <= 1) {
          continue;
        }
        if (Settings.instance.autoSaveEnabled) {
          this.schedule();
        } else {
          this.setStatus('dirty');
        }
        return;
      }

      this.setStatus('saved', isForced ? t('autosave.saved') : undefined);
      return;
    }
  }

  /**
   * Synchronously starts the IndexedDB write on tab switch / page close without awaiting microtasks,
   * maximizing reliability when the browser closes the tab or window.
   */
  public flushSync(): void {
    if (!Settings.instance.autoSaveEnabled) return;
    this.clearTimers();
    const jigsaw = this.host.getJigsaw();
    const puzzleId = this.host.getCurrentPuzzleId();
    if (this.isSaving || !this.isDirty || !jigsaw || !puzzleId) return;

    const snap = this.buildSnapshot();
    if (snap && this.repo.savePuzzleSnapshotSync(snap.meta, snap.state)) {
      if (this.host.getCurrentPuzzleId() === puzzleId && this.host.getJigsaw() === jigsaw) {
        this.host.setCurrentPuzzleMeta(snap.meta);
      }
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

  public refreshLocale(): void {
    if (this.isDirty && !this.isSaving && Settings.instance.autoSaveEnabled && this.autoSaveDueAt > 0) {
      this.updateDirtyCountdown();
      return;
    }
    this.setStatus(this.saveStatusState);
  }

  public setStatus(state: SaveStatusState, customText?: string): void {
    const timers = getTimerApi();
    timers.clearTimeout(this.saveFeedbackTimer);
    this.saveStatusState = state;
    const enabled = Settings.instance.autoSaveEnabled;
    const jigsaw = this.host.getJigsaw();
    this.refreshToggleUI();
    this.autosaveSegment.classList.remove('is-dirty', 'is-saving', 'is-saved');

    if (state === 'hidden' || !jigsaw) {
      this.autosaveStatusLabel.textContent = enabled ? t('autosave.auto') : t('common.off');
      this.btnAutosaveSave.disabled = true;
      this.btnAutosaveSave.title = enabled
        ? t('autosave.idleOnTitle')
        : t('autosave.idleOffTitle');
      return;
    }

    if (state === 'saving') {
      this.autosaveSegment.classList.add('is-saving');
      this.autosaveStatusLabel.textContent = customText ?? t('autosave.saving');
      this.btnAutosaveSave.disabled = true;
      this.btnAutosaveSave.title = t('autosave.savingTitle');
      return;
    }

    this.btnAutosaveSave.disabled = false;

    if (state === 'dirty') {
      this.autosaveSegment.classList.add('is-dirty');
      if (enabled) {
        this.autosaveStatusLabel.textContent = customText ?? t('autosave.auto');
        this.btnAutosaveSave.title = t('autosave.dirtyOnTitle');
      } else {
        this.autosaveStatusLabel.textContent = customText ?? t('autosave.save');
        this.btnAutosaveSave.title = t('autosave.dirtyOffTitle');
      }
      return;
    }

    // state === 'saved'
    if (customText) {
      this.autosaveSegment.classList.add('is-saved');
      this.autosaveStatusLabel.textContent = customText;
      this.btnAutosaveSave.title = t('autosave.savedFeedbackTitle');
      this.saveFeedbackTimer = timers.setTimeout(() => {
        if (!this.isDirty && !this.isSaving && this.host.getJigsaw() && this.saveStatusState === 'saved') {
          this.setStatus('saved');
        }
      }, 2000);
      return;
    }

    if (enabled) {
      this.autosaveSegment.classList.add('is-saved');
      this.autosaveStatusLabel.textContent = t('autosave.autoSaved');
      this.btnAutosaveSave.title = t('autosave.savedOnTitle');
    } else {
      this.autosaveStatusLabel.textContent = t('common.off');
      this.btnAutosaveSave.title = t('autosave.savedOffTitle');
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
    const timers = getTimerApi();
    timers.clearTimeout(this.autoSaveTimer);
    this.autoSaveTimer = undefined;
    timers.clearInterval(this.autoSaveCountdownInterval);
    this.autoSaveCountdownInterval = undefined;
    this.autoSaveDueAt = 0;
  }

  private schedule(delayMs = AutoSaveController.AUTO_SAVE_INTERVAL_MS): void {
    if (!Settings.instance.autoSaveEnabled) return;
    if (this.autoSaveTimer !== undefined) return;
    const timers = getTimerApi();
    this.autoSaveDueAt = Date.now() + delayMs;
    this.autoSaveTimer = timers.setTimeout(() => {
      this.clearTimers();
      if (this.host.isPointerActive()) {
        // Defer auto-save briefly while the user is actively dragging/panning
        this.schedule(500);
        return;
      }
      void this.flush();
    }, delayMs);

    this.updateDirtyCountdown();
    this.autoSaveCountdownInterval = timers.setInterval(() => {
      this.updateDirtyCountdown();
    }, 1000);
  }

  private updateDirtyCountdown(): void {
    if (!this.isDirty || this.isSaving || !Settings.instance.autoSaveEnabled) return;
    const remainingSec = Math.max(1, Math.ceil((this.autoSaveDueAt - Date.now()) / 1000));
    this.setStatus('dirty', t('autosave.countdown', { sec: remainingSec }));
  }

  private refreshToggleUI(): void {
    const enabled = Settings.instance.autoSaveEnabled;
    this.autosaveSegment.classList.toggle('is-disabled', !enabled);
    this.btnAutosaveToggle.setAttribute('aria-pressed', String(!enabled));
    this.btnAutosaveToggle.title = enabled
      ? t('autosave.disableTitle')
      : t('autosave.enableTitle');
  }

  private buildSnapshot(): { meta: StoredPuzzleMeta; state: StoredPuzzleState } | null {
    const jigsaw = this.host.getJigsaw();
    const puzzleId = this.host.getCurrentPuzzleId();
    if (!jigsaw || !puzzleId) return null;
    this.host.flushPlayTime?.();
    const meta = this.host.getCurrentPuzzleMeta();
    if (!meta) return null;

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
        boxNames: this.host.getBoxNames?.(),
      },
    };
  }
}
