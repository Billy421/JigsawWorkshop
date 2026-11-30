import {
  TilePathMethod,
  TilePathMethodClassic,
  TilePathMethodExperimental,
  TilePathMethodOnePoint,
} from '../core/TilePathMethod';

export interface PathEditorCallbacks {
  onClosed: () => void;
  onDownload: (blob: Blob, fileName: string) => void;
}

export class PathEditorModal {
  private readonly modal = document.getElementById('modal-path')!;
  private readonly methodSelect = document.getElementById('path-method') as HTMLSelectElement;
  private readonly controlsContainer = document.getElementById('path-controls')!;
  private readonly previewCanvas = document.getElementById('path-preview-canvas') as HTMLCanvasElement;
  private readonly fileJpt = document.getElementById('file-jpt') as HTMLInputElement;

  constructor(private readonly callbacks: PathEditorCallbacks) {
    this.initEvents();
  }

  public open(): void {
    this.methodSelect.value = TilePathMethod.current.name;
    this.renderControls();
    this.drawPreview();
    this.modal.classList.remove('hidden');
  }

  public close(): void {
    if (this.modal.classList.contains('hidden')) return;
    this.modal.classList.add('hidden');
    this.callbacks.onClosed();
  }

  public isOpen(): boolean {
    return !this.modal.classList.contains('hidden');
  }

  private initEvents(): void {
    this.modal.querySelectorAll('[data-close]').forEach((el) => {
      el.addEventListener('click', () => this.close());
    });

    this.methodSelect.addEventListener('change', () => {
      const found = TilePathMethod.methods.find((m) => m.name === this.methodSelect.value);
      if (found) {
        TilePathMethod.current = found;
        this.renderControls();
        this.drawPreview();
      }
    });

    document.getElementById('btn-path-random')!.addEventListener('click', () => {
      TilePathMethod.newRandom();
      this.drawPreview();
    });

    document.getElementById('btn-path-default')!.addEventListener('click', () => {
      TilePathMethod.current.setDefault();
      this.renderControls();
      this.drawPreview();
    });

    document.getElementById('btn-path-import')!.addEventListener('click', () => {
      this.fileJpt.value = '';
      this.fileJpt.click();
    });

    this.fileJpt.addEventListener('change', async () => {
      const file = this.fileJpt.files?.[0];
      if (!file) return;
      const xml = await file.text();
      const method = TilePathMethod.deserializeXml(xml);
      if (method) {
        TilePathMethod.current = method;
        this.methodSelect.value = method.name;
        this.renderControls();
        this.drawPreview();
      }
    });

    document.getElementById('btn-path-export')!.addEventListener('click', () => {
      const xml = TilePathMethod.current.serializeXml();
      const blob = new Blob([xml], { type: 'application/xml' });
      this.callbacks.onDownload(blob, `${TilePathMethod.current.name}.jpt`);
    });
  }

  private renderControls(): void {
    const container = this.controlsContainer;
    container.innerHTML = '';
    const m = TilePathMethod.current;

    const addRow = (label: string, inp: HTMLInputElement) => {
      const row = document.createElement('div');
      row.className = 'param-row';
      const span = document.createElement('span');
      span.textContent = label;
      row.append(span, inp);
      container.appendChild(row);
    };

    const addPct = (label: string, get: () => number, set: (v: number) => void) => {
      const inp = document.createElement('input');
      inp.type = 'number';
      inp.min = '0';
      inp.max = '100';
      inp.step = '5';
      inp.value = String(Math.round(get() * 100));
      inp.addEventListener('input', () => {
        set(Math.max(0, Math.min(100, Number(inp.value) || 0)) / 100);
        this.drawPreview();
      });
      addRow(label, inp);
    };

    const addInt = (label: string, get: () => number, set: (v: number) => void) => {
      const inp = document.createElement('input');
      inp.type = 'number';
      inp.min = '0';
      inp.max = '10';
      inp.step = '1';
      inp.value = String(get());
      inp.addEventListener('input', () => {
        set(Math.max(0, Math.min(10, parseInt(inp.value, 10) || 0)));
        this.drawPreview();
      });
      addRow(label, inp);
    };

    if (m instanceof TilePathMethodClassic) {
      addPct('Excess', () => m._excess, (v) => (m._excess = v));
      addPct('Variance', () => m._variance, (v) => (m._variance = v));
      addPct('Middle', () => m._middle, (v) => (m._middle = v));
      addPct('Height Min', () => m._heightMin, (v) => (m._heightMin = v));
      addPct('Height Max', () => m._heightMax, (v) => (m._heightMax = v));
      addPct('Base Min', () => m._baseMin, (v) => (m._baseMin = v));
      addPct('Base Max', () => m._baseMax, (v) => (m._baseMax = v));
      addPct('Waist Min', () => m._waistMin, (v) => (m._waistMin = v));
      addPct('Waist Max', () => m._waistMax, (v) => (m._waistMax = v));
      addPct('Breadth Min', () => m._breadthMin, (v) => (m._breadthMin = v));
      addPct('Breadth Max', () => m._breadthMax, (v) => (m._breadthMax = v));
      addPct('Wing Min', () => m._wingMin, (v) => (m._wingMin = v));
      addPct('Wing Max', () => m._wingMax, (v) => (m._wingMax = v));
      addPct('Flap Min', () => m._flapMin, (v) => (m._flapMin = v));
      addPct('Flap Max', () => m._flapMax, (v) => (m._flapMax = v));
      addInt('Interpolations', () => m._interpolations, (v) => (m._interpolations = v));
    } else if (m instanceof TilePathMethodOnePoint) {
      addPct('Excess', () => m._excess, (v) => (m._excess = v));
      addPct('Variance', () => m._variance, (v) => (m._variance = v));
      addPct('Middle', () => m._middle, (v) => (m._middle = v));
      addPct('Height Min', () => m._heightMin, (v) => (m._heightMin = v));
      addPct('Height Max', () => m._heightMax, (v) => (m._heightMax = v));
      addInt('Interpolations', () => m._interpolations, (v) => (m._interpolations = v));
    } else if (m instanceof TilePathMethodExperimental) {
      addPct('Excess', () => m._excess, (v) => (m._excess = v));
      addPct('Variance', () => m._variance, (v) => (m._variance = v));
      addPct('Middle Min', () => m._middleMin, (v) => (m._middleMin = v));
      addPct('Middle Max', () => m._middleMax, (v) => (m._middleMax = v));
      addPct('Height Min', () => m._heightMin, (v) => (m._heightMin = v));
      addPct('Height Max', () => m._heightMax, (v) => (m._heightMax = v));
      addPct('Base Min', () => m._baseMin, (v) => (m._baseMin = v));
      addPct('Base Max', () => m._baseMax, (v) => (m._baseMax = v));
      addInt('Interpolations', () => m._interpolations, (v) => (m._interpolations = v));
    }
  }

  private drawPreview(): void {
    const canvas = this.previewCanvas;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    TilePathMethod.resetRandom();
    const poly = TilePathMethod.current.getPolygon(canvas.width - 20, canvas.height - 20);
    if (poly.length < 3) return;

    ctx.save();
    ctx.translate(10, 10);
    ctx.beginPath();
    ctx.moveTo(poly[0].x, poly[0].y);
    for (let i = 1; i < poly.length; i++) ctx.lineTo(poly[i].x, poly[i].y);
    ctx.closePath();
    ctx.fillStyle = 'rgba(76, 139, 245, 0.35)';
    ctx.fill();
    ctx.strokeStyle = '#e6e9ef';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
  }
}
