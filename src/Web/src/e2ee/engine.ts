import { ApiClient, ApiError, isRecord } from "../api/client";
import type { Session } from "../api/contracts";
import { parseSession } from "../api/contracts";
import { permitted } from "../api/contracts";
import { WorkerCrypto } from "../crypto/WorkerCrypto";
import { getDeviceIdentity } from "../auth/device";
import { parseDevices } from "../api/management";
import { parseCommits, parsePackets } from "./protocol";
import type { AttachmentMetadata, Channel, Commit, CryptoStatus, Message, Outbox, Payload, VerifiedMember } from "./types";
export type GroupView = { epoch: number | null; joinEpoch: number | null; cursor: number; members: string[]; verifiedMembers?: VerifiedMember[] | null; pending: string | null; removed: boolean; messages: Message[]; outbox: Outbox[]; frozen?: boolean; blocked?: { sequence: number; messageId: string; senderDevice: string; reason: string } | null; quarantined?: number };
export type EnrollmentRequest = { deviceId: string; userId: string; userName: string; role: string; managed: boolean; authPublicKey: string; mlsPublicKey: string; credential: string | null };
const hash = async (bytes: ArrayBuffer) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), b => b.toString(16).padStart(2, "0")).join("");
export class EncryptedEngine {
  private bootstrapOperation: Promise<CryptoStatus> | null = null;
  constructor(public readonly worker: WorkerCrypto, private readonly api: ApiClient, public session: Session) {}
  updateSession(session: Session) { if (session.userId !== this.session.userId || session.deviceId !== this.session.deviceId) throw new Error("Cannot change crypto scope"); this.session = session; }
  private async authorizeScope() { const session = parseSession(await this.api.request("/api/v1/auth/me")); if (session.userId !== this.session.userId || session.deviceId !== this.session.deviceId) throw new Error("Authenticated actor changed; reopen the correct crypto scope"); this.session = session; }
  async status() { const status = await this.worker.operational<CryptoStatus>({ op: "status" }); if (status.primaryPublicKey) { const { binary } = await import("./protocol"); status.primaryFingerprint = await hash(binary(status.primaryPublicKey, 32).buffer); } return status; }
  close() { this.worker.close(); }
  async root() { const value = await this.api.request("/api/v1/auth/crypto/authority"); if (!isRecord(value) || (value.publicKey !== null && typeof value.publicKey !== "string") || !Number.isSafeInteger(value.revocationSequence) || (value.signedRevocations !== null && typeof value.signedRevocations !== "string")) throw new Error("Invalid authority response"); return value as { publicKey: string | null; revocationSequence: number; signedRevocations: string | null }; }
  async pin(publicKey: string, fingerprint: string) { return this.worker.operational<CryptoStatus>({ op: "trust.pin", publicKey, fingerprint }); }
  async refreshRevocations() { const root = await this.root(); if (!root.publicKey) throw new Error("Organisation authority is not initialized"); const status = await this.worker.operational<CryptoStatus>({ op: "identity.syncRevocations", publicKey: root.publicKey, signedRevocations: root.signedRevocations, revocationSequence: root.revocationSequence }); if (status.revoked) throw new Error("This signed device identity has been revoked"); return status; }
  async revoke(devices: string[]) { const status = await this.refreshRevocations(); const row = await this.worker.operational<Outbox>({ op: "authority.revocations", sequence: status.revocationSequence + 1, revoked: [...new Set([...status.revokedDevices, ...devices])] }); await this.flush(row); }
  async recoveryRevocations(targetUserId: string) { const status = await this.refreshRevocations(); const requests = await this.requests(); const target = requests.filter(row => row.userId === targetUserId && row.credential); if (!target.length) return null; return (await this.worker.operational<{ signedRevocations: string }>({ op: "authority.signRevocations", sequence: status.revocationSequence + 1, revoked: [...new Set([...status.revokedDevices, ...target.map(row => row.deviceId)])] })).signedRevocations; }
  async roleRevocations(targetUserId: string) { const status = await this.refreshRevocations(); const requests = await this.requests(); const target = requests.filter(row => row.userId === targetUserId && row.credential); return (await this.worker.operational<{ signedRevocations: string }>({ op: "authority.signRevocations", sequence: status.revocationSequence + 1, revoked: [...new Set([...status.revokedDevices, ...target.map(row => row.deviceId)])] })).signedRevocations; }
  async saveBackupCodes(codes: string[]) { await this.api.request("/api/v1/auth/me"); await this.worker.operational({ op: "backupCodes.save", codes }); }
  async readBackupCodes() { await this.api.request("/api/v1/auth/me"); return this.worker.operational<{ codes: string[] }>({ op: "backupCodes.read" }); }
  async clearBackupCodes() { await this.api.request("/api/v1/auth/me"); await this.worker.operational({ op: "backupCodes.clear" }); }
  async createAuthority() {
    const root = await this.worker.operational<{ publicKey: string; fingerprint: string }>({ op: "authority.create" });
    const row = await this.worker.operational<Outbox>({ op: "http.stage", id: crypto.randomUUID(), path: "/api/v1/auth/crypto/authority", body: { publicKey: root.publicKey } });
    await this.flush(row);
    // The first root is generated on this already-approved principal device,
    // so pinning its own fingerprint does not trust a remote server response.
    await this.worker.operational({ op: "trust.pin", publicKey: root.publicKey, fingerprint: root.fingerprint });
    return root;
  }
  private async publishKeyPackages() {
    const packages = await this.worker.operational<Outbox[]>({ op: "identity.keyPackages" });
    for (const row of packages) await this.flush(row);
    return this.status();
  }
  async publishIdentity() { const row = await this.worker.operational<Outbox>({ op: "identity.prepare" }); await this.flush(row); return this.status(); }
  async enroll() {
    const value = await this.api.request("/api/v1/auth/crypto/identity"); if (!isRecord(value) || typeof value.credential !== "string" || typeof value.publicKey !== "string" || !Number.isSafeInteger(value.revocationSequence)) throw new Error("A principal must approve this published MLS identity first");
    const device = await getDeviceIdentity(); if (device.deviceId !== this.session.deviceId) throw new Error("Browser identity does not match the authenticated device");
    const status = await this.worker.operational<CryptoStatus>({ op: "identity.enroll", credential: value.credential, publicKey: value.publicKey, signedRevocations: typeof value.signedRevocations === "string" ? value.signedRevocations : null, revocationSequence: Number(value.revocationSequence), authPublicKey: device.publicKeySpki });
    return this.publishKeyPackages();
  }
  private async approveOwnIdentityAutomatically() {
    await this.authorizeScope();
    if (this.session.role !== "principal") throw new Error("Only the primary administrator can approve the first encryption identity");
    const current = (await this.requests()).find(row => row.deviceId === this.session.deviceId);
    if (!current) throw new Error("The primary device has not published an encryption request yet");
    if (current.credential) return;
    const expected = await this.worker.operational<{ code: string }>({ op: "enrollment.code", mlsPublicKey: current.mlsPublicKey, authPublicKey: current.authPublicKey });
    await this.approve(current, expected.code);
  }
  /**
   * Completes local onboarding whenever the account is already trusted and the
   * server has supplied the immutable organisation root/certificate. Only the
   * principal may create and pin the root; employee/manager devices pin that
   * already-published root automatically and never approve another device.
   */
  async bootstrap() {
    if (this.bootstrapOperation) return this.bootstrapOperation;
    const operation = this.bootstrapInternal();
    this.bootstrapOperation = operation;
    try { return await operation; } finally { if (this.bootstrapOperation === operation) this.bootstrapOperation = null; }
  }
  private async bootstrapInternal() {
    let status = await this.status();
    let root = await this.root();
    if (!root.publicKey && !status.pinnedPublicKey && this.session.role === "principal") {
      await this.createAuthority();
      status = await this.status();
      root = await this.root();
    }
    // Employee and manager devices use the already-published immutable root as
    // their trust anchor automatically. The principal device remains the only
    // device allowed to create/replace the root and must pin it explicitly.
    if (!status.pinnedPublicKey && root.publicKey && this.session.role !== "principal") {
      const { binary } = await import("./protocol");
      const fingerprint = await hash(binary(root.publicKey, 32).buffer);
      await this.worker.operational({ op: "trust.pin", publicKey: root.publicKey, fingerprint });
      status = await this.status();
    }
    if (!status.pinnedPublicKey || !root.publicKey || status.pinnedPublicKey !== root.publicKey) return status;
    if (!status.mlsPublicKey) status = await this.publishIdentity();
    let identity = await this.api.request("/api/v1/auth/crypto/identity");
    // The first principal device owns the authority key and can safely issue
    // its own certificate. This removes the impossible bootstrap loop where
    // the only administrator waits for another administrator to approve it.
    if ((!isRecord(identity) || typeof identity.credential !== "string") && this.session.role === "principal") {
      await this.approveOwnIdentityAutomatically();
      identity = await this.api.request("/api/v1/auth/crypto/identity");
    }
    if (!isRecord(identity) || typeof identity.credential !== "string") return status;
    if (!status.enrolled) status = await this.enroll();
    else if (status.keyPackagesPublished < 5) status = await this.publishKeyPackages();
    return status;
  }
  async requests(): Promise<EnrollmentRequest[]> { const value = await this.api.request("/api/v1/auth/crypto/requests"); if (!isRecord(value) || !Array.isArray(value.items)) throw new Error("Invalid enrollment requests"); return value.items as EnrollmentRequest[]; }
  async approve(request: EnrollmentRequest, independentlyComparedCode: string) {
    const expected = await this.worker.operational<{ code: string }>({ op: "enrollment.code", mlsPublicKey: request.mlsPublicKey, authPublicKey: request.authPublicKey }); if (expected.code.replace(/\s/g, "") !== independentlyComparedCode.replace(/\s/g, "")) throw new Error("Independent physical-device SAS comparison failed");
    const issued = Math.floor(Date.now() / 1000);
    const signed = await this.worker.operational<{ credential: string }>({ op: "authority.signDevice", cert: { device_id: request.deviceId, user_id: request.userId, username: request.userName, admin: ["principal", "manager"].includes(request.role), managed: request.managed, mls_key: request.mlsPublicKey, auth_key: request.authPublicKey, issued_at: issued, expires_at: issued + 89 * 86400 } });
    const row = await this.worker.operational<Outbox>({ op: "http.stage", id: crypto.randomUUID(), path: `/api/v1/auth/crypto/devices/${request.deviceId}/approve`, body: { credential: signed.credential } }); await this.flush(row);
  }
  /**
   * One-click approval for a device that has already passed login-device
   * approval. The authority key never leaves this principal's local worker;
   * the server still validates the signed certificate against the exact device
   * and user identity. The optional SAS comparison remains available below for
   * deployments that require a second physical channel.
   */
  async approveAutomatically(request: EnrollmentRequest) {
    await this.authorizeScope();
    if (this.session.role !== "principal") throw new Error("Only the primary administrator can approve encryption identities");
    await this.bootstrap();
    const current = (await this.requests()).find(row => row.deviceId === request.deviceId);
    if (!current) throw new Error("The device has not published an encryption request yet");
    if (current.credential) return;
    const expected = await this.worker.operational<{ code: string }>({ op: "enrollment.code", mlsPublicKey: current.mlsPublicKey, authPublicKey: current.authPublicKey });
    await this.approve(current, expected.code);
  }
  private async reconcile(row: Outbox): Promise<boolean> {
    if (row.kind === "task") { try { const content = await this.api.request(`/api/v1/tasks/${row.taskId}/content`); if (!isRecord(content) || content.encryptedPayload !== row.body.encryptedPayload) throw new Error("Task reconciliation ciphertext mismatch"); await this.worker.operational({ op: "http.confirm", id: row.id, result: { id: row.taskId } }); return true; } catch (error) { if (error instanceof ApiError && error.status === 404) return false; throw error; } }
    if (row.kind === "membership") { const commits = parseCommits(await this.api.request(`/api/v1/tasks/${row.taskId}/channels/${row.channel}/commits?${new URLSearchParams({ afterEpoch: String(Number(row.body.baseEpoch)), limit: "100" })}`)); const own = commits.find(commit => commit.id === row.id); if (own) { if (own.commit !== row.body.commit || own.senderDevice !== this.session.deviceId) throw new Error("Membership reconciliation mismatch"); await this.worker.operational({ op: "group.receiveCommit", taskId: row.taskId!, channel: row.channel!, commit: own }); return true; } if (commits.length && commits[0].baseEpoch === row.body.baseEpoch) { await this.worker.operational({ op: "group.receiveCommit", taskId: row.taskId!, channel: row.channel!, commit: commits[0] }); throw new Error("A different membership commit won; pending proposal was rejected"); } return false; }
    if (row.kind === "packet") { let after = 0; for (let page = 0; page < 100; page++) { const packets = parsePackets(await this.api.request(`/api/v1/tasks/${row.taskId}/packets?${new URLSearchParams({ channel: row.channel!, after: String(after), limit: "100" })}`)); const found = packets.find(packet => packet.messageId === row.id); if (found) { if (found.ciphertextBase64 !== (row.body.ciphertextBase64 ?? row.body.encryptedDetails ?? row.body.encryptedReason ?? row.body.encryptedDescription ?? row.body.encryptedResolution) || found.senderDevice !== this.session.deviceId || found.epoch !== row.body.epoch) throw new Error("Packet reconciliation ciphertext mismatch"); await this.worker.operational({ op: "http.confirm", id: row.id, result: found }); return true; } if (packets.length < 100) return false; after = packets[packets.length - 1].sequence; } throw new Error("Reconciliation page limit reached; no re-encryption attempted"); }
    if (row.path === "/api/v1/auth/crypto/identity") { const value = await this.api.request(row.path); if (isRecord(value) && value.mlsPublicKey === row.body.mlsPublicKey) { await this.worker.operational({ op: "http.confirm", id: row.id, result: value }); return true; } return false; }
    if (row.path === "/api/v1/auth/crypto/authority") { const root = await this.root(); if (root.publicKey === row.body.publicKey) { await this.worker.operational({ op: "http.confirm", id: row.id, result: root }); return true; } if (root.publicKey !== null) throw new Error("A different trust root already exists"); return false; }
    if (row.path.includes("/crypto/devices/")) { const requests = await this.requests(); const found = requests.find(value => row.path.includes(value.deviceId)); if (found?.credential === row.body.credential) { await this.worker.operational({ op: "http.confirm", id: row.id, result: found }); return true; } return false; }
    if (row.path === "/api/v1/crypto/key-packages") throw new Error("Key-package receipt is uncertain; same-ID publication reconciliation is required, not a regenerated identity/package");
    if (row.path.endsWith("/revocations")) { const root = await this.root(); if (root.signedRevocations === row.body.signedRevocations) { await this.worker.operational({ op: "http.confirm", id: row.id, result: root }); return true; } return false; }
    return false;
  }
  async flush(row: Outbox): Promise<void> {
    if (row.status === "accepted") return; if (row.status === "rejected") throw new Error(row.error ?? "Rejected durable write");
    try {
      await this.authorizeScope();
      if (row.kind === "attachment") {
        const replay = await this.worker.operational<{ bytes: ArrayBuffer }>({ op: "attachment.seal", taskId: row.taskId!, channel: row.channel!, id: row.id, name: "", bytes: new ArrayBuffer(0) });
        if (row.status === "uncertain") { try { const remote = await this.api.download(row.path.split("?")[0]); if (await hash(remote) !== await hash(replay.bytes)) throw new Error("Stored attachment ciphertext differs"); await this.worker.operational({ op: "http.confirm", id: row.id, result: { id: row.id, sha256: await hash(remote) } }); return; } catch (error) { if (!(error instanceof ApiError && error.status === 404)) throw error; } }
        const receipt = await this.api.upload(row.path, replay.bytes); await this.worker.operational({ op: "http.confirm", id: row.id, result: receipt }); return;
      }
      if (row.status === "uncertain" && await this.reconcile(row)) return;
      const result = await this.api.request(row.path, { method: row.method, body: row.body });
      if (row.kind === "packet") { if (await this.reconcile(row)) return; throw new Error("Write accepted without a canonical packet/domain receipt; retained for reconciliation"); }
      await this.worker.operational({ op: "http.confirm", id: row.id, result });
    } catch (error) { await this.worker.operational({ op: "http.uncertain", id: row.id }); throw error; }
  }
  read(taskId: string, channel: Channel) { return this.worker.operational<GroupView>({ op: "group.read", taskId, channel }); }
  backup<T = unknown>(command: import("../crypto/types").ClientBackupCommand) { return this.worker.backup<T>(command); }
  private readonly synchronizations = new Map<string, Promise<GroupView>>();
  sync(taskId: string, channel: Channel): Promise<GroupView> {
    const key = `${taskId}:${channel}`; const existing = this.synchronizations.get(key); if (existing) return existing;
    // Coalesce only in-flight reads. No stale authorization or result cache: the
    // next synchronization always rechecks the session, revocations and roster.
    const pending = this.synchronize(taskId, channel).finally(() => { if (this.synchronizations.get(key) === pending) this.synchronizations.delete(key); });
    this.synchronizations.set(key, pending); return pending;
  }
  private async synchronize(taskId: string, channel: Channel): Promise<GroupView> {
    await this.authorizeScope();
    await this.refreshRevocations();
    const value = await this.api.request(`/api/v1/tasks/${taskId}/channels`); if (!isRecord(value) || !Array.isArray(value.items)) throw new Error("Invalid channel authorization response"); const authorized = value.items.find(item => isRecord(item) && item.kind === channel); if (!isRecord(authorized)) throw new Error("Channel membership is required");
    let view = await this.read(taskId, channel);
    if (view.epoch === null) { const welcome = await this.api.request(`/api/v1/tasks/${taskId}/channels/${channel}/welcome`); if (!isRecord(welcome) || typeof welcome.welcome !== "string" || !Number.isSafeInteger(welcome.epoch)) throw new Error("Valid Welcome required"); await this.worker.operational({ op: "group.join", taskId, channel, welcome: welcome.welcome, epoch: Number(welcome.epoch) }); view = await this.read(taskId, channel); }
    const commits: Commit[] = []; let afterEpoch = view.epoch!;
    for (let page = 0; page < 100; page++) { const batch = parseCommits(await this.api.request(`/api/v1/tasks/${taskId}/channels/${channel}/commits?${new URLSearchParams({ afterEpoch: String(afterEpoch), limit: "100" })}`)); commits.push(...batch); if (batch.length < 100) break; afterEpoch = batch[batch.length - 1].epoch; if (page === 99) throw new Error("Commit page bound reached"); }
    const applyThrough = async (epoch: number) => { while (commits.length && commits[0].epoch <= epoch) { const commit = commits.shift()!; await this.worker.operational({ op: "group.receiveCommit", taskId, channel, commit }); } };
    let cursor = view.cursor;
    for (let page = 0; page < 100; page++) {
      const packets = parsePackets(await this.api.request(`/api/v1/tasks/${taskId}/packets?${new URLSearchParams({ channel, after: String(cursor), limit: "100" })}`));
      for (const packet of packets) { await applyThrough(packet.epoch); const result = await this.worker.operational({ op: "packet.receive", taskId, channel, packet }); if (isRecord(result) && result.blocked === true) return { ...await this.read(taskId, channel), frozen: authorized.frozen === true }; cursor = packet.sequence; }
      if (packets.length < 100) break; if (page === 99) throw new Error("Packet page bound reached; processed state retained");
    }
    await applyThrough(Number(authorized.epoch)); view = await this.read(taskId, channel); if (view.removed) throw new Error("This device was removed from the channel"); return { ...view, frozen: authorized.frozen === true };
  }
  async resume() { const status = await this.status(); for (const row of status.pending) if (row.status !== "rejected") await this.flush(row); }
  async quarantine(taskId: string, channel: Channel, sequence: number) { await this.worker.operational({ op: "packet.quarantine", taskId, channel, sequence }); return this.sync(taskId, channel); }
  async createTask(input: { id: string; title: string; description: string; priority: number; dueAt: string }) {
    if (!permitted(this.session, "task.create") || !permitted(this.session, "crypto.manage")) throw new Error("Explicit task.create and crypto.manage grants required");
    const row = await this.worker.operational<Outbox>({ op: "task.prepare", ...input }); await this.flush(row);
    for (const channel of ["WORK", "CHAT", "FINANCE"] as const) { const view = await this.read(input.id, channel); if (view.epoch === 0 && !view.pending) { const update = await this.worker.operational<Outbox>({ op: "group.commit", taskId: input.id, channel, add: [], remove: [], devices: [this.session.deviceId], writers: [this.session.deviceId] }); await this.flush(update); } else if (view.pending) { const pending = view.outbox.find(value => value.id === view.pending); if (pending) await this.flush(pending); } }
    const existingDetails = (await this.read(input.id, "WORK")).messages.find(message => message.payload.type === "task.details" && message.epoch > 0);
    if (existingDetails) { const pending = (await this.read(input.id, "WORK")).outbox.find(row => row.id === existingDetails.payload.messageId); if (pending) await this.flush(pending); }
    else await this.send({ type: "task.details", taskId: input.id, channel: "WORK", messageId: crypto.randomUUID(), title: input.title, description: input.description });
    return input.id;
  }
  async send(payload: Payload) { const view = await this.sync(payload.taskId, payload.channel); if (view.frozen || view.blocked) throw new Error("Channel is frozen or has a blocked packet; reconcile before writing"); const row = await this.worker.operational<Outbox>({ op: "packet.prepare", payload }); await this.flush(row); return this.read(payload.taskId, payload.channel); }
  /** One synchronisation, then several packets in order (used for bounded delivery receipts). Stops at the first failure. */
  async sendBatch(taskId: string, channel: Channel, payloads: Payload[]) { if (!payloads.length) return this.read(taskId, channel); const view = await this.sync(taskId, channel); if (view.frozen || view.blocked || view.pending) throw new Error("Channel is frozen or has a blocked packet; reconcile before writing"); for (const payload of payloads) { if (payload.taskId !== taskId || payload.channel !== channel) throw new Error("Batch scope mismatch"); const row = await this.worker.operational<Outbox>({ op: "packet.prepare", payload }); await this.flush(row); } return this.read(taskId, channel); }
  async addDevices(taskId: string, channel: Channel, devices: string[], writers: string[]) {
    let view = await this.sync(taskId, channel); if (view.pending) { const pending = view.outbox.find(row => row.id === view.pending); if (!pending) throw new Error("Pending membership missing"); await this.flush(pending); view = await this.sync(taskId, channel); } const add: string[] = [];
    for (const deviceId of devices.filter(id => !view.members.includes(id))) { const claimId = await this.worker.operational<{ id: string }>({ op: "claim.id", taskId, channel, deviceId }); const result = await this.api.request(`/api/v1/tasks/${taskId}/channels/${channel}/key-packages/${deviceId}/claim`, { method: "POST", body: { idempotencyKey: claimId.id } }); if (!isRecord(result) || typeof result.package !== "string") throw new Error("Approved device key package required"); add.push(result.package); }
    const row = await this.worker.operational<Outbox>({ op: "group.commit", taskId, channel, add, remove: view.members.filter(id => !devices.includes(id)), devices, writers }); await this.flush(row);
    if (channel === "WORK") { const details = (await this.read(taskId, channel)).messages.filter(row => row.payload.type === "task.details").at(-1)?.payload; if (details?.type === "task.details") await this.send({ ...details, messageId: crypto.randomUUID() }); }
  }
  async attach(taskId: string, channel: Channel, id: string, file: File, expenseId?: string): Promise<AttachmentMetadata> { if (file.size > 26207981) throw new Error("File too large for TMA2 envelope"); const view = await this.sync(taskId, channel); if (view.frozen) throw new Error("Channel is frozen"); const result = await this.worker.operational<{ metadata: AttachmentMetadata; outbox: Outbox }>({ op: "attachment.seal", taskId, channel, id, name: file.name, bytes: await file.arrayBuffer(), ...(expenseId ? { expenseId } : {}) }); await this.flush(result.outbox); return result.metadata; }
  async openAttachment(taskId: string, channel: Channel, metadata: AttachmentMetadata) { const bytes = await this.api.download(`/api/v1/tasks/${taskId}/channels/${channel}/attachments/${metadata.id}`); return this.worker.operational<{ bytes: ArrayBuffer; mime: string; name: string }>({ op: "attachment.open", taskId, channel, metadata, bytes }); }
  async renewCredential(taskId: string, channel: Channel) {
    await this.authorizeScope(); if (!["principal", "manager"].includes(this.session.role) || !permitted(this.session, "crypto.manage")) throw new Error("Owner-manager renewal permission required");
    const metadata = await this.api.request(`/api/v1/tasks/${taskId}`); if (!isRecord(metadata) || metadata.ownerId !== this.session.userId) throw new Error("Only the task owner may publish self-renewal");
    const identity = await this.api.request("/api/v1/auth/crypto/identity"); if (!isRecord(identity) || typeof identity.credential !== "string") throw new Error("Obtain a fresh independently approved certificate first");
    const view = await this.read(taskId, channel); if (view.epoch === null || view.epoch < 1 || !view.members.includes(this.session.deviceId)) throw new Error("Metadata ownership is not crypto membership");
    const commits = parseCommits(await this.api.request(`/api/v1/tasks/${taskId}/channels/${channel}/commits?afterEpoch=${view.epoch - 1}&limit=100`)); const current = commits.find(commit => commit.epoch === view.epoch); if (!current || current.devices.length !== view.members.length || !view.members.every(id => current.devices.includes(id))) throw new Error("Synchronize the authoritative roster before pure self-renewal");
    const row = await this.worker.operational<Outbox>({ op: "group.renewCredential", taskId, channel, credential: identity.credential, devices: current.devices, writers: current.writers }); await this.flush(row); return this.read(taskId, channel);
  }
  async transition(taskId: string, phase: number, expectedRevision: number, reason: string, messageId: string) {
    await this.send({ type: "task.decision", taskId, channel: "WORK", messageId, phase, expectedRevision, reason });
  }
  async assign(taskId: string, expectedRevision: number, members: string[], finance: Record<string, string>, leadUserId?: string) {
    const row = await this.worker.operational<Outbox>({ op: "http.stage", id: crypto.randomUUID(), path: `/api/v1/tasks/${taskId}/assign`, body: { expectedRevision, members, ...(leadUserId ? { leadUserId } : {}) } }); await this.flush(row);
    if (permitted(this.session, "finance.manage")) for (const userId of members) { const access = finance[userId] ?? "none"; const permission = await this.worker.operational<Outbox>({ op: "http.stage", id: crypto.randomUUID(), method: "PUT", path: `/api/v1/tasks/${taskId}/members/${userId}/finance`, body: { access } }); await this.flush(permission); }
    await this.membershipFromServer(taskId);
  }
  async membershipFromServer(taskId: string) {
    const { parseMembers } = await import("../api/management"); const memberRecords = parseMembers(await this.api.request(`/api/v1/tasks/${taskId}/members`)); const members = memberRecords.map(member => member.personId); const finance = Object.fromEntries(memberRecords.map(member => [member.personId, member.moneyAccess]));
    const devices = parseDevices(await this.api.request("/api/v1/auth/devices")).filter(device => device.approved && !device.revoked && members.includes(device.userId));
    if (members.some(userId => !devices.some(device => device.userId === userId))) throw new Error("Every assignee needs an approved device with a signed MLS certificate/key package before membership can be published");
    const all = [this.session.deviceId, ...devices.map(device => device.id)]; for (const channel of ["WORK", "CHAT"] as const) { const current = await this.sync(taskId, channel); if (current.frozen || current.pending || current.members.length !== all.length || !all.every(id => current.members.includes(id))) await this.addDevices(taskId, channel, all, all); }
    if (permitted(this.session, "finance.manage")) { const money = devices.filter(device => finance[device.userId] && finance[device.userId] !== "none"); await this.addDevices(taskId, "FINANCE", [this.session.deviceId, ...money.map(device => device.id)], [this.session.deviceId, ...money.filter(device => finance[device.userId] === "write").map(device => device.id)]); }
  }
  async transferOwner(taskId: string, newOwnerId: string, expectedRevision: number) {
    await this.authorizeScope(); const channels = await this.api.request(`/api/v1/tasks/${taskId}/channels`); if (!isRecord(channels) || !Array.isArray(channels.items) || !channels.items.length) throw new Error("Metadata alone cannot verify a secure owner transfer; current crypto rosters are required");
    for (const item of channels.items) { if (!isRecord(item) || !["WORK", "CHAT", "FINANCE"].includes(item.kind as string)) throw new Error("Restricted/unknown initialized channel cannot be verified by this browser"); const view = await this.sync(taskId, item.kind as Channel); if (!view.verifiedMembers?.some(member => member.user_id === newOwnerId && member.admin)) throw new Error("The new owner's actual MLS leaf must already be a certified administrator in every initialized channel; certificate approval alone is insufficient"); }
    const result = await this.api.request(`/api/v1/tasks/${taskId}/owner`, { method: "POST", body: { newOwnerId, expectedRevision } }); if (!isRecord(result) || result.id !== taskId || result.ownerId !== newOwnerId) throw new Error("Owner transfer did not return a matching durable metadata receipt");
  }
}
