import { SyncClient, type SyncTransport } from '../client.js';
import { createOperation } from '../operations.js';
import { LocalMirror } from './local-mirror.js';

/**
 * Multi-device scenario harness (PRD 10.7). Devices queue operations offline with
 * optimistic local applies, sync at generated points, and must converge with the
 * server once connectivity returns - regardless of interleaving.
 */

export interface SimCommand {
  readonly entity: number;
  readonly kind: 'create' | 'update' | 'delete';
  readonly name: string;
  readonly syncAfter: boolean;
}

export interface SimDeviceOptions {
  readonly pullBatchSize?: number;
  readonly pushBatchSize?: number;
}

export class SimDevice {
  readonly mirror = new LocalMirror();
  readonly client: SyncClient;
  readonly cursorHistory: number[] = [];
  private opCounter = 0;
  private readonly deviceId: string;
  /** Per-device hex namespace so simulated op ids never collide across devices. */
  private readonly idNamespace: string;

  constructor(deviceId: string, transport: SyncTransport, options: SimDeviceOptions = {}) {
    this.deviceId = deviceId;
    const sum = [...deviceId].reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
    this.idNamespace = (sum % 16).toString(16);
    this.client = new SyncClient({
      deviceId,
      transport,
      applier: this.mirror,
      ...(options.pullBatchSize !== undefined ? { pullBatchSize: options.pullBatchSize } : {}),
      ...(options.pushBatchSize !== undefined ? { pushBatchSize: options.pushBatchSize } : {}),
    });
  }

  async execute(command: SimCommand): Promise<void> {
    const entityType = 'patient' as const;
    const entityId = `pat_${command.entity}`;
    const known = this.mirror.get(entityType, entityId);
    if (known?.deleted === true) return; // already deleted locally; nothing sensible to do

    let kind = command.kind;
    if (known === undefined) kind = 'create';
    else if (kind === 'create') kind = 'update';

    const payload =
      kind === 'delete'
        ? {}
        : kind === 'create'
          ? { fullName: command.name, phone: '+2348033456789' }
          : { fullName: command.name };

    const operation = createOperation(
      {
        deviceId: this.deviceId,
        entityType,
        entityId,
        op: kind,
        baseVersion: known?.version ?? 0,
        payload,
        clientTimestamp: '2026-12-20T09:15:00.000Z',
      },
      () => {
        this.opCounter += 1;
        return `018f3c9e-7a1b-7c2d-8e3f-${this.idNamespace}${String(this.opCounter).padStart(11, '0')}`;
      },
    );
    this.client.queueOperation(operation);
    this.mirror.applyLocalOperation(operation);

    if (command.syncAfter) {
      await this.syncNow();
    }
  }

  async syncNow(): Promise<void> {
    await this.client.syncNow();
    this.cursorHistory.push(this.client.getCursor());
  }

  getCursor(): number {
    return this.client.getCursor();
  }
}

export function createSimDevices(transport: SyncTransport): [SimDevice, SimDevice] {
  return [new SimDevice('dev_a', transport), new SimDevice('dev_b', transport)];
}

export async function runScenario(
  devices: readonly [SimDevice, SimDevice],
  commandsA: readonly SimCommand[],
  commandsB: readonly SimCommand[],
): Promise<void> {
  const [a, b] = devices;
  const rounds = Math.max(commandsA.length, commandsB.length);
  for (let i = 0; i < rounds; i++) {
    const commandA = commandsA[i];
    if (commandA !== undefined) await a.execute(commandA);
    const commandB = commandsB[i];
    if (commandB !== undefined) await b.execute(commandB);
  }
  // Connectivity restored: repeated rounds until both devices pull everything.
  for (let round = 0; round < 3; round++) {
    await a.syncNow();
    await b.syncNow();
  }
}
