import { encodeCommand } from "./protocol";
import type { CryptoCommand, CryptoProvider, CryptoResult, CryptoSmoke, WorkerMessage, WorkerResponse } from "./types";
import { validateScope } from "./vault";
import { trustedWorkerScriptURL } from "./trustedWorker";
import { CryptoOperationError } from "./errors";
export class WorkerCrypto implements CryptoProvider {
  private worker: Worker | null;
  private nextId = 0;
  private tail: Promise<unknown> = Promise.resolve();
  private pending: { id: number; resolve: (value: unknown) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> } | null = null;
  constructor() {
    this.worker = new Worker(trustedWorkerScriptURL() as unknown as string, { type: "module", name: "gov-task-crypto" });
    this.worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
      const pending = this.pending;
      if (!pending || event.data.id !== pending.id) return;
      clearTimeout(pending.timer); this.pending = null;
      if (event.data.ok) pending.resolve(event.data.result); else pending.reject(new CryptoOperationError(event.data.error));
    };
    this.worker.onerror = () => this.close();
    this.worker.onmessageerror = () => this.close();
  }
  private request(message: WorkerMessage, transfer: Transferable[] = []): Promise<unknown> {
    const result = this.tail.then(() => this.transport(message, transfer));
    // Queue completion, not the previous response (which may contain a one-time
    // recovery key or explicitly opened plaintext).
    this.tail = result.then(() => undefined, () => undefined); return result;
  }
  private transport(message: WorkerMessage, transfer: Transferable[]): Promise<unknown> {
    if (!this.worker) return Promise.reject(new Error("Crypto worker closed"));
    if (this.pending) return Promise.reject(new Error("Crypto worker busy"));
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.close(), 60000);
      this.pending = { id, resolve, reject, timer };
      try { this.worker!.postMessage({ ...message, id }, transfer); } catch { this.close(); }
    });
  }
  async initialize(scope: string): Promise<void> { validateScope(scope); await this.request({ kind: "initialize", scope }); }
  async initializeSmoke(): Promise<void> { await this.request({ kind: "initializeSmoke" }); }
  async call(command: CryptoCommand): Promise<CryptoResult> { encodeCommand(command); return await this.request({ kind: "call", command }) as CryptoResult; }
  async smoke(): Promise<CryptoSmoke> { return await this.request({ kind: "smoke" }) as CryptoSmoke; }
  async operational<T = unknown>(command: import("../e2ee/types").OperationalCommand): Promise<T> { return await this.request({ kind: "operational", command }, "bytes" in command ? [command.bytes] : "samples" in command ? [command.samples] : []) as T; }
  async backup<T = unknown>(command: import("./types").ClientBackupCommand): Promise<T> { return await this.request({ kind: "backup", command }, "bytes" in command ? [command.bytes] : []) as T; }
  close() {
    this.worker?.terminate(); this.worker = null;
    if (this.pending) { clearTimeout(this.pending.timer); this.pending.reject(new Error("Crypto worker stopped; retry requires reinitialization, no automatic replay")); this.pending = null; }
  }
}
