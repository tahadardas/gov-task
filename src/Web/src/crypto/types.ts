/** The existing Rust api.rs JSON surface. Binary strings are real encoded bytes, not encryption. */
export type Base64 = string;
type IdentityInput = { identity: Base64 };
type GroupInput = IdentityInput & { group_id: string; group: Base64 };
export type CryptoCommand =
  | { op: "identity.create" }
  | ({ op: "identity.info" } & IdentityInput)
  | ({ op: "identity.enroll"; credential: Base64; authority: Base64 } & IdentityInput)
  | ({ op: "identity.revocations"; signed: Base64 } & IdentityInput)
  | ({ op: "identity.key_packages"; count: number } & IdentityInput)
  | ({ op: "group.create"; group_id: string } & IdentityInput)
  | ({ op: "group.commit"; add: Base64[]; remove: string[] } & GroupInput)
  | ({ op: "group.merge" | "group.discard" | "group.members" } & GroupInput)
  | ({ op: "group.renew_credential"; credential: Base64 } & GroupInput)
  | ({ op: "group.join"; group_id: string; welcome: Base64 } & IdentityInput)
  | ({ op: "group.encrypt"; plaintext: Base64; aad: Base64 } & GroupInput)
  | ({ op: "group.process"; message: Base64; expected_aad: Base64 } & GroupInput)
  | { op: "local.seal" | "local.open"; aad: string; data: Base64 };
export type CryptoResult = { ok: true; [field: string]: unknown };
export type CryptoSmoke = { wasm: true; identityCreated: true; localRoundTrip: true; restricted: false };
export interface CryptoProvider {
  initialize(scope: string): Promise<void>;
  initializeSmoke(): Promise<void>;
  call(command: CryptoCommand): Promise<CryptoResult>;
  smoke(): Promise<CryptoSmoke>;
  operational<T = unknown>(command: import("../e2ee/types").OperationalCommand): Promise<T>;
  backup<T = unknown>(command: ClientBackupCommand): Promise<T>;
  close(): void;
}
export type ClientBackupCommand = { op: "backup.export"; stepUp: import("./backupStepUp").BackupStepUp; includeAuthority: boolean }
  | { op: "backup.import"; stepUp: import("./backupStepUp").BackupStepUp; bytes: ArrayBuffer; recoveryKey: string; restoreAuthority: boolean }
  | { op: "backup.history" }
  | { op: "backup.file"; archiveId: string; fileId: string };
export type HistoricalItem = { id: string; type: string; taskId: string; channel: string; text: string; attachment?: { id: string; name: string; mime: string; size: number; available: boolean } };
export type HistoricalView = { archiveId: string; oldDeviceId: string; createdAt: string; items: HistoricalItem[] }[];
export type WorkerMessage = { kind: "initialize"; scope: string } | { kind: "initializeSmoke" } | { kind: "call"; command: CryptoCommand } | { kind: "smoke" } | { kind: "operational"; command: import("../e2ee/types").OperationalCommand } | { kind: "backup"; command: ClientBackupCommand };
export type WorkerRequest = { id: number } & WorkerMessage;
export type WorkerResponse = { id: number; ok: true; result: unknown } | { id: number; ok: false; error: string };
