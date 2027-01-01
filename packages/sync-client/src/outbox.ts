import type { SyncOperation } from '@doctoroncall/contracts';

/**
 * Durable outbox abstraction (FR-SYNC-02). The in-memory implementation keeps the
 * core logic testable in Node; the React Native adapter backs it with SQLite so
 * pending operations survive app restarts and device reboots.
 */
export interface OutboxStorage {
  load(): readonly SyncOperation[];
  save(operations: readonly SyncOperation[]): void;
}

export class InMemoryOutboxStorage implements OutboxStorage {
  private operations: SyncOperation[];

  constructor(initial: readonly SyncOperation[] = []) {
    this.operations = [...initial];
  }

  load(): readonly SyncOperation[] {
    return [...this.operations];
  }

  save(operations: readonly SyncOperation[]): void {
    this.operations = [...operations];
  }
}

export class Outbox {
  private readonly storage: OutboxStorage;
  private operations: SyncOperation[];

  constructor(storage: OutboxStorage = new InMemoryOutboxStorage()) {
    this.storage = storage;
    this.operations = [...storage.load()];
  }

  get size(): number {
    return this.operations.length;
  }

  /** Idempotent enqueue by opId: re-queueing the same operation is a no-op. */
  enqueue(operation: SyncOperation): boolean {
    if (this.operations.some((op) => op.opId === operation.opId)) {
      return false;
    }
    this.operations.push(operation);
    this.persist();
    return true;
  }

  pending(): SyncOperation[] {
    return [...this.operations];
  }

  peekBatch(limit: number): SyncOperation[] {
    return this.operations.slice(0, Math.max(0, limit));
  }

  remove(opIds: Iterable<string>): number {
    const ids = new Set(opIds);
    const before = this.operations.length;
    this.operations = this.operations.filter((op) => !ids.has(op.opId));
    const removed = before - this.operations.length;
    if (removed > 0) this.persist();
    return removed;
  }

  clear(): void {
    this.operations = [];
    this.persist();
  }

  private persist(): void {
    this.storage.save(this.operations);
  }
}
