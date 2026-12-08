/**
 * Command system: every edit is a Command with do/undo operating on a typed context.
 * Memory-efficient: stores only the delta each command needs (no whole-scene snapshots).
 * Transactions group commands into a single undo step.
 */
export interface Command<Ctx> {
  readonly label: string;
  do(ctx: Ctx): void;
  undo(ctx: Ctx): void;
  /** Optionally merge consecutive edits (e.g. drag) into one entry. Return true if merged. */
  mergeWith?(next: Command<Ctx>): boolean;
}

export class CompositeCommand<Ctx> implements Command<Ctx> {
  constructor(public readonly label: string, private readonly children: Command<Ctx>[]) {}
  do(ctx: Ctx): void { for (const c of this.children) c.do(ctx); }
  undo(ctx: Ctx): void { for (let i = this.children.length - 1; i >= 0; i--) this.children[i]!.undo(ctx); }
  get size(): number { return this.children.length; }
}

export class CommandManager<Ctx> {
  private undoStack: Command<Ctx>[] = [];
  private redoStack: Command<Ctx>[] = [];
  private tx: { label: string; cmds: Command<Ctx>[] } | null = null;
  private listeners = new Set<() => void>();
  constructor(private readonly ctx: Ctx, private readonly limit = 500) {}

  execute(cmd: Command<Ctx>): void {
    cmd.do(this.ctx);
    if (this.tx) { this.tx.cmds.push(cmd); return; }
    this.push(cmd);
  }
  private push(cmd: Command<Ctx>): void {
    const top = this.undoStack[this.undoStack.length - 1];
    if (!(top && top.mergeWith?.(cmd))) this.undoStack.push(cmd);
    if (this.undoStack.length > this.limit) this.undoStack.shift();
    this.redoStack = [];
    this.emit();
  }
  beginTransaction(label: string): void {
    if (this.tx) throw new Error('Transaction already open');
    this.tx = { label, cmds: [] };
  }
  commitTransaction(): void {
    if (!this.tx) throw new Error('No open transaction');
    const { label, cmds } = this.tx;
    this.tx = null;
    if (cmds.length === 1) this.push(cmds[0]!);
    else if (cmds.length > 1) this.push(new CompositeCommand(label, cmds));
  }
  /** Revert everything done inside the open transaction. */
  rollbackTransaction(): void {
    if (!this.tx) return;
    const { cmds } = this.tx;
    this.tx = null;
    for (let i = cmds.length - 1; i >= 0; i--) cmds[i]!.undo(this.ctx);
  }
  transaction<T>(label: string, fn: () => T): T {
    this.beginTransaction(label);
    try { const r = fn(); this.commitTransaction(); return r; }
    catch (e) { this.rollbackTransaction(); throw e; }
  }
  undo(): boolean {
    const c = this.undoStack.pop();
    if (!c) return false;
    c.undo(this.ctx); this.redoStack.push(c); this.emit(); return true;
  }
  redo(): boolean {
    const c = this.redoStack.pop();
    if (!c) return false;
    c.do(this.ctx); this.undoStack.push(c); this.emit(); return true;
  }
  get canUndo(): boolean { return this.undoStack.length > 0; }
  get canRedo(): boolean { return this.redoStack.length > 0; }
  get history(): string[] { return this.undoStack.map((c) => c.label); }
  clear(): void { this.undoStack = []; this.redoStack = []; this.emit(); }
  subscribe(fn: () => void): () => void { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  private emit(): void { this.listeners.forEach((l) => l()); }
}
