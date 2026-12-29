import { t } from '../i18n';
import {
  ForegroundSegmentOptions,
  ForegroundSegmentResult,
  SegmentationSeed,
} from './ForegroundSegmenter';

const TRANSFORMERS_CDN_URL =
  'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.5.1/dist/transformers.min.js';
const SAM_MODEL_ID = 'Xenova/slimsam-77-uniform';

export interface SamPromptPoints {
  points: [number, number][];
  labels: number[];
}

/**
 * Converts normalized user seeds into deduplicated, bounded SAM prompt points
 * in pixel coordinates (`1` = foreground, `0` = background).
 */
export function extractSamPromptPoints(
  seeds: readonly SegmentationSeed[],
  width: number,
  height: number,
  maxPoints = 24
): SamPromptPoints {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  if (seeds.length === 0) {
    return {
      points: [[Math.round(w * 0.5), Math.round(h * 0.5)]],
      labels: [1],
    };
  }

  const deduped: { x: number; y: number; label: number }[] = [];
  for (const s of seeds) {
    const px = Math.max(0, Math.min(w - 1, Math.round(s.x * (w - 1))));
    const py = Math.max(0, Math.min(h - 1, Math.round(s.y * (h - 1))));
    const label = s.kind === 'fg' ? 1 : 0;
    const tooClose = deduped.some(
      (p) => p.label === label && Math.hypot(p.x - px, p.y - py) < 3
    );
    if (!tooClose) {
      deduped.push({ x: px, y: py, label });
    }
  }

  let selected = deduped;
  if (deduped.length > maxPoints) {
    const fgPts = deduped.filter((p) => p.label === 1);
    const bgPts = deduped.filter((p) => p.label === 0);
    const subsample = (arr: typeof deduped, quota: number) => {
      if (arr.length <= quota) return arr;
      if (quota <= 0) return [];
      const out: typeof deduped = [];
      for (let i = 0; i < quota; i++) {
        const idx = Math.min(
          arr.length - 1,
          Math.floor((i * (arr.length - 1)) / Math.max(1, quota - 1))
        );
        out.push(arr[idx]);
      }
      return out;
    };

    if (fgPts.length > 0 && bgPts.length > 0) {
      const fgQuota = Math.max(1, Math.round((fgPts.length / deduped.length) * maxPoints));
      const bgQuota = Math.max(1, maxPoints - fgQuota);
      selected = [...subsample(fgPts, fgQuota), ...subsample(bgPts, bgQuota)];
    } else {
      selected = subsample(deduped, maxPoints);
    }
  }

  return {
    points: selected.map((p) => [p.x, p.y]),
    labels: selected.map((p) => p.label),
  };
}

interface TransformersModule {
  env: {
    allowLocalModels: boolean;
    useBrowserCache: boolean;
  };
  RawImage: new (
    data: Uint8ClampedArray,
    width: number,
    height: number,
    channels: number
  ) => unknown;
  SamModel: {
    from_pretrained: (
      id: string,
      opts?: Record<string, unknown>
    ) => Promise<SamModelInstance>;
  };
  AutoProcessor: {
    from_pretrained: (
      id: string,
      opts?: Record<string, unknown>
    ) => Promise<SamProcessorInstance>;
  };
}

interface SamTensor {
  data: Float32Array | Uint8Array | Int32Array;
  dims: number[];
}

interface SamModelInstance {
  get_image_embeddings: (inputs: Record<string, unknown>) => Promise<Record<string, unknown>>;
  dispose?: () => Promise<void> | void;
  (inputs: Record<string, unknown>): Promise<{
    pred_masks: SamTensor;
    iou_scores: SamTensor;
  }>;
}

function disposeTensorLike(value: unknown): void {
  if (!value || typeof value !== 'object') return;
  const maybeDisposable = value as { dispose?: () => unknown };
  if (typeof maybeDisposable.dispose === 'function') {
    try {
      maybeDisposable.dispose();
    } catch {
      // Ignore already-disposed tensors
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      disposeTensorLike(item);
    }
    return;
  }
  for (const entry of Object.values(value as Record<string, unknown>)) {
    if (entry && typeof entry === 'object' && typeof (entry as { dispose?: unknown }).dispose === 'function') {
      try {
        (entry as { dispose: () => unknown }).dispose();
      } catch {
        // Ignore already-disposed tensors
      }
    }
  }
}

interface SamProcessorInstance {
  (image: unknown, options?: Record<string, unknown>): Promise<{
    pixel_values?: unknown;
    original_sizes: unknown;
    reshaped_input_sizes: unknown;
    input_points?: unknown;
    input_labels?: unknown;
  }>;
  post_process_masks?: (
    masks: SamTensor,
    originalSizes: unknown,
    reshapedSizes: unknown,
    binarize?: boolean
  ) => Promise<SamTensor[]>;
  image_processor?: {
    post_process_masks: (
      masks: SamTensor,
      originalSizes: unknown,
      reshapedSizes: unknown,
      binarize?: boolean
    ) => Promise<SamTensor[]>;
  };
}

interface CachedEmbeddingEntry {
  imageKey: number;
  originalSizes: unknown;
  reshapedInputSizes: unknown;
  embeddings: Record<string, unknown>;
}

interface CachedMaskEntry {
  imageKey: number;
  promptKey: string;
  width: number;
  height: number;
  maskData: Float32Array | Uint8Array | Int32Array;
  isFloatLogits: boolean;
  offset: number;
}

function buildPromptKey(points: [number, number][], labels: number[]): string {
  return points.map((p, idx) => `${p[0]},${p[1]}:${labels[idx]}`).join(';');
}

/**
 * Thresholds a decoded SAM mask tensor into an RGBA foreground segmentation result.
 */
export function buildSamResultFromMask(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  maskData: ArrayLike<number>,
  isFloatLogits: boolean,
  offset: number,
  tolerance: number
): ForegroundSegmentResult {
  const n = width * height;
  const outRgba = new Uint8ClampedArray(rgba);
  const clampedTol = Math.max(0.05, Math.min(0.95, tolerance));
  const logitThreshold = (0.45 - clampedTol) * 4.0;

  let fgCount = 0;
  for (let i = 0; i < n; i++) {
    const val = Number(maskData[offset + i]);
    const isFg = isFloatLogits ? val > logitThreshold : val > 0;
    const isOrigTransparent = rgba[i * 4 + 3] < 128;
    if (isFg && !isOrigTransparent) {
      fgCount++;
      outRgba[i * 4 + 3] = 255;
    } else {
      outRgba[i * 4 + 3] = 0;
    }
  }

  return {
    rgba: outRgba,
    width,
    height,
    foregroundRatio: fgCount / Math.max(1, n),
  };
}

const dynamicImport = new Function('u', 'return import(u)') as (
  u: string
) => Promise<TransformersModule>;

async function hasWebGpuAdapter(): Promise<boolean> {
  try {
    const nav = navigator as Navigator & {
      gpu?: { requestAdapter: () => Promise<unknown | null> };
    };
    if (!nav.gpu || typeof nav.gpu.requestAdapter !== 'function') {
      return false;
    }
    const adapter = await nav.gpu.requestAdapter();
    return Boolean(adapter);
  } catch {
    return false;
  }
}

export interface SamSegmentOptions extends ForegroundSegmentOptions {
  onStatus?: (message: string) => void;
}

/**
 * Lazy-loaded browser-local Segment Anything (SlimSAM) segmenter.
 * Caches image embeddings per imageKey so interactive foreground/background
 * clicks decode in milliseconds.
 */
export class SamSegmenter {
  private modulePromise: Promise<TransformersModule> | null = null;
  private modelPromise: Promise<{
    model: SamModelInstance;
    processor: SamProcessorInstance;
    backend: 'webgpu' | 'wasm';
  }> | null = null;
  private cachedEmbedding: CachedEmbeddingEntry | null = null;
  private cachedMask: CachedMaskEntry | null = null;
  private encodePromise: Promise<CachedEmbeddingEntry> | null = null;
  private encodePromiseKey = -1;
  private inferenceQueue: Promise<unknown> = Promise.resolve();
  private webGpuFailed = false;

  public activeBackend: 'webgpu' | 'wasm' = 'wasm';

  public clearImageCache(): void {
    disposeTensorLike(this.cachedEmbedding?.embeddings);
    this.cachedEmbedding = null;
    this.cachedMask = null;
    this.encodePromise = null;
    this.encodePromiseKey = -1;
  }

  public async disposeModel(): Promise<void> {
    this.clearImageCache();
    const pending = this.modelPromise;
    this.modelPromise = null;
    if (!pending) return;
    try {
      const loaded = await pending;
      await loaded.model.dispose?.();
    } catch {
      // Ignore load/dispose failures during teardown
    }
  }

  public rethresholdCachedMask(
    imageKey: number,
    rgba: Uint8ClampedArray,
    width: number,
    height: number,
    tolerance: number,
    seeds: readonly SegmentationSeed[] = []
  ): ForegroundSegmentResult | null {
    const cached = this.cachedMask;
    if (!cached || cached.imageKey !== imageKey || cached.width !== width || cached.height !== height) {
      return null;
    }
    const { points, labels } = extractSamPromptPoints(seeds, width, height);
    if (cached.promptKey !== buildPromptKey(points, labels)) {
      return null;
    }
    return buildSamResultFromMask(
      rgba,
      width,
      height,
      cached.maskData,
      cached.isFloatLogits,
      cached.offset,
      tolerance
    );
  }

  private runSerialized<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.inferenceQueue.then(fn, fn);
    this.inferenceQueue = next.catch(() => {});
    return next;
  }

  private async loadTransformers(): Promise<TransformersModule> {
    if (!this.modulePromise) {
      this.modulePromise = dynamicImport(TRANSFORMERS_CDN_URL).then((mod) => {
        mod.env.allowLocalModels = false;
        mod.env.useBrowserCache = true;
        return mod;
      });
    }
    try {
      return await this.modulePromise;
    } catch (err) {
      this.modulePromise = null;
      throw err;
    }
  }

  private async ensureModel(onStatus?: (msg: string) => void): Promise<{
    mod: TransformersModule;
    model: SamModelInstance;
    processor: SamProcessorInstance;
    backend: 'webgpu' | 'wasm';
  }> {
    const mod = await this.loadTransformers();
    if (!this.modelPromise) {
      this.modelPromise = (async () => {
        onStatus?.(t('sam.loadingModel'));
        const progressMap = new Map<string, number>();
        const progress_callback = (info: Record<string, unknown>) => {
          if (info.status === 'progress' && typeof info.progress === 'number') {
            const file = typeof info.file === 'string' ? info.file : 'model';
            progressMap.set(file, info.progress);
            let sum = 0;
            for (const v of progressMap.values()) sum += v;
            const avg = Math.round(sum / Math.max(1, progressMap.size));
            onStatus?.(t('sam.loadingModelPct', { pct: avg }));
          }
        };

        const processor = await mod.AutoProcessor.from_pretrained(SAM_MODEL_ID);
        const tryWebGpu = !this.webGpuFailed && (await hasWebGpuAdapter());
        let backend: 'webgpu' | 'wasm' = tryWebGpu ? 'webgpu' : 'wasm';
        let model: SamModelInstance;

        if (backend === 'webgpu') {
          try {
            model = await mod.SamModel.from_pretrained(SAM_MODEL_ID, {
              device: 'webgpu',
              progress_callback,
            });
          } catch {
            backend = 'wasm';
            model = await mod.SamModel.from_pretrained(SAM_MODEL_ID, {
              device: 'wasm',
              progress_callback,
            });
          }
        } else {
          model = await mod.SamModel.from_pretrained(SAM_MODEL_ID, {
            device: 'wasm',
            progress_callback,
          });
        }

        this.activeBackend = backend;
        return { model, processor, backend };
      })();
    }

    try {
      const loaded = await this.modelPromise;
      return { mod, ...loaded };
    } catch (err) {
      this.modelPromise = null;
      throw err;
    }
  }

  private async encodeImage(
    imageKey: number,
    rgba: Uint8ClampedArray,
    width: number,
    height: number,
    onStatus?: (msg: string) => void
  ): Promise<{
    mod: TransformersModule;
    model: SamModelInstance;
    processor: SamProcessorInstance;
    backend: 'webgpu' | 'wasm';
    entry: CachedEmbeddingEntry;
  }> {
    const { mod, model, processor, backend } = await this.ensureModel(onStatus);
    if (this.cachedEmbedding && this.cachedEmbedding.imageKey === imageKey) {
      return { mod, model, processor, backend, entry: this.cachedEmbedding };
    }

    if (this.encodePromise && this.encodePromiseKey === imageKey) {
      const entry = await this.encodePromise;
      return { mod, model, processor, backend, entry };
    }

    this.encodePromiseKey = imageKey;
    this.encodePromise = (async () => {
      onStatus?.(t('sam.analyzing', { backend: backend === 'webgpu' ? 'WebGPU' : 'WASM' }));
      const rawImage = new mod.RawImage(new Uint8ClampedArray(rgba), width, height, 4);
      const imgInputs = await processor(rawImage);
      let embeddings: Record<string, unknown>;
      try {
        embeddings = await this.runSerialized(() => model.get_image_embeddings(imgInputs));
      } finally {
        disposeTensorLike(imgInputs.pixel_values);
      }
      if (this.encodePromiseKey !== imageKey) {
        disposeTensorLike(embeddings);
        throw new Error(t('sam.superseded'));
      }
      if (this.cachedEmbedding && this.cachedEmbedding.imageKey !== imageKey) {
        disposeTensorLike(this.cachedEmbedding.embeddings);
      }
      const entry: CachedEmbeddingEntry = {
        imageKey,
        originalSizes: imgInputs.original_sizes,
        reshapedInputSizes: imgInputs.reshaped_input_sizes,
        embeddings,
      };
      this.cachedEmbedding = entry;
      return entry;
    })();

    try {
      const entry = await this.encodePromise;
      return { mod, model, processor, backend, entry };
    } catch (err) {
      if (this.encodePromiseKey === imageKey) {
        this.encodePromise = null;
        this.encodePromiseKey = -1;
      }
      throw err;
    }
  }

  public async segment(
    imageKey: number,
    rgba: Uint8ClampedArray,
    width: number,
    height: number,
    options?: SamSegmentOptions
  ): Promise<ForegroundSegmentResult> {
    const outRgba = new Uint8ClampedArray(rgba);
    const n = width * height;
    if (width < 4 || height < 4) {
      return { rgba: outRgba, width, height, foregroundRatio: 1 };
    }

    const tolerance = Math.max(0.05, Math.min(0.95, options?.tolerance ?? 0.45));
    const seeds = options?.seeds ?? [];
    const cachedHit = this.rethresholdCachedMask(imageKey, rgba, width, height, tolerance, seeds);
    if (cachedHit) {
      return cachedHit;
    }

    const executeOnce = async (): Promise<ForegroundSegmentResult> => {
      const { mod, model, processor, entry } = await this.encodeImage(
        imageKey,
        rgba,
        width,
        height,
        options?.onStatus
      );

      const { points, labels } = extractSamPromptPoints(seeds, width, height);
      const promptKey = buildPromptKey(points, labels);
      const promptRawImage = new mod.RawImage(new Uint8ClampedArray(rgba), width, height, 4);
      const promptInputs = await processor(promptRawImage, {
        input_points: [points],
        input_labels: [labels],
      });

      let outputs: { pred_masks: SamTensor; iou_scores: SamTensor } | null = null;
      let masks: SamTensor[] = [];
      try {
        outputs = await this.runSerialized(() =>
          model({
            ...entry.embeddings,
            input_points: promptInputs.input_points,
            input_labels: promptInputs.input_labels,
          })
        );

        const postProcess =
          processor.post_process_masks?.bind(processor) ??
          processor.image_processor?.post_process_masks?.bind(processor.image_processor);
        if (!postProcess) {
          throw new Error('SAM-Prozessor unterstützt post_process_masks nicht.');
        }

        try {
          masks = await postProcess(
            outputs.pred_masks,
            entry.originalSizes,
            entry.reshapedInputSizes,
            false
          );
        } catch {
          masks = await postProcess(
            outputs.pred_masks,
            entry.originalSizes,
            entry.reshapedInputSizes
          );
        }

        const maskTensor = masks[0];
        if (!maskTensor) {
          throw new Error('Keine Maske vom KI-Modell erhalten.');
        }

        const iouData = outputs.iou_scores?.data;
        const dims = maskTensor.dims; // e.g. [1, numMasks, H, W] or [numMasks, H, W]
        const numMasks = dims.length === 4 ? dims[1] : dims.length === 3 ? dims[0] : 1;
        let bestMaskIdx = 0;
        if (iouData && iouData.length >= numMasks) {
          let bestScore = -Infinity;
          for (let i = 0; i < numMasks; i++) {
            const s = Number(iouData[i]);
            if (s > bestScore) {
              bestScore = s;
              bestMaskIdx = i;
            }
          }
        }

        const rawMaskData = maskTensor.data;
        const isFloatLogits = rawMaskData instanceof Float32Array;
        const maskData = isFloatLogits
          ? new Float32Array(rawMaskData)
          : new Uint8Array(rawMaskData);
        const offset = bestMaskIdx * n;

        this.cachedMask = {
          imageKey,
          promptKey,
          width,
          height,
          maskData,
          isFloatLogits,
          offset,
        };

        return buildSamResultFromMask(
          rgba,
          width,
          height,
          maskData,
          isFloatLogits,
          offset,
          tolerance
        );
      } finally {
        disposeTensorLike(promptInputs.pixel_values);
        disposeTensorLike(promptInputs.input_points);
        disposeTensorLike(promptInputs.input_labels);
        disposeTensorLike(outputs);
        disposeTensorLike(masks);
      }
    };

    try {
      return await executeOnce();
    } catch (err) {
      if (this.activeBackend === 'webgpu' && !this.webGpuFailed) {
        this.webGpuFailed = true;
        this.modelPromise = null;
        this.clearImageCache();
        options?.onStatus?.('WebGPU-Fehler – wechsle auf WASM…');
        return await executeOnce();
      }
      throw err;
    }
  }
}

export const samSegmenter = new SamSegmenter();
