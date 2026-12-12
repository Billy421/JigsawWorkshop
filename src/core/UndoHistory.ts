export class UndoHistory<T> {
  private readonly _undoStack: T[] = [];
  private readonly _redoStack: T[] = [];
  private readonly _maxEntries: number;

  constructor(maxEntries = 1000) {
    this._maxEntries = Math.max(1, maxEntries);
  }

  public get canUndo(): boolean {
    return this._undoStack.length > 0;
  }

  public get canRedo(): boolean {
    return this._redoStack.length > 0;
  }

  public get undoCount(): number {
    return this._undoStack.length;
  }

  public get redoCount(): number {
    return this._redoStack.length;
  }

  public push(beforeState: T): void {
    this._undoStack.push(beforeState);
    if (this._undoStack.length > this._maxEntries) {
      this._undoStack.shift();
    }
    this._redoStack.length = 0;
  }

  public undo(currentState: T): T | null {
    if (this._undoStack.length === 0) return null;
    const prev = this._undoStack.pop()!;
    this._redoStack.push(currentState);
    if (this._redoStack.length > this._maxEntries) {
      this._redoStack.shift();
    }
    return prev;
  }

  public redo(currentState: T): T | null {
    if (this._redoStack.length === 0) return null;
    const next = this._redoStack.pop()!;
    this._undoStack.push(currentState);
    if (this._undoStack.length > this._maxEntries) {
      this._undoStack.shift();
    }
    return next;
  }

  public clear(): void {
    this._undoStack.length = 0;
    this._redoStack.length = 0;
  }
}
