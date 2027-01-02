import type { CryptoResult } from "../crypto/types";
export const channels = ["WORK", "CHAT", "FINANCE"] as const;
export type Channel = typeof channels[number];
export type DeviceCert = { device_id: string; user_id: string; username: string; admin: boolean; managed: boolean; mls_key: string; auth_key: string; issued_at: number; expires_at: number };
export type Payload = { type: "task.details"; taskId: string; channel: "WORK"; messageId: string; title: string; description: string }
  | { type: "chat.message"; taskId: string; channel: "CHAT"; messageId: string; text: string; replyTo: string | null; attachment?: AttachmentMetadata; mentions?: string[] }
  /** Conversation events reference an earlier chat.message; they are appended, never rewrite history. */
  | { type: "chat.edit"; taskId: string; channel: "CHAT"; messageId: string; targetMessageId: string; text: string }
  | { type: "chat.delete"; taskId: string; channel: "CHAT"; messageId: string; targetMessageId: string }
  | { type: "chat.pin"; taskId: string; channel: "CHAT"; messageId: string; targetMessageId: string; pinned: boolean }
  | { type: "chat.read"; taskId: string; channel: "CHAT"; messageId: string; targetMessageId: string }
  | { type: "task.decision"; taskId: string; channel: "WORK"; messageId: string; phase: number; expectedRevision: number; reason: string }
  | { type: "obstacle.details"; taskId: string; channel: "WORK"; messageId: string; obstacleId: string; description: string; severity: number; followUpAt: string | null; responsibleId: string | null }
  | { type: "obstacle.resolution"; taskId: string; channel: "WORK"; messageId: string; obstacleId: string; expectedRevision: number; resolution: string }
  | { type: "expense.details"; taskId: string; channel: "FINANCE"; messageId: string; expenseId: string; amount: string; currency: string; beneficiary: string }
  | { type: "expense.invoice"; taskId: string; channel: "FINANCE"; messageId: string; expenseId: string; attachment: AttachmentMetadata }
  | { type: "expense.decision"; taskId: string; channel: "FINANCE"; messageId: string; expenseId: string; expectedRevision: number; state: string; reason: string }
  /** Device delivery receipt (shared with Android DeliveryRules). Means "decrypted and stored on an authorised device", never "read". */
  | { type: "message.receipt"; taskId: string; channel: Channel; messageId: string; targetMessageId: string; targetSenderDevice: string; recipientDevice: string; recipientUser: string };
export type AttachmentMetadata = { id: string; name: string; mime: string; size: number; key: string };
export type Outbox = { id: string; kind: "http" | "membership" | "packet" | "task" | "attachment"; operation?: "credential-renewal"; path: string; method: "POST" | "PUT"; body: Record<string, unknown>; taskId?: string; channel?: Channel; status: "prepared" | "uncertain" | "accepted" | "rejected"; error?: string };
export type Packet = { id: string; messageId: string; epoch: number; sequence: number; ciphertextBase64: string; senderDevice: string };
export type TransportPacket = Packet & { createdAt?: string };
export type Commit = { id: string; baseEpoch: number; epoch: number; commit: string; devices: string[]; writers: string[]; senderDevice: string };
/** `at` is display-only time: the server-observed packet time (not MLS-authenticated) or local compose time for own messages. */
export type Message = { payload: Payload; senderDevice: string; senderUserId: string; sequence: number | null; status: "pending" | "uncertain" | "sent" | "received" | "rejected"; ciphertext: string; epoch: number; at?: string };
export type Group = { blob: string; epoch: number; joinEpoch: number; cursor: number; members: string[]; pending?: string; removed?: boolean; blocked?: { packet: Packet; reason: string }; quarantined?: number };
export type VerifiedMember = { device_id: string; user_id: string; username: string; admin: boolean; managed: boolean };
export type DurableState = { version: 1; revision: number; identity?: string; mlsPublicKey?: string; credential?: string; authority?: { secret: string; publicKey: string }; pin?: { publicKey: string; fingerprint: string }; revocationSequence: number; revoked: string[]; groups: Record<string, Group>; outbox: Record<string, Outbox>; inbox: Record<string, Packet>; messages: Record<string, Message>; claims: Record<string, string>; backupCodes?: string[]; archives?: Record<string, import("../crypto/clientBackup").HistoricalArchive>; files: Record<string, { metadata: AttachmentMetadata; epoch: number; plaintextHash: string }> };
export type CryptoStatus = { mlsPublicKey: string | null; verificationCode: string | null; credentialExpiresAt: number | null; enrolled: boolean; revoked: boolean; keyPackagesPublished: number; pinnedPublicKey: string | null; fingerprint: string | null; primaryPublicKey: string | null; primaryFingerprint?: string | null; revocationSequence: number; revokedDevices: string[]; pending: Outbox[] };
export type OperationalCommand = { op: "status" }
  | { op: "voice.encode"; samples: ArrayBuffer; sampleRate: number }
  | { op: "claim.id"; taskId: string; channel: Channel; deviceId: string }
  | { op: "authority.create" }
  | { op: "authority.signDevice"; cert: DeviceCert }
  | { op: "enrollment.code"; mlsPublicKey: string; authPublicKey: string }
  | { op: "authority.revocations"; sequence: number; revoked: string[] }
  | { op: "authority.signRevocations"; sequence: number; revoked: string[] }
  | { op: "backupCodes.save"; codes: string[] }
  | { op: "backupCodes.read" | "backupCodes.clear" }
  | { op: "trust.pin"; publicKey: string; fingerprint: string }
  | { op: "identity.prepare" }
  | { op: "identity.enroll"; credential: string; publicKey: string; signedRevocations: string | null; revocationSequence: number; authPublicKey: string }
  | { op: "identity.keyPackages" }
  | { op: "identity.syncRevocations"; publicKey: string; signedRevocations: string | null; revocationSequence: number }
  | { op: "http.stage"; id: string; path: string; body: Record<string, unknown>; method?: "POST" | "PUT" }
  | { op: "http.confirm"; id: string; result: unknown }
  | { op: "http.uncertain"; id: string }
  | { op: "task.prepare"; id: string; title: string; description: string; priority: number; dueAt: string }
  | { op: "group.join"; taskId: string; channel: Channel; welcome: string; epoch: number }
  | { op: "group.commit"; taskId: string; channel: Channel; add: string[]; remove: string[]; devices: string[]; writers: string[] }
  | { op: "group.renewCredential"; taskId: string; channel: Channel; credential: string; devices: string[]; writers: string[] }
  | { op: "group.receiveCommit"; taskId: string; channel: Channel; commit: Commit }
  | { op: "packet.prepare"; payload: Payload; expenseRevision?: number }
  | { op: "packet.receive"; taskId: string; channel: Channel; packet: TransportPacket }
  | { op: "packet.quarantine"; taskId: string; channel: Channel; sequence: number }
  | { op: "group.read"; taskId: string; channel: Channel }
  | { op: "attachment.seal"; taskId: string; channel: Channel; id: string; name: string; bytes: ArrayBuffer; expenseId?: string }
  | { op: "attachment.open"; taskId: string; channel: Channel; metadata: AttachmentMetadata; bytes: ArrayBuffer };
export type RustDispatch = (request: Record<string, unknown>) => CryptoResult;
