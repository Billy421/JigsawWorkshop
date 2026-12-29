import { t } from '../i18n';

export interface AlertDialogOptions {
  title?: string;
  message: string;
  okLabel?: string;
  tone?: 'info' | 'error';
}

export interface ConfirmDialogOptions {
  title?: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
}

export interface PromptDialogOptions {
  title?: string;
  message?: string;
  defaultValue?: string;
  placeholder?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  maxLength?: number;
}

interface DialogClassList {
  add: (...tokens: string[]) => void;
  remove: (...tokens: string[]) => void;
  contains: (token: string) => boolean;
  toggle: (token: string, force?: boolean) => boolean;
}

export interface AppDialogElementLike {
  classList: DialogClassList;
  textContent: string | null;
  className: string;
  addEventListener: (type: string, listener: (e: { preventDefault?: () => void; target?: unknown }) => void) => void;
  focus?: () => void;
}

export interface AppDialogInputLike extends AppDialogElementLike {
  value: string;
  placeholder: string;
  select?: () => void;
  setAttribute?: (name: string, value: string) => void;
  removeAttribute?: (name: string) => void;
}

export interface AppDialogElements {
  modal: AppDialogElementLike;
  title: AppDialogElementLike;
  message: AppDialogElementLike;
  input: AppDialogInputLike;
  form: AppDialogElementLike;
  btnClose: AppDialogElementLike;
  btnCancel: AppDialogElementLike;
  btnConfirm: AppDialogElementLike;
}

type PendingDialog =
  | { kind: 'alert'; opts: AlertDialogOptions; resolve: () => void }
  | { kind: 'confirm'; opts: ConfirmDialogOptions; resolve: (value: boolean) => void }
  | { kind: 'prompt'; opts: PromptDialogOptions; resolve: (value: string | null) => void };

export class AppDialog {
  private els: AppDialogElements | null = null;
  private bound = false;
  private active: PendingDialog | null = null;
  private readonly queue: PendingDialog[] = [];
  private previouslyFocused: { focus?: () => void } | null = null;
  private onVisibilityChanged: (() => void) | null = null;

  constructor(elements?: AppDialogElements) {
    if (elements) {
      this.els = elements;
      this.bindEvents(elements);
    }
  }

  public setOnVisibilityChanged(cb: (() => void) | null): void {
    this.onVisibilityChanged = cb;
  }

  public isOpen(): boolean {
    if (!this.els) return this.active !== null;
    return !this.els.modal.classList.contains('hidden');
  }

  public alert(messageOrOpts: string | AlertDialogOptions): Promise<void> {
    const opts: AlertDialogOptions =
      typeof messageOrOpts === 'string' ? { message: messageOrOpts } : messageOrOpts;
    return new Promise<void>((resolve) => {
      this.enqueue({ kind: 'alert', opts, resolve });
    });
  }

  public confirm(messageOrOpts: string | ConfirmDialogOptions): Promise<boolean> {
    const opts: ConfirmDialogOptions =
      typeof messageOrOpts === 'string' ? { message: messageOrOpts } : messageOrOpts;
    return new Promise<boolean>((resolve) => {
      this.enqueue({ kind: 'confirm', opts, resolve });
    });
  }

  public prompt(messageOrOpts: string | PromptDialogOptions, defaultValue?: string): Promise<string | null> {
    const opts: PromptDialogOptions =
      typeof messageOrOpts === 'string'
        ? { message: messageOrOpts, defaultValue }
        : messageOrOpts;
    return new Promise<string | null>((resolve) => {
      this.enqueue({ kind: 'prompt', opts, resolve });
    });
  }

  public closeActiveAsCancel(): boolean {
    if (!this.active) return false;
    const current = this.active;
    this.finishActive(() => {
      if (current.kind === 'alert') current.resolve();
      else if (current.kind === 'confirm') current.resolve(false);
      else current.resolve(null);
    });
    return true;
  }

  private ensureElements(): AppDialogElements | null {
    if (this.els) return this.els;
    if (typeof document === 'undefined') return null;

    const modal = document.getElementById('modal-app-dialog');
    const title = document.getElementById('app-dialog-title');
    const message = document.getElementById('app-dialog-message');
    const input = document.getElementById('app-dialog-input') as HTMLInputElement | null;
    const form = document.getElementById('app-dialog-form');
    const btnClose = document.getElementById('btn-app-dialog-close');
    const btnCancel = document.getElementById('btn-app-dialog-cancel');
    const btnConfirm = document.getElementById('btn-app-dialog-confirm');

    if (!modal || !title || !message || !input || !form || !btnClose || !btnCancel || !btnConfirm) {
      return null;
    }

    this.els = { modal, title, message, input, form, btnClose, btnCancel, btnConfirm };
    this.bindEvents(this.els);
    return this.els;
  }

  private bindEvents(els: AppDialogElements): void {
    if (this.bound) return;
    this.bound = true;

    els.form.addEventListener('submit', (e) => {
      e.preventDefault?.();
      this.confirmActive();
    });

    els.btnCancel.addEventListener('click', () => {
      this.closeActiveAsCancel();
    });

    els.btnClose.addEventListener('click', () => {
      this.closeActiveAsCancel();
    });

    els.modal.addEventListener('click', (e) => {
      if (e.target === els.modal) {
        this.closeActiveAsCancel();
      }
    });
  }

  private enqueue(entry: PendingDialog): void {
    const els = this.ensureElements();
    if (!els) {
      if (entry.kind === 'alert') entry.resolve();
      else if (entry.kind === 'confirm') entry.resolve(false);
      else entry.resolve(null);
      return;
    }

    this.queue.push(entry);
    if (!this.active) {
      this.showNext();
    }
  }

  private showNext(): void {
    const els = this.ensureElements();
    if (!els) return;

    const next = this.queue.shift() ?? null;
    if (!next) {
      this.active = null;
      const wasOpen = !els.modal.classList.contains('hidden');
      els.modal.classList.add('hidden');
      if (wasOpen) {
        this.onVisibilityChanged?.();
      }
      const prev = this.previouslyFocused;
      this.previouslyFocused = null;
      prev?.focus?.();
      return;
    }

    const wasClosed = els.modal.classList.contains('hidden');
    if (wasClosed && typeof document !== 'undefined' && document.activeElement instanceof HTMLElement) {
      this.previouslyFocused = document.activeElement;
    }

    this.active = next;
    els.message.classList.remove('is-error');

    if (next.kind === 'alert') {
      els.title.textContent = next.opts.title ?? (next.opts.tone === 'error' ? t('common.error') : t('common.notice'));
      els.message.textContent = next.opts.message;
      els.message.classList.toggle('hidden', !next.opts.message);
      els.message.classList.toggle('is-error', next.opts.tone === 'error');
      els.input.classList.add('hidden');
      els.btnCancel.classList.add('hidden');
      els.btnConfirm.className = 'btn btn-primary';
      els.btnConfirm.textContent = next.opts.okLabel ?? t('common.ok');
    } else if (next.kind === 'confirm') {
      els.title.textContent = next.opts.title ?? t('common.confirm');
      els.message.textContent = next.opts.message;
      els.message.classList.toggle('hidden', !next.opts.message);
      els.input.classList.add('hidden');
      els.btnCancel.classList.remove('hidden');
      els.btnCancel.textContent = next.opts.cancelLabel ?? t('common.cancel');
      els.btnConfirm.className = next.opts.danger ? 'btn btn-danger' : 'btn btn-primary';
      els.btnConfirm.textContent = next.opts.confirmLabel ?? t('common.ok');
    } else {
      els.title.textContent = next.opts.title ?? t('common.input');
      const msg = next.opts.message ?? '';
      els.message.textContent = msg;
      els.message.classList.toggle('hidden', !msg);
      els.input.classList.remove('hidden');
      els.input.value = next.opts.defaultValue ?? '';
      els.input.placeholder = next.opts.placeholder ?? '';
      if (next.opts.maxLength !== undefined) {
        els.input.setAttribute?.('maxlength', String(next.opts.maxLength));
      } else {
        els.input.removeAttribute?.('maxlength');
      }
      els.btnCancel.classList.remove('hidden');
      els.btnCancel.textContent = next.opts.cancelLabel ?? t('common.cancel');
      els.btnConfirm.className = 'btn btn-primary';
      els.btnConfirm.textContent = next.opts.confirmLabel ?? t('common.ok');
    }

    els.modal.classList.remove('hidden');
    if (wasClosed) {
      this.onVisibilityChanged?.();
    }

    if (next.kind === 'prompt') {
      els.input.focus?.();
      els.input.select?.();
    } else if (next.kind === 'confirm' && next.opts.danger) {
      els.btnCancel.focus?.();
    } else {
      els.btnConfirm.focus?.();
    }
  }

  private confirmActive(): void {
    if (!this.active || !this.els) return;
    const current = this.active;
    const inputValue = this.els.input.value;
    this.finishActive(() => {
      if (current.kind === 'alert') current.resolve();
      else if (current.kind === 'confirm') current.resolve(true);
      else current.resolve(inputValue);
    });
  }

  private finishActive(resolveFn: () => void): void {
    this.active = null;
    resolveFn();
    this.showNext();
  }
}

export const appDialog = new AppDialog();
