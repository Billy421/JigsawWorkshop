import './style.css';
import { Bounds } from './core/Bounds';
import { Jigsaw, resizeImageIfTooBig } from './core/Jigsaw';
import {
  ExtendedDirectoryHandle,
  ensureDirectoryPermission,
  findMatchingImageInDirectory,
  isDirectoryPickerSupported,
  listJgwPuzzles,
  loadSavedDirectoryHandle,
  pickPuzzleDirectory,
  writeFileToDirectory,
} from './core/PuzzleFolder';
import { Settings } from './core/Settings';
import { Sound } from './core/Sound';
import {
  TilePathMethod,
  TilePathMethodClassic,
  TilePathMethodExperimental,
  TilePathMethodOnePoint,
} from './core/TilePathMethod';
import {
  Color,
  Matrix2D,
  Point,
  colorToHex,
  hexToColor,
  mat4Multiply,
  mat4OrthoOffCenter,
  mat4Translation,
  rgba,
} from './core/types';
import { PrimitiveRenderer } from './gl/PrimitiveRenderer';
import { RenderContext } from './gl/RenderContext';

class JigsawApp {
  private canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext;
  private maxTextureSize = 2048;

  private jigsaw: Jigsaw | null = null;
  private viewMatrix = new Matrix2D();

  // Interaction state
  private leftDown = false;
  private rightDown = false;
  private middleDown = false;
  private lastPosDevice: Point = { x: 0, y: 0 };
  private mousePosWorld: Point = { x: 0, y: 0 };
  private selectStart: Point = { x: 0, y: 0 };
  private selectEnd: Point = { x: 0, y: 0 };
  private tdx = 0;
  private tdy = 0;
  private autoScrollRafId: number | null = null;
  private autoScrollLastTime = 0;
  private canvasCssWidth = 0;
  private canvasCssHeight = 0;

  // Offscreen FBO cache for static scene while dragging a piece
  private cacheMsaaFbo: WebGLFramebuffer | null = null;
  private cacheMsaaColorRb: WebGLRenderbuffer | null = null;
  private cacheMsaaDepthRb: WebGLRenderbuffer | null = null;
  private cacheResolveFbo: WebGLFramebuffer | null = null;
  private cacheResolveColorTex: WebGLTexture | null = null;
  private cacheResolveDepthRb: WebGLRenderbuffer | null = null;
  private cacheWidth = 0;
  private cacheHeight = 0;
  private cacheValid = false;
  private readonly cacheKey = new Float64Array(13);
  private readonly cacheKeyCurrent = new Float64Array(13);

  // Frame scheduling (coalesces multiple input events into one draw per display frame)
  private drawRafId: number | null = null;

  // Optional performance overlay (enabled with ?perf)
  private perfOverlay: HTMLDivElement | null = null;
  private perfFrames = 0;
  private perfCpuMs = 0;
  private perfDrawCalls = 0;
  private perfLastReport = 0;

  // Pending new image
  private pendingImage: HTMLImageElement | null = null;
  private pendingImageName = 'sample.jpg';
  private pendingAspect = 1;
  private pendingWidthGreaterHeight = true;
  private puzzleDirHandle: ExtendedDirectoryHandle | null = null;

  // Display flags
  private showImage = false;
  private showCutLines = Settings.instance.showCutLines;
  private showBoxBackground = true;
  private showConnections = false;

  // UI elements
  private emptyState = document.getElementById('empty-state')!;
  private statusText = document.getElementById('status-text')!;
  private boxButtonsContainer = document.getElementById('box-buttons')!;
  private lastBoxButtonsKey = '';

  constructor() {
    this.canvas = document.getElementById('gl-canvas') as HTMLCanvasElement;
    const gl = this.canvas.getContext('webgl2', {
      antialias: true,
      alpha: false,
      depth: true,
      powerPreference: 'high-performance',
    });
    if (!gl) {
      alert('WebGL 2 wird von diesem Browser nicht unterstützt.');
      throw new Error('WebGL 2 not supported');
    }
    this.gl = gl;
    this.maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) || 2048;

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.disable(gl.DEPTH_TEST);
    PrimitiveRenderer.ensureInitialized(gl);
    if (new URLSearchParams(window.location.search).has('perf')) this.initPerfOverlay();

    this.initUI();
    this.initEvents();
    this.resizeCanvas();

    Sound.preload();
    TilePathMethod.loadBuiltInStyles().then(() => {
      this.populateStyleSelect();
    });

    this.draw();
  }

  private initPerfOverlay(): void {
    const el = document.createElement('div');
    el.style.cssText =
      'position:fixed;right:8px;bottom:8px;z-index:1000;padding:4px 8px;font:12px monospace;' +
      'color:#fff;background:rgba(0,0,0,0.65);pointer-events:none;white-space:pre';
    document.body.appendChild(el);
    this.perfOverlay = el;

    const gl = this.gl;
    const origDrawArrays = gl.drawArrays.bind(gl);
    gl.drawArrays = (mode: number, first: number, count: number) => {
      this.perfDrawCalls++;
      origDrawArrays(mode, first, count);
    };
  }

  private updatePerfOverlay(cpuMs: number): void {
    if (!this.perfOverlay) return;
    this.perfFrames++;
    this.perfCpuMs += cpuMs;
    const now = performance.now();
    if (this.perfLastReport === 0) this.perfLastReport = now;
    const elapsed = now - this.perfLastReport;
    if (elapsed < 500) return;
    const frames = this.perfFrames;
    this.perfOverlay.textContent =
      `${(frames * 1000 / elapsed).toFixed(0)} fps drawn\n` +
      `${(this.perfCpuMs / frames).toFixed(2)} ms CPU/frame\n` +
      `${Math.round(this.perfDrawCalls / frames)} draw calls/frame`;
    this.perfFrames = 0;
    this.perfCpuMs = 0;
    this.perfDrawCalls = 0;
    this.perfLastReport = now;
  }

  private initUI(): void {
    const chkImage = document.getElementById('chk-image') as HTMLInputElement;
    const chkCutLines = document.getElementById('chk-cutlines') as HTMLInputElement;
    const chkBoxBg = document.getElementById('chk-boxbg') as HTMLInputElement;
    const chkConnections = document.getElementById('chk-connections') as HTMLInputElement;

    chkCutLines.checked = this.showCutLines;

    chkImage.addEventListener('change', () => { this.showImage = chkImage.checked; this.draw(); });
    chkCutLines.addEventListener('change', () => {
      this.showCutLines = chkCutLines.checked;
      Settings.instance.showCutLines = this.showCutLines;
      this.draw();
    });
    chkBoxBg.addEventListener('change', () => { this.showBoxBackground = chkBoxBg.checked; this.draw(); });
    chkConnections.addEventListener('change', () => { this.showConnections = chkConnections.checked; this.draw(); });

    const fileImage = document.getElementById('file-image') as HTMLInputElement;
    const fileJgw = document.getElementById('file-jgw') as HTMLInputElement;
    const fileJpt = document.getElementById('file-jpt') as HTMLInputElement;

    const openImagePicker = () => { fileImage.value = ''; fileImage.click(); };
    document.getElementById('btn-new')!.addEventListener('click', openImagePicker);
    document.getElementById('btn-empty-new')!.addEventListener('click', openImagePicker);

    const loadSample = () => this.loadImageUrl('./sample.jpg', 'Tuscany.jpg');
    document.getElementById('btn-sample')!.addEventListener('click', loadSample);
    document.getElementById('btn-empty-sample')!.addEventListener('click', loadSample);

    fileImage.addEventListener('change', () => {
      const file = fileImage.files?.[0];
      if (!file) return;
      const url = URL.createObjectURL(file);
      this.loadImageUrl(url, file.name, () => URL.revokeObjectURL(url));
    });

    const btnFolder = document.getElementById('btn-folder') as HTMLButtonElement;
    const btnEmptyFolder = document.getElementById('btn-empty-folder') as HTMLButtonElement;
    if (isDirectoryPickerSupported()) {
      const openFolder = () => { void this.openPuzzleFolderModal(false); };
      btnFolder.addEventListener('click', openFolder);
      btnEmptyFolder.addEventListener('click', openFolder);
      document.getElementById('btn-folder-change')!.addEventListener('click', () => {
        void this.openPuzzleFolderModal(true);
      });
    } else {
      btnFolder.classList.add('hidden');
      btnEmptyFolder.classList.add('hidden');
    }

    document.getElementById('btn-open')!.addEventListener('click', () => { fileJgw.value = ''; fileJgw.click(); });
    fileJgw.addEventListener('change', () => {
      const file = fileJgw.files?.[0];
      if (file) this.openJgwFile(file);
    });

    document.getElementById('btn-save')!.addEventListener('click', () => this.saveJgwFile());

    document.getElementById('btn-view-all')!.addEventListener('click', () => { this.viewAll(); this.draw(); });
    document.getElementById('btn-view-loose')!.addEventListener('click', () => { this.viewTileGroups(); this.draw(); });
    document.getElementById('btn-view-1to1')!.addEventListener('click', () => { this.view1To1(); this.draw(); });

    document.getElementById('btn-hint')!.addEventListener('click', () => {
      this.jigsaw?.hint();
      this.draw();
    });
    document.getElementById('btn-edges')!.addEventListener('click', () => {
      this.jigsaw?.moveEdgeTilesToBox(9);
      this.draw();
    });
    document.getElementById('btn-unrotate')!.addEventListener('click', () => {
      this.jigsaw?.unrotateTiles();
      this.draw();
    });

    // Modals close buttons
    document.querySelectorAll('[data-close]').forEach((el) => {
      el.addEventListener('click', () => {
        const id = (el as HTMLElement).dataset.close!;
        document.getElementById(id)?.classList.add('hidden');
      });
    });

    // New puzzle modal controls (single slider keeping ~1:1 piece aspect ratio)
    const piecesInput = document.getElementById('new-pieces') as HTMLInputElement;
    const gridInput = document.getElementById('new-grid') as HTMLInputElement;
    const rotInput = document.getElementById('new-rotate') as HTMLInputElement;
    gridInput.checked = Settings.instance.moveTilesToGrid;
    rotInput.checked = Settings.instance.rotateTiles;

    piecesInput.addEventListener('input', () => this.updateNewPuzzleUI());

    document.getElementById('btn-create-puzzle')!.addEventListener('click', () => {
      if (!this.pendingImage) return;
      const { nx, ny } = this.getNewPuzzleGrid();
      const moveToGrid = gridInput.checked;
      const rotate = rotInput.checked;
      Settings.instance.moveTilesToGrid = moveToGrid;
      Settings.instance.rotateTiles = rotate;

      const styleIdx = (document.getElementById('new-style') as HTMLSelectElement).selectedIndex;
      const style = TilePathMethod.styles[styleIdx];
      if (style) TilePathMethod.current = style.method;

      const canvasImg = resizeImageIfTooBig(this.pendingImage, this.maxTextureSize);
      this.setJigsaw(Jigsaw.createNew(this.pendingImageName, canvasImg, nx, ny, moveToGrid, rotate, true));
      document.getElementById('modal-new')!.classList.add('hidden');
    });

    // Path editor
    document.getElementById('btn-path-editor')!.addEventListener('click', () => this.openPathEditor());
    document.getElementById('path-method')!.addEventListener('change', (e) => {
      const val = (e.target as HTMLSelectElement).value;
      const found = TilePathMethod.methods.find((m) => m.name === val);
      if (found) {
        TilePathMethod.current = found;
        this.renderPathControls();
        this.drawPathPreview();
      }
    });
    document.getElementById('btn-path-random')!.addEventListener('click', () => {
      TilePathMethod.newRandom();
      this.drawPathPreview();
    });
    document.getElementById('btn-path-default')!.addEventListener('click', () => {
      TilePathMethod.current.setDefault();
      this.renderPathControls();
      this.drawPathPreview();
    });
    document.getElementById('btn-path-import')!.addEventListener('click', () => { fileJpt.value = ''; fileJpt.click(); });
    fileJpt.addEventListener('change', async () => {
      const file = fileJpt.files?.[0];
      if (!file) return;
      const xml = await file.text();
      const method = TilePathMethod.deserializeXml(xml);
      if (method) {
        TilePathMethod.current = method;
        (document.getElementById('path-method') as HTMLSelectElement).value = method.name;
        this.renderPathControls();
        this.drawPathPreview();
      }
    });
    document.getElementById('btn-path-export')!.addEventListener('click', () => {
      const xml = TilePathMethod.current.serializeXml();
      const blob = new Blob([xml], { type: 'application/xml' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${TilePathMethod.current.name}.jpt`;
      a.click();
      URL.revokeObjectURL(a.href);
    });

    // Colors modal
    document.getElementById('btn-colors')!.addEventListener('click', () => this.openColorsModal());
  }

  private populateStyleSelect(): void {
    const sel = document.getElementById('new-style') as HTMLSelectElement;
    sel.innerHTML = '';
    for (const st of TilePathMethod.styles) {
      const opt = document.createElement('option');
      opt.textContent = st.name;
      sel.appendChild(opt);
    }
  }

  private getNewPuzzleGrid(): { nx: number; ny: number } {
    const piecesInput = document.getElementById('new-pieces') as HTMLInputElement;
    const val = parseInt(piecesInput.value, 10) || 2;
    if (this.pendingWidthGreaterHeight) {
      return { nx: Math.floor(val * this.pendingAspect + 0.5), ny: val };
    }
    return { nx: val, ny: Math.floor(val * this.pendingAspect + 0.5) };
  }

  private updateNewPuzzleUI(): void {
    if (!this.pendingImage) return;
    const { nx, ny } = this.getNewPuzzleGrid();
    const total = nx * ny;
    const iw = this.pendingImage.naturalWidth || this.pendingImage.width;
    const ih = this.pendingImage.naturalHeight || this.pendingImage.height;
    const rx = Math.floor(iw / nx);
    const ry = Math.floor(ih / ny);
    const r = Math.min(rx, ry);

    document.getElementById('new-count-label')!.textContent = `${nx} × ${ny} = ${total}`;

    const infoEl = document.getElementById('new-res-info')!;
    infoEl.classList.remove('res-good', 'res-medium', 'res-low');
    if (r < Settings.instance.mediumPieceResolution) {
      infoEl.classList.add('res-low');
      infoEl.innerHTML = `<b>${rx} × ${ry} px/Teil</b><br/>⚠ Bildauflösung für diese Teileanzahl unzureichend`;
    } else if (r < Settings.instance.goodPieceResolution) {
      infoEl.classList.add('res-medium');
      infoEl.innerHTML = `<b>${rx} × ${ry} px/Teil</b><br/>Mittlere Auflösung`;
    } else {
      infoEl.classList.add('res-good');
      infoEl.innerHTML = `<b>${rx} × ${ry} px/Teil</b><br/>Gute Auflösung`;
    }

    this.drawNewPuzzlePreview(nx, ny);
  }

  private loadImageUrl(url: string, name: string, onDone?: () => void): void {
    const img = new Image();
    img.onload = () => {
      this.pendingImage = img;
      this.pendingImageName = name;
      onDone?.();

      const iw = img.naturalWidth || img.width;
      const ih = img.naturalHeight || img.height;
      let aspect = iw / (ih || 1);
      this.pendingWidthGreaterHeight = aspect >= 1;
      if (!this.pendingWidthGreaterHeight) aspect = 1 / aspect;
      this.pendingAspect = aspect;

      const s = Settings.instance;
      const maxByMaxPieces = Math.floor(Math.sqrt(s.maxPieces / aspect));
      const maxByWidth = iw / s.minimumPieceResolution;
      const maxByHeight = ih / s.minimumPieceResolution;
      const max = Math.max(
        2,
        this.pendingWidthGreaterHeight
          ? Math.min(maxByMaxPieces, Math.floor(maxByHeight), Math.floor(maxByWidth / aspect))
          : Math.min(maxByMaxPieces, Math.floor(maxByWidth), Math.floor(maxByHeight / aspect))
      );

      const n = Math.floor((this.pendingWidthGreaterHeight ? ih : iw) / s.defaultPieceResolution + 0.5);
      const initialVal = Math.max(2, Math.min(max, n));

      const piecesInput = document.getElementById('new-pieces') as HTMLInputElement;
      piecesInput.min = '2';
      piecesInput.max = String(max);
      piecesInput.value = String(initialVal);

      this.updateNewPuzzleUI();
      document.getElementById('modal-new')!.classList.remove('hidden');
    };
    img.onerror = () => {
      alert('Bild konnte nicht geladen werden.');
      onDone?.();
    };
    img.src = url;
  }

  private drawNewPuzzlePreview(nx: number, ny: number): void {
    const canvas = document.getElementById('new-preview-canvas') as HTMLCanvasElement;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!this.pendingImage) return;

    const iw = this.pendingImage.naturalWidth;
    const ih = this.pendingImage.naturalHeight;
    const scale = Math.min(canvas.width / iw, canvas.height / ih);
    const dw = iw * scale;
    const dh = ih * scale;
    const ox = (canvas.width - dw) / 2;
    const oy = (canvas.height - dh) / 2;

    ctx.drawImage(this.pendingImage, ox, oy, dw, dh);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
    ctx.lineWidth = 1;
    for (let x = 1; x < nx; x++) {
      const px = ox + (dw * x) / nx;
      ctx.beginPath(); ctx.moveTo(px, oy); ctx.lineTo(px, oy + dh); ctx.stroke();
    }
    for (let y = 1; y < ny; y++) {
      const py = oy + (dh * y) / ny;
      ctx.beginPath(); ctx.moveTo(ox, py); ctx.lineTo(ox + dw, py); ctx.stroke();
    }
  }

  private async openPuzzleFolderModal(forcePick: boolean): Promise<void> {
    let handle = forcePick ? null : this.puzzleDirHandle;
    if (!handle && !forcePick) {
      handle = await loadSavedDirectoryHandle();
    }
    if (handle) {
      const ok = await ensureDirectoryPermission(handle, 'read', true);
      if (!ok) handle = null;
    }
    if (!handle) {
      handle = await pickPuzzleDirectory();
      if (!handle) return;
    }

    this.puzzleDirHandle = handle;
    const entries = await listJgwPuzzles(handle);

    document.getElementById('folder-name')!.textContent = handle.name;
    const listEl = document.getElementById('folder-list')!;
    listEl.innerHTML = '';

    if (entries.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'folder-empty';
      empty.textContent = 'Keine .jgw-Dateien in diesem Ordner gefunden.';
      listEl.appendChild(empty);
    } else {
      for (const entry of entries) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'folder-item';

        const nameSpan = document.createElement('span');
        nameSpan.className = 'folder-item-name';
        nameSpan.textContent = entry.baseName;

        const metaSpan = document.createElement('span');
        metaSpan.className = entry.imageName ? 'folder-item-meta' : 'folder-item-meta missing';
        metaSpan.textContent = entry.imageName ? `✓ ${entry.imageName.split('.').pop()}` : '⚠ Bild fehlt';

        btn.append(nameSpan, metaSpan);
        btn.addEventListener('click', async () => {
          document.getElementById('modal-folder')!.classList.add('hidden');
          const jgwFile = await entry.jgwHandle.getFile();
          if (entry.imageHandle) {
            const imgFile = await entry.imageHandle.getFile();
            await this.loadJgwWithImage(jgwFile, imgFile);
          } else {
            await this.openJgwFile(jgwFile);
          }
        });
        listEl.appendChild(btn);
      }
    }

    document.getElementById('modal-folder')!.classList.remove('hidden');
  }

  private async loadJgwWithImage(jgwFile: File, imgFile: File): Promise<void> {
    const buffer = await jgwFile.arrayBuffer();
    const url = URL.createObjectURL(imgFile);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      try {
        const canvasImg = resizeImageIfTooBig(img, this.maxTextureSize);
        const { jigsaw } = Jigsaw.deserialize(jgwFile.name, buffer, canvasImg);
        this.setJigsaw(jigsaw);
      } catch (err) {
        alert('Fehler beim Laden der .jgw-Datei: ' + (err as Error).message);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      alert('Zugehöriges Bild konnte nicht geladen werden.');
    };
    img.src = url;
  }

  private async openJgwFile(file: File): Promise<void> {
    // If a puzzle folder is connected (or saved with permission), try finding the matching image automatically
    let dir = this.puzzleDirHandle;
    if (!dir && isDirectoryPickerSupported()) {
      const saved = await loadSavedDirectoryHandle();
      if (saved && (await ensureDirectoryPermission(saved, 'read', false))) {
        dir = saved;
        this.puzzleDirHandle = saved;
      }
    }
    if (dir) {
      const matchedImg = await findMatchingImageInDirectory(dir, file.name);
      if (matchedImg) {
        await this.loadJgwWithImage(file, matchedImg);
        return;
      }
    }

    // Fallback: ask user for the corresponding image file
    const imgInput = document.createElement('input');
    imgInput.type = 'file';
    imgInput.accept = 'image/*';
    imgInput.onchange = () => {
      const imgFile = imgInput.files?.[0];
      if (!imgFile) return;
      void this.loadJgwWithImage(file, imgFile);
    };
    alert('Bitte wähle jetzt das zugehörige Puzzle-Bild aus.');
    imgInput.click();
  }

  private async saveJgwFile(): Promise<void> {
    if (!this.jigsaw) return;
    const bytes = this.jigsaw.serialize();
    if (this.puzzleDirHandle) {
      const saved = await writeFileToDirectory(this.puzzleDirHandle, this.jigsaw.filename, bytes);
      if (saved) {
        this.updateStatus();
        this.showSaveFeedback();
        return;
      }
    }
    const blob = new Blob([bytes.buffer as ArrayBuffer], { type: 'application/octet-stream' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = this.jigsaw.filename;
    a.click();
    URL.revokeObjectURL(a.href);
    this.showSaveFeedback();
  }

  private saveFeedbackTimer: number | undefined;

  private showSaveFeedback(): void {
    const btn = document.getElementById('btn-save') as HTMLButtonElement;
    btn.textContent = 'Gespeichert ✓';
    btn.classList.add('btn-success');
    window.clearTimeout(this.saveFeedbackTimer);
    this.saveFeedbackTimer = window.setTimeout(() => {
      btn.textContent = 'Speichern';
      btn.classList.remove('btn-success');
    }, 2000);
  }

  private setJigsaw(jigsaw: Jigsaw): void {
    if (this.jigsaw) this.jigsaw.dispose();
    this.jigsaw = jigsaw;
    this.jigsaw.onTileGroupsLeftChanged = () => this.updateStatus();
    this.emptyState.classList.add('hidden');
    this.updateToolbarEnabled(true);
    this.updateStatus();
    this.viewAll();
    this.draw();
  }

  private updateToolbarEnabled(enabled: boolean): void {
    for (const id of ['btn-save', 'btn-view-all', 'btn-view-loose', 'btn-view-1to1', 'btn-hint', 'btn-edges', 'btn-unrotate']) {
      (document.getElementById(id) as HTMLButtonElement).disabled = !enabled;
    }
  }

  private updateStatus(): void {
    if (!this.jigsaw) {
      this.statusText.textContent = 'Kein Puzzle geladen';
      return;
    }
    const name = this.jigsaw.filename.replace(/\.jgw$/i, '');
    const total = this.jigsaw.nx * this.jigsaw.ny;
    const left = this.jigsaw.getTileGroupsLeft();
    this.statusText.textContent = `${name} • ${this.jigsaw.nx}×${this.jigsaw.ny}=${total} (${left} Gruppen)`;
  }

  private adjustBoxButtons(): void {
    if (!this.jigsaw) {
      if (this.lastBoxButtonsKey !== '') {
        this.boxButtonsContainer.innerHTML = '';
        this.lastBoxButtonsKey = '';
      }
      return;
    }
    const counts = this.jigsaw.getBoxCounts();
    let key = '';
    for (let i = 0; i < 9; i++) {
      if (counts[i] <= 0) continue;
      const c = this.jigsaw.getBoxColor(i + 1);
      key += `${i + 1}:${counts[i]}:${c.r},${c.g},${c.b};`;
    }
    if (key === this.lastBoxButtonsKey) return;
    this.lastBoxButtonsKey = key;

    this.boxButtonsContainer.innerHTML = '';
    for (let i = 0; i < 9; i++) {
      if (counts[i] <= 0) continue;
      const boxId = i + 1;
      const c = this.jigsaw.getBoxColor(boxId);
      const btn = document.createElement('button');
      btn.className = 'box-btn';
      btn.textContent = String(boxId);
      btn.title = `Box ${boxId} (${counts[i]} Gruppen)`;
      btn.style.borderColor = `rgb(${c.r}, ${c.g}, ${c.b})`;
      btn.style.color = `rgb(${c.r}, ${c.g}, ${c.b})`;
      btn.style.background = `rgba(${c.r}, ${c.g}, ${c.b}, 0.2)`;
      btn.addEventListener('click', () => {
        this.viewBox(boxId);
        this.draw();
      });
      this.boxButtonsContainer.appendChild(btn);
    }
  }

  private initEvents(): void {
    // Observe the canvas itself: layout changes without a window resize
    // (e.g. toolbar height change when box buttons appear) alter its size.
    const onResize = () => {
      this.resizeCanvas();
      this.drawNow();
    };
    window.addEventListener('resize', onResize);
    new ResizeObserver(() => {
      const rect = this.canvas.getBoundingClientRect();
      if (rect.width !== this.canvasCssWidth || rect.height !== this.canvasCssHeight) onResize();
    }).observe(this.canvas);

    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    this.canvas.addEventListener('mousedown', (e) => this.onMouseDown(e));
    window.addEventListener('mousemove', (e) => this.onMouseMove(e));
    window.addEventListener('mouseup', (e) => this.onMouseUp(e));
    this.canvas.addEventListener('wheel', (e) => this.onWheel(e), { passive: false });
    window.addEventListener('keydown', (e) => this.onKeyDown(e));
  }

  private resizeCanvas(): void {
    const rect = this.canvas.getBoundingClientRect();
    this.canvasCssWidth = rect.width;
    this.canvasCssHeight = rect.height;
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.max(1, Math.floor(rect.width * dpr));
    this.canvas.height = Math.max(1, Math.floor(rect.height * dpr));
    this.invalidateSceneCache();
  }

  private getDevicePos(e: MouseEvent): Point {
    const rect = this.canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  private deviceToWorld(p: Point): Point {
    const inv = this.viewMatrix.clone();
    inv.invert();
    return inv.transformPoint(p);
  }

  private onMouseDown(e: MouseEvent): void {
    if (!this.jigsaw) return;
    this.invalidateSceneCache();
    const posDev = this.getDevicePos(e);
    const posWorld = this.deviceToWorld(posDev);

    if (e.button === 0) {
      this.leftDown = true;
      this.jigsaw.unselectBox();
      if (e.shiftKey) {
        this.jigsaw.toggleSelectionIfHit(posWorld);
      } else {
        this.jigsaw.select(posWorld);
        if (!this.jigsaw.selected) {
          this.jigsaw.unselectAll();
          this.jigsaw.selectBox(posWorld);
        }
      }
      this.selectStart = { ...posDev };
      this.selectEnd = { ...posDev };
    } else if (e.button === 2) {
      this.rightDown = true;
    } else if (e.button === 1) {
      e.preventDefault();
      this.middleDown = true;
      this.jigsaw.unselectBox();
      this.jigsaw.toggleSelectionIfHit(posWorld);
      this.selectStart = { ...posDev };
      this.selectEnd = { ...posDev };
    }

    this.lastPosDevice = posDev;
    this.draw();
  }

  private onMouseMove(e: MouseEvent): void {
    if (!this.jigsaw) return;
    const posDev = this.getDevicePos(e);
    const inv = this.viewMatrix.clone();
    inv.invert();
    this.mousePosWorld = inv.transformPoint(posDev);
    const lastWorld = inv.transformPoint(this.lastPosDevice);

    const selected = this.jigsaw.selected;

    if (this.rightDown) {
      this.moveAll(posDev.x - this.lastPosDevice.x, posDev.y - this.lastPosDevice.y, e.ctrlKey);
      if (selected) {
        const dx = this.mousePosWorld.x - lastWorld.x;
        const dy = this.mousePosWorld.y - lastWorld.y;
        if (selected.isSelected) this.jigsaw.moveSelectedTileGroups(dx, dy);
        else this.jigsaw.moveSelectedTileGroup(dx, dy);
      }
      this.lastPosDevice = posDev;
      this.draw();
      return;
    }

    if (!selected || e.ctrlKey) {
      this.tdx = 0;
      this.tdy = 0;
      this.stopAutoScroll();
      if (this.leftDown || this.middleDown) {
        if (e.shiftKey || this.middleDown) {
          this.selectEnd = posDev;
        } else {
          if (!this.jigsaw.selectedBox || e.ctrlKey) {
            this.moveAll(posDev.x - this.lastPosDevice.x, posDev.y - this.lastPosDevice.y, e.ctrlKey);
          } else {
            this.jigsaw.selectedBox.move(this.mousePosWorld.x - lastWorld.x, this.mousePosWorld.y - lastWorld.y);
          }
        }
        this.draw();
      }
      this.lastPosDevice = posDev;
      return;
    }

    // Edge auto-scroll
    const margin = 15;
    if (posDev.x < margin) this.tdx = Math.min(margin, margin - posDev.x);
    else if (posDev.x > this.canvasCssWidth - margin) this.tdx = Math.max(-margin, this.canvasCssWidth - margin - posDev.x);
    else this.tdx = 0;

    if (posDev.y < margin) this.tdy = Math.min(margin, margin - posDev.y);
    else if (posDev.y > this.canvasCssHeight - margin) this.tdy = Math.max(-margin, this.canvasCssHeight - margin - posDev.y);
    else this.tdy = 0;
    this.updateAutoScroll();

    const dx = this.mousePosWorld.x - lastWorld.x;
    const dy = this.mousePosWorld.y - lastWorld.y;
    if (selected.isSelected) this.jigsaw.moveSelectedTileGroups(dx, dy);
    else this.jigsaw.moveSelectedTileGroup(dx, dy);

    this.lastPosDevice = posDev;
    this.draw();
  }

  private onMouseUp(e: MouseEvent): void {
    if (e.button === 2) {
      this.rightDown = false;
      return;
    }
    this.tdx = 0;
    this.tdy = 0;
    this.stopAutoScroll();
    this.invalidateSceneCache();
    if (!this.jigsaw) return;

    const eps = 1e-6;
    if (Math.abs(this.selectStart.x - this.selectEnd.x) > eps && Math.abs(this.selectStart.y - this.selectEnd.y) > eps) {
      const p1 = this.deviceToWorld(this.selectStart);
      const p2 = this.deviceToWorld(this.selectEnd);
      this.jigsaw.toggleSelectionIfEnclosed(
        Math.min(p1.x, p2.x),
        Math.min(p1.y, p2.y),
        Math.max(p1.x, p2.x),
        Math.max(p1.y, p2.y)
      );
    }
    const posDev = this.getDevicePos(e);
    this.selectStart = posDev;
    this.selectEnd = posDev;

    this.leftDown = false;
    this.middleDown = false;

    if (this.jigsaw.selected) {
      this.jigsaw.checkMatch();
      this.jigsaw.unselectTile();
    }
    this.draw();
  }

  private onWheel(e: WheelEvent): void {
    if (!this.jigsaw) return;
    e.preventDefault();

    const posDev = this.getDevicePos(e);
    const posWorld = this.deviceToWorld(posDev);

    let selected = null;
    if (!e.ctrlKey) {
      if (this.jigsaw.selected) {
        selected = this.jigsaw.selected;
      } else {
        const hitTile = this.jigsaw.hit(posWorld);
        if (hitTile) selected = hitTile.tileGroup;
      }
    }

    // Normalize wheel delta (browser deltaY is positive when scrolling down, opposite of WinForms e.Delta)
    const delta = -Math.sign(e.deltaY) * 120;

    if (!selected) {
      const b = e.altKey ? 0.9999 : 0.9995;
      const scale = delta < 0 ? 1 / Math.pow(b, delta) : Math.pow(b, -delta);
      this.viewMatrix.translate(posWorld.x, posWorld.y);
      this.viewMatrix.scale(scale, scale);
      this.viewMatrix.translate(-posWorld.x, -posWorld.y);
      this.draw();
      return;
    }

    selected.rotate(posWorld.x, posWorld.y, (delta / -120) * (360 / 32));
    this.draw();
  }

  private onKeyDown(e: KeyboardEvent): void {
    if (!this.jigsaw) return;
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
    if (e.key >= '0' && e.key <= '9') {
      const box = parseInt(e.key, 10);
      this.jigsaw.moveToBoxAt(this.mousePosWorld, box);
      this.invalidateSceneCache();
      this.draw();
    }
  }

  private moveAll(tdx: number, tdy: number, ctrlKey: boolean): void {
    this.viewMatrix.translate(tdx, tdy, 'append');
    const mtdx = tdx / this.viewMatrix.m11;
    const mtdy = tdy / this.viewMatrix.m22;
    if (this.jigsaw?.selected && !ctrlKey) {
      if (this.jigsaw.selected.isSelected) this.jigsaw.moveSelectedTileGroups(-mtdx, -mtdy);
      else this.jigsaw.moveSelectedTileGroup(-mtdx, -mtdy);
    }
  }

  private updateAutoScroll(): void {
    const active = Math.abs(this.tdx) >= 1e-6 || Math.abs(this.tdy) >= 1e-6;
    if (active && this.autoScrollRafId === null) {
      this.autoScrollLastTime = performance.now();
      this.autoScrollRafId = window.requestAnimationFrame((now) => this.onAutoScrollFrame(now));
    } else if (!active) {
      this.stopAutoScroll();
    }
  }

  private stopAutoScroll(): void {
    if (this.autoScrollRafId !== null) {
      window.cancelAnimationFrame(this.autoScrollRafId);
      this.autoScrollRafId = null;
    }
  }

  private onAutoScrollFrame(now: number): void {
    this.autoScrollRafId = null;
    if (!this.jigsaw?.selected || (Math.abs(this.tdx) < 1e-6 && Math.abs(this.tdy) < 1e-6)) {
      return;
    }
    const dt = Math.min(now - this.autoScrollLastTime, 100);
    this.autoScrollLastTime = now;
    if (dt > 0) {
      // Scale speed relative to the original 50ms timer step
      const scale = dt / 50;
      this.moveAll(this.tdx * scale, this.tdy * scale, false);
      this.drawNow();
    }
    this.autoScrollRafId = window.requestAnimationFrame((t) => this.onAutoScrollFrame(t));
  }

  private viewAll(): void {
    if (!this.jigsaw) return;
    this.viewTransform(this.jigsaw.calculateBounds());
  }

  private viewTileGroups(): void {
    if (!this.jigsaw) return;
    this.viewTransform(this.jigsaw.calculateBoundsTileGroups());
  }

  private viewBox(boxId: number): void {
    if (!this.jigsaw) return;
    this.viewTransform(this.jigsaw.calculateBoundsBox(boxId));
  }

  private view1To1(): void {
    const scaleX = 1 / this.viewMatrix.m11;
    const scaleY = 1 / this.viewMatrix.m22;
    const rect = this.canvas.getBoundingClientRect();
    const centerWorld = this.deviceToWorld({ x: rect.width / 2, y: rect.height / 2 });
    this.viewMatrix.translate(centerWorld.x, centerWorld.y);
    this.viewMatrix.scale(scaleX, scaleY);
    this.viewMatrix.translate(-centerWorld.x, -centerWorld.y);
  }

  private viewTransform(bounds: Bounds | null): void {
    if (!bounds || bounds.width <= 0 || bounds.height <= 0) return;
    const margin = 20;
    const rect = this.canvas.getBoundingClientRect();
    const sx = (rect.width - 2 * margin) / bounds.width;
    const sy = (rect.height - 2 * margin) / bounds.height;
    const s = Math.min(sx, sy);
    const offsetX = (rect.width - bounds.width * s) / 2;
    const offsetY = (rect.height - bounds.height * s) / 2;

    this.viewMatrix.reset();
    this.viewMatrix.translate(offsetX, offsetY);
    this.viewMatrix.scale(s, s);
    this.viewMatrix.translate(-bounds.xMin, -bounds.yMin);
  }

  private invalidateSceneCache(): void {
    this.cacheValid = false;
  }

  private disposeSceneCache(): void {
    const gl = this.gl;
    if (this.cacheMsaaFbo) gl.deleteFramebuffer(this.cacheMsaaFbo);
    if (this.cacheMsaaColorRb) gl.deleteRenderbuffer(this.cacheMsaaColorRb);
    if (this.cacheMsaaDepthRb) gl.deleteRenderbuffer(this.cacheMsaaDepthRb);
    if (this.cacheResolveFbo) gl.deleteFramebuffer(this.cacheResolveFbo);
    if (this.cacheResolveColorTex) gl.deleteTexture(this.cacheResolveColorTex);
    if (this.cacheResolveDepthRb) gl.deleteRenderbuffer(this.cacheResolveDepthRb);
    this.cacheMsaaFbo = null;
    this.cacheMsaaColorRb = null;
    this.cacheMsaaDepthRb = null;
    this.cacheResolveFbo = null;
    this.cacheResolveColorTex = null;
    this.cacheResolveDepthRb = null;
    this.cacheWidth = 0;
    this.cacheHeight = 0;
    this.invalidateSceneCache();
  }

  private ensureSceneCache(w: number, h: number): boolean {
    if (w <= 0 || h <= 0) return false;
    if (this.cacheResolveFbo && this.cacheWidth === w && this.cacheHeight === h) {
      return true;
    }
    this.disposeSceneCache();

    const gl = this.gl;
    const maxSamples = gl.getParameter(gl.MAX_SAMPLES) || 0;
    const samples = Math.min(4, maxSamples);

    const resolveFbo = gl.createFramebuffer();
    const resolveColor = gl.createTexture();
    if (!resolveFbo || !resolveColor) {
      if (resolveFbo) gl.deleteFramebuffer(resolveFbo);
      if (resolveColor) gl.deleteTexture(resolveColor);
      this.disposeSceneCache();
      return false;
    }

    gl.bindTexture(gl.TEXTURE_2D, resolveColor);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, resolveFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, resolveColor, 0);

    this.cacheResolveFbo = resolveFbo;
    this.cacheResolveColorTex = resolveColor;

    if (samples > 0) {
      const msaaFbo = gl.createFramebuffer();
      const msaaColor = gl.createRenderbuffer();
      const msaaDepth = gl.createRenderbuffer();
      if (msaaFbo && msaaColor && msaaDepth) {
        gl.bindRenderbuffer(gl.RENDERBUFFER, msaaColor);
        gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.RGBA8, w, h);
        gl.bindRenderbuffer(gl.RENDERBUFFER, msaaDepth);
        gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.DEPTH_COMPONENT16, w, h);

        gl.bindFramebuffer(gl.FRAMEBUFFER, msaaFbo);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, msaaColor);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, msaaDepth);

        if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE) {
          this.cacheMsaaFbo = msaaFbo;
          this.cacheMsaaColorRb = msaaColor;
          this.cacheMsaaDepthRb = msaaDepth;
        } else {
          gl.deleteFramebuffer(msaaFbo);
          gl.deleteRenderbuffer(msaaColor);
          gl.deleteRenderbuffer(msaaDepth);
        }
      }
    }

    if (!this.cacheMsaaFbo) {
      const resolveDepth = gl.createRenderbuffer();
      if (!resolveDepth) {
        this.disposeSceneCache();
        return false;
      }
      gl.bindRenderbuffer(gl.RENDERBUFFER, resolveDepth);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, w, h);
      gl.bindFramebuffer(gl.FRAMEBUFFER, resolveFbo);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, resolveDepth);
      this.cacheResolveDepthRb = resolveDepth;
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, resolveFbo);
    const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindRenderbuffer(gl.RENDERBUFFER, null);

    if (!ok) {
      this.disposeSceneCache();
      return false;
    }

    this.cacheWidth = w;
    this.cacheHeight = h;
    return true;
  }

  /** Schedules a redraw for the next animation frame; repeated calls within a frame are coalesced. */
  private draw(): void {
    if (this.drawRafId !== null) return;
    this.drawRafId = window.requestAnimationFrame(() => {
      this.drawRafId = null;
      this.renderFrame();
    });
  }

  /** Draws immediately and cancels any pending scheduled draw. */
  private drawNow(): void {
    if (this.drawRafId !== null) {
      window.cancelAnimationFrame(this.drawRafId);
      this.drawRafId = null;
    }
    this.renderFrame();
  }

  private renderFrame(): void {
    const perfStart = this.perfOverlay ? performance.now() : 0;
    this.renderScene();
    if (this.perfOverlay) this.updatePerfOverlay(performance.now() - perfStart);
  }

  private renderScene(): void {
    this.adjustBoxButtons();
    const gl = this.gl;
    const width = this.canvasCssWidth;
    const height = this.canvasCssHeight;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);

    if (this.jigsaw) {
      const proj = mat4OrthoOffCenter(0, width, height, 0, -1, 1);
      const view = mat4Multiply(this.viewMatrix.toMat4(), mat4Translation(0.375, 0.375, 0));
      const inv = this.viewMatrix.clone();
      inv.invert();
      const topLeft = inv.transformPoint({ x: 0, y: 0 });
      const bottomRight = inv.transformPoint({ x: width, y: height });
      const viewBounds = new Bounds(
        Math.min(topLeft.x, bottomRight.x),
        Math.min(topLeft.y, bottomRight.y),
        Math.max(topLeft.x, bottomRight.x),
        Math.max(topLeft.y, bottomRight.y)
      );
      const scale = Math.max(Math.abs(this.viewMatrix.m11), Math.abs(this.viewMatrix.m22), 1e-4);
      viewBounds.addMargin(24 / scale);
      const context = new RenderContext(gl, proj, view, width, height, viewBounds);

      const liftedGroups = this.jigsaw.getLiftedGroups();
      const isAutoScrolling = Math.abs(this.tdx) >= 1e-6 || Math.abs(this.tdy) >= 1e-6;
      const canUseCache = liftedGroups.size > 0 && !this.rightDown && !isAutoScrolling;

      if (canUseCache && this.ensureSceneCache(this.canvas.width, this.canvas.height)) {
        const k = this.cacheKeyCurrent;
        const vm = this.viewMatrix;
        k[0] = this.canvas.width; k[1] = this.canvas.height;
        k[2] = vm.m11; k[3] = vm.m12; k[4] = vm.m21; k[5] = vm.m22; k[6] = vm.dx; k[7] = vm.dy;
        k[8] = this.showImage ? 1 : 0;
        k[9] = this.showCutLines ? 1 : 0;
        k[10] = this.showBoxBackground ? 1 : 0;
        k[11] = Settings.instance.drawBoundings ? 1 : 0;
        k[12] = liftedGroups.size;
        let keyMatches = this.cacheValid;
        for (let i = 0; keyMatches && i < k.length; i++) keyMatches = k[i] === this.cacheKey[i];
        if (!keyMatches) {
          gl.bindFramebuffer(gl.FRAMEBUFFER, this.cacheMsaaFbo ?? this.cacheResolveFbo);
          gl.viewport(0, 0, this.canvas.width, this.canvas.height);
          this.jigsaw.drawStaticScene(context, this.showImage, this.showCutLines, this.showBoxBackground, liftedGroups);
          if (this.cacheMsaaFbo) {
            gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.cacheMsaaFbo);
            gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.cacheResolveFbo);
            gl.blitFramebuffer(
              0, 0, this.canvas.width, this.canvas.height,
              0, 0, this.canvas.width, this.canvas.height,
              gl.COLOR_BUFFER_BIT, gl.NEAREST
            );
          }
          this.cacheValid = true;
          this.cacheKey.set(k);
        }

        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, this.canvas.width, this.canvas.height);
        PrimitiveRenderer.drawFullscreenTexture(gl, this.cacheResolveColorTex!);
        this.jigsaw.drawDynamicOverlay(context, this.showCutLines, this.showConnections, this.showBoxBackground, liftedGroups);
      } else {
        this.cacheValid = false;
        this.jigsaw.drawStaticScene(context, this.showImage, this.showCutLines, this.showBoxBackground, liftedGroups);
        this.jigsaw.drawDynamicOverlay(context, this.showCutLines, this.showConnections, this.showBoxBackground, liftedGroups);
      }
    } else {
      const bc = Settings.instance.backColor;
      gl.clearColor(bc.r / 255, bc.g / 255, bc.b / 255, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }

    // Marquee selection rectangle
    const eps = 1e-6;
    if (Math.abs(this.selectStart.x - this.selectEnd.x) > eps && Math.abs(this.selectStart.y - this.selectEnd.y) > eps) {
      const x = Math.min(this.selectStart.x, this.selectEnd.x);
      const y = Math.min(this.selectStart.y, this.selectEnd.y);
      const w = Math.abs(this.selectEnd.x - this.selectStart.x);
      const h = Math.abs(this.selectEnd.y - this.selectStart.y);
      const screenMVP = mat4OrthoOffCenter(0, width, height, 0, -1, 1);
      const c1 = rgba(255, 255, 100, 150);
      const c2 = rgba(255, 255, 100, 100);
      const c3 = rgba(255, 255, 100, 50);

      PrimitiveRenderer.drawRectangle(gl, screenMVP, c1, x, y, w, h);
      PrimitiveRenderer.drawRectangle(gl, screenMVP, c2, x + 1, y + 1, w - 2, h - 2);
      PrimitiveRenderer.drawRectangle(gl, screenMVP, c3, x + 2, y + 2, w - 4, h - 4);
      PrimitiveRenderer.drawRectangle(gl, screenMVP, c2, x - 1, y - 1, w + 2, h + 2);
    }
  }

  // --- Path Editor ---
  private openPathEditor(): void {
    (document.getElementById('path-method') as HTMLSelectElement).value = TilePathMethod.current.name;
    this.renderPathControls();
    this.drawPathPreview();
    document.getElementById('modal-path')!.classList.remove('hidden');
  }

  private renderPathControls(): void {
    const container = document.getElementById('path-controls')!;
    container.innerHTML = '';
    const m = TilePathMethod.current;

    const addPct = (label: string, get: () => number, set: (v: number) => void) => {
      const row = document.createElement('div');
      row.className = 'param-row';
      row.innerHTML = `<span>${label}</span>`;
      const inp = document.createElement('input');
      inp.type = 'number'; inp.min = '0'; inp.max = '100'; inp.step = '5';
      inp.value = String(Math.round(get() * 100));
      inp.addEventListener('input', () => {
        set(Math.max(0, Math.min(100, Number(inp.value) || 0)) / 100);
        this.drawPathPreview();
      });
      row.appendChild(inp);
      container.appendChild(row);
    };

    const addInt = (label: string, get: () => number, set: (v: number) => void) => {
      const row = document.createElement('div');
      row.className = 'param-row';
      row.innerHTML = `<span>${label}</span>`;
      const inp = document.createElement('input');
      inp.type = 'number'; inp.min = '0'; inp.max = '10'; inp.step = '1';
      inp.value = String(get());
      inp.addEventListener('input', () => {
        set(Math.max(0, Math.min(10, parseInt(inp.value, 10) || 0)));
        this.drawPathPreview();
      });
      row.appendChild(inp);
      container.appendChild(row);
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

  private drawPathPreview(): void {
    const canvas = document.getElementById('path-preview-canvas') as HTMLCanvasElement;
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

  // --- Colors Modal ---
  private openColorsModal(): void {
    const body = document.getElementById('colors-body')!;
    body.innerHTML = '';

    const addColorRow = (label: string, get: () => Color, set: (c: Color) => void) => {
      const row = document.createElement('div');
      row.className = 'color-row';
      row.innerHTML = `<span>${label}</span>`;
      const inputs = document.createElement('div');
      inputs.className = 'color-inputs';

      const colorInp = document.createElement('input');
      colorInp.type = 'color';
      colorInp.value = colorToHex(get());

      const alphaInp = document.createElement('input');
      alphaInp.type = 'range';
      alphaInp.min = '0';
      alphaInp.max = '255';
      alphaInp.value = String(get().a);

      const update = () => {
        set(hexToColor(colorInp.value, parseInt(alphaInp.value, 10)));
        this.draw();
      };
      colorInp.addEventListener('input', update);
      alphaInp.addEventListener('input', update);

      inputs.appendChild(colorInp);
      inputs.appendChild(alphaInp);
      row.appendChild(inputs);
      body.appendChild(row);
    };

    addColorRow('Hintergrund / Bild-Deckkraft', () => Settings.instance.backColor, (c) => (Settings.instance.backColor = c));
    for (let i = 1; i <= 9; i++) {
      const idx = i;
      addColorRow(`Box ${idx}`, () => Settings.instance.getBoxColor(idx), (c) => Settings.instance.setBoxColor(idx, c));
    }

    document.getElementById('modal-colors')!.classList.remove('hidden');
  }
}

new JigsawApp();
