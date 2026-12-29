import { Settings } from '../core/Settings';
import { computeAnchoredPopoverPosition } from './PopoverPosition';

export interface DebugPopoverCallbacks {
  onBeforeOpen: () => void;
  onDebugChanged: () => void;
}

export class DebugPopover {
  private readonly btn = document.getElementById('btn-debug') as HTMLButtonElement;
  private readonly popover = document.getElementById('debug-popover')!;
  private readonly closeBtn = document.getElementById('btn-debug-close')!;
  private readonly chkWireframe = document.getElementById('chk-debug-wireframe') as HTMLInputElement;
  private readonly chkDieCutWireframe = document.getElementById('chk-debug-diecut-wireframe') as HTMLInputElement;
  private readonly chkCutEdgeWireframe = document.getElementById('chk-debug-cutedge-wireframe') as HTMLInputElement;
  private readonly chkBoundingCircle = document.getElementById('chk-debug-bounding-circle') as HTMLInputElement;
  private readonly chkPolygonBounds = document.getElementById('chk-debug-polygon-bounds') as HTMLInputElement;
  private readonly chkClipBounds = document.getElementById('chk-debug-clip-bounds') as HTMLInputElement;
  private readonly chkGridBounds = document.getElementById('chk-debug-grid-bounds') as HTMLInputElement;
  private readonly chkBoxFreeRects = document.getElementById('chk-debug-box-freerects') as HTMLInputElement;
  private readonly chkHeldFreeRects = document.getElementById('chk-debug-held-freerects') as HTMLInputElement;
  private readonly btnNone = document.getElementById('btn-debug-none') as HTMLButtonElement;
  private readonly btnReset = document.getElementById('btn-debug-reset') as HTMLButtonElement;

  constructor(private readonly callbacks: DebugPopoverCallbacks) {
    this.initEvents();
    this.refresh();
  }

  public open(): void {
    this.callbacks.onBeforeOpen();
    this.refresh();
    const rect = this.btn.getBoundingClientRect();
    this.popover.classList.remove('hidden');
    const popoverWidth = this.popover.offsetWidth || 348;
    const pos = computeAnchoredPopoverPosition(rect, popoverWidth, window.innerWidth);
    this.popover.style.left = `${pos.left}px`;
    this.popover.style.right = 'auto';
    this.popover.style.top = `${pos.top}px`;
    this.btn.setAttribute('aria-expanded', 'true');
  }

  public close(): void {
    this.popover.classList.add('hidden');
    this.btn.setAttribute('aria-expanded', 'false');
  }

  public isOpen(): boolean {
    return !this.popover.classList.contains('hidden');
  }

  public refresh(): void {
    const s = Settings.instance;
    this.chkWireframe.checked = s.debugWireframe;
    this.chkDieCutWireframe.checked = s.debugDieCutWireframe;
    this.chkCutEdgeWireframe.checked = s.debugCutEdgeWireframe;
    this.chkBoundingCircle.checked = s.debugBoundingCircle;
    this.chkPolygonBounds.checked = s.debugPolygonBounds;
    this.chkClipBounds.checked = s.debugClipBounds;
    this.chkGridBounds.checked = s.debugGridBounds;
    this.chkBoxFreeRects.checked = s.debugBoxFreeRectangles;
    this.chkHeldFreeRects.checked = s.debugHeldFreeRectangles;

    this.btnNone.disabled = s.debugRenderKey === 0;
    this.btnReset.disabled =
      !s.debugWireframe &&
      !s.debugDieCutWireframe &&
      !s.debugCutEdgeWireframe &&
      s.debugBoundingCircle &&
      s.debugPolygonBounds &&
      s.debugClipBounds &&
      s.debugGridBounds &&
      s.debugBoxFreeRectangles &&
      s.debugHeldFreeRectangles;
  }

  private bindToggle(input: HTMLInputElement, setter: (v: boolean) => void): void {
    input.addEventListener('change', () => {
      setter(input.checked);
      this.refresh();
      this.callbacks.onDebugChanged();
    });
  }

  private initEvents(): void {
    this.btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.popover.classList.contains('hidden')) {
        this.open();
      } else {
        this.close();
      }
    });

    this.closeBtn.addEventListener('click', () => this.close());

    document.addEventListener('pointerdown', (e) => {
      if (this.popover.classList.contains('hidden')) return;
      const target = e.target as Node | null;
      if (target && (this.popover.contains(target) || this.btn.contains(target))) return;
      this.close();
    });

    this.bindToggle(this.chkWireframe, (v) => { Settings.instance.debugWireframe = v; });
    this.bindToggle(this.chkDieCutWireframe, (v) => { Settings.instance.debugDieCutWireframe = v; });
    this.bindToggle(this.chkCutEdgeWireframe, (v) => { Settings.instance.debugCutEdgeWireframe = v; });
    this.bindToggle(this.chkBoundingCircle, (v) => { Settings.instance.debugBoundingCircle = v; });
    this.bindToggle(this.chkPolygonBounds, (v) => { Settings.instance.debugPolygonBounds = v; });
    this.bindToggle(this.chkClipBounds, (v) => { Settings.instance.debugClipBounds = v; });
    this.bindToggle(this.chkGridBounds, (v) => { Settings.instance.debugGridBounds = v; });
    this.bindToggle(this.chkBoxFreeRects, (v) => { Settings.instance.debugBoxFreeRectangles = v; });
    this.bindToggle(this.chkHeldFreeRects, (v) => { Settings.instance.debugHeldFreeRectangles = v; });

    this.btnNone.addEventListener('click', () => {
      Settings.instance.disableAllDebugOptions();
      this.refresh();
      this.callbacks.onDebugChanged();
    });

    this.btnReset.addEventListener('click', () => {
      Settings.instance.resetDebugOptions(true);
      this.refresh();
      this.callbacks.onDebugChanged();
    });
  }
}
