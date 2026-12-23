import { PuzzleStats } from '../core/PuzzleStats';
import { Settings } from '../core/Settings';

export interface ReplayOptions {
  moveToGrid: boolean;
  rotate: boolean;
  asCopy: boolean;
}

export interface ReplayTarget {
  puzzleId: string;
  title: string;
  totalTiles: number;
  groupsLeft: number;
  progress: number;
  stats?: PuzzleStats;
}

export interface ReplayModalCallbacks {
  onConfirm: (puzzleId: string, options: ReplayOptions) => Promise<void>;
  onVisibilityChanged?: () => void;
}

export class ReplayModal {
  private readonly modal = document.getElementById('modal-replay')!;
  private readonly summaryEl = document.getElementById('replay-summary')!;
  private readonly noticeEl = document.getElementById('replay-notice')!;
  private readonly chkGrid = document.getElementById('replay-grid') as HTMLInputElement;
  private readonly chkRotate = document.getElementById('replay-rotate') as HTMLInputElement;
  private readonly chkCopy = document.getElementById('replay-copy') as HTMLInputElement;
  private readonly btnConfirm = document.getElementById('btn-replay-confirm') as HTMLButtonElement;

  private target: ReplayTarget | null = null;
  private busy = false;

  constructor(private readonly callbacks: ReplayModalCallbacks) {
    this.initEvents();
  }

  public isOpen(): boolean {
    return !this.modal.classList.contains('hidden');
  }

  public open(target: ReplayTarget): void {
    this.target = target;
    this.busy = false;
    this.btnConfirm.disabled = false;
    this.chkGrid.checked = Settings.instance.moveTilesToGrid;
    this.chkRotate.checked = Settings.instance.rotateTiles;
    this.chkCopy.checked = false;

    const isDone = target.groupsLeft <= 1;
    const pct = Math.round(target.progress * 100);
    this.summaryEl.textContent = `${target.title} · ${target.totalTiles} Teile · ${isDone ? 'Fertig ✓' : `${pct} % gelöst`}`;
    this.updateNotice();
    this.modal.classList.remove('hidden');
    this.callbacks.onVisibilityChanged?.();
  }

  public close(): void {
    if (!this.isOpen()) return;
    this.target = null;
    this.busy = false;
    this.btnConfirm.disabled = false;
    this.modal.classList.add('hidden');
    this.callbacks.onVisibilityChanged?.();
  }

  private updateNotice(): void {
    if (!this.target) return;
    const asCopy = this.chkCopy.checked;
    const isDone = this.target.groupsLeft <= 1;
    const pct = Math.round(this.target.progress * 100);

    this.noticeEl.classList.remove('is-warning', 'is-info');
    if (asCopy) {
      this.noticeEl.classList.add('is-info');
      this.noticeEl.textContent =
        'Es wird ein neuer Eintrag mit exakt denselben Stanzteilen in deiner Bibliothek angelegt. Der aktuelle Spielstand bleibt unverändert.';
    } else if (!isDone && pct > 0) {
      this.noticeEl.classList.add('is-warning');
      this.noticeEl.textContent =
        `Dein aktueller Fortschritt (${pct} %) wird zurückgesetzt und alle Teile werden neu gemischt. Aktiviere „Als neue Kopie speichern“, wenn du den Stand behalten möchtest.`;
    } else if (isDone) {
      this.noticeEl.classList.add('is-info');
      this.noticeEl.textContent =
        'Der abgeschlossene Durchlauf und deine Bestzeit bleiben in der Statistik gespeichert. Alle exakt gleichen Teile werden neu gemischt.';
    } else {
      this.noticeEl.classList.add('is-info');
      this.noticeEl.textContent =
        'Alle exakt gleichen Stanzteile werden getrennt, aus den Boxen genommen und neu gemischt.';
    }
  }

  private initEvents(): void {
    this.chkCopy.addEventListener('change', () => this.updateNotice());

    this.btnConfirm.addEventListener('click', async () => {
      if (!this.target || this.busy) return;
      this.busy = true;
      this.btnConfirm.disabled = true;
      const targetId = this.target.puzzleId;
      const options: ReplayOptions = {
        moveToGrid: this.chkGrid.checked,
        rotate: this.chkRotate.checked,
        asCopy: this.chkCopy.checked,
      };
      this.close();
      await this.callbacks.onConfirm(targetId, options);
    });

    this.modal.querySelectorAll('[data-close="modal-replay"]').forEach((el) => {
      el.addEventListener('click', () => this.close());
    });

    this.modal.addEventListener('click', (e) => {
      if (e.target === this.modal) this.close();
    });
  }
}
