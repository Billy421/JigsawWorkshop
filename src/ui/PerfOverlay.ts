/**
 * Optional on-screen performance overlay (enabled via ?perf URL option).
 */
export class PerfOverlay {
  private readonly el: HTMLDivElement;
  private frames = 0;
  private cpuMs = 0;
  private drawCalls = 0;
  private lastReport = 0;

  constructor(gl: WebGL2RenderingContext) {
    const el = document.createElement('div');
    el.style.cssText =
      'position:fixed;right:8px;bottom:8px;z-index:1000;padding:4px 8px;font:12px monospace;' +
      'color:#fff;background:rgba(0,0,0,0.65);pointer-events:none;white-space:pre';
    document.body.appendChild(el);
    this.el = el;

    const origDrawArrays = gl.drawArrays.bind(gl);
    gl.drawArrays = (mode: number, first: number, count: number) => {
      this.drawCalls++;
      origDrawArrays(mode, first, count);
    };
    const origDrawElements = gl.drawElements.bind(gl);
    gl.drawElements = (mode: number, count: number, type: number, offset: number) => {
      this.drawCalls++;
      origDrawElements(mode, count, type, offset);
    };
  }

  public recordFrame(cpuMs: number): void {
    this.frames++;
    this.cpuMs += cpuMs;
    const now = performance.now();
    if (this.lastReport === 0) this.lastReport = now;
    const elapsed = now - this.lastReport;
    if (elapsed < 500) return;

    const frames = this.frames;
    this.el.textContent =
      `${((frames * 1000) / elapsed).toFixed(0)} fps drawn\n` +
      `${(this.cpuMs / frames).toFixed(2)} ms CPU/frame\n` +
      `${Math.round(this.drawCalls / frames)} draw calls/frame`;
    this.frames = 0;
    this.cpuMs = 0;
    this.drawCalls = 0;
    this.lastReport = now;
  }
}
