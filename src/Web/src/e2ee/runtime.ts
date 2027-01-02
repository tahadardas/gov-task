import { isRecord } from "../api/client";
import { validUuid } from "../api/management";
import { loadCipherFile, loadState, saveState } from "./store";
import { base64, binary, fileAad, groupId, messageAad, sniffFile, utf8, validatePayload } from "./protocol";
import type { Channel, CryptoStatus, DeviceCert, DurableState, Group, OperationalCommand, Outbox, RustDispatch } from "./types";
import { acceptApplicationResult } from "./application";
import { isControl, matchesDomainProof } from "./domainProof";
import { pcmToWav } from "./voice";
const string = (value: unknown): string => { if (typeof value !== "string") throw new Error("Invalid crypto output"); return value; };
const number = (value: unknown): number => { if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new Error("Invalid crypto epoch"); return value; };
const sameSet = (a: string[], b: string[]) => a.length === b.length && new Set(a).size === a.length && a.every(id => b.includes(id));
export async function fingerprint(publicKey: string): Promise<string> { const bytes = binary(publicKey, 32); if (bytes.length !== 32) throw new Error("Invalid authority public key"); return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), b => b.toString(16).padStart(2, "0")).join(""); }
export class OperationalRuntime {
  constructor(private readonly scope: string, private readonly rust: RustDispatch, private readonly authPublicKey: string) {}
  private get userId() { return this.scope.split(":")[0]; }
  private get deviceId() { return this.scope.split(":")[1]; }
  private async principal(): Promise<void> {
    const response = await fetch("/api/v1/auth/me", { credentials: "same-origin", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error("Principal authentication required");
    const user: unknown = await response.json(); if (!isRecord(user) || user.role !== "principal" || user.userId !== this.userId || user.deviceId !== this.deviceId) throw new Error("Principal authentication/scope mismatch");
  }
  private async authenticated(): Promise<void> { const response = await fetch("/api/v1/auth/me", { credentials: "same-origin", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(15000) }); if (!response.ok) throw new Error("Authenticated session required"); const value: unknown = await response.json(); if (!isRecord(value) || value.userId !== this.userId || value.deviceId !== this.deviceId) throw new Error("Authenticated private-cache scope mismatch"); }
  private status(state: DurableState): CryptoStatus { const keyPackagesPublished = Object.values(state.outbox).filter(row => row.path === "/api/v1/crypto/key-packages" && row.status === "accepted").length; const cert = state.identity && state.credential ? this.rust({ op: "identity.info", identity: state.identity }).cert : null; const expires = isRecord(cert) && typeof cert.expires_at === "number" ? cert.expires_at : null; return { mlsPublicKey: state.mlsPublicKey ?? null, verificationCode: state.mlsPublicKey ? string(this.rust({ op: "cert.code", mls_key: state.mlsPublicKey, auth_key: this.authPublicKey }).code) : null, credentialExpiresAt: expires, enrolled: Boolean(state.credential && state.pin && !state.revoked.includes(this.deviceId) && expires !== null && expires > Date.now() / 1000), revoked: state.revoked.includes(this.deviceId), keyPackagesPublished, pinnedPublicKey: state.pin?.publicKey ?? null, fingerprint: state.pin?.fingerprint ?? null, primaryPublicKey: state.authority?.publicKey ?? null, revocationSequence: state.revocationSequence, revokedDevices: state.revoked, pending: Object.values(state.outbox).filter(row => row.status !== "accepted") }; }
  private group(state: DurableState, taskId: string, channel: Channel): Group { const group = state.groups[groupId(taskId, channel)]; if (!group || group.removed) throw new Error("Welcome or channel membership is required"); return group; }
  private identity(state: DurableState): string { if (!state.identity || !state.credential || !state.pin || state.revoked.includes(this.deviceId)) throw new Error("Explicit authority pin and signed device enrollment required"); return state.identity; }
  private async domainProof(message: import("./types").Message, packet: import("./types").Packet): Promise<void> {
    const payload = message.payload; if (!isControl(payload) && payload.type !== "task.details") return;
    let path = `/api/v1/tasks/${payload.taskId}`;
    if (payload.type === "task.decision") path += `/history?afterRevision=${payload.expectedRevision}`;
    if (payload.type === "obstacle.details") path += "/obstacles";
    if (payload.type === "obstacle.resolution") path += `/obstacles/${payload.obstacleId}/events`;
    if (payload.type === "expense.details") path += "/expenses";
    if (payload.type === "expense.decision") path += `/expenses/${payload.expenseId}/events`;
    if (payload.type === "expense.invoice") path += `/channels/FINANCE/attachments?expenseId=${payload.expenseId}`;
    const response = await fetch(path, { credentials: "same-origin", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(15000) }); if (!response.ok) throw new Error("Authoritative control history unavailable"); const value: unknown = await response.json();
    const records = payload.type === "task.details" ? [value] : isRecord(value) && Array.isArray(value.items) && value.items.length <= 100 ? value.items : [];
    if (!records.some(record => matchesDomainProof(message, packet, record))) throw new Error("Unmatched authoritative control proof");
  }
  private stage(state: DurableState, row: Outbox): Outbox {
    if (state.outbox[row.id]) { if (JSON.stringify(state.outbox[row.id].body) !== JSON.stringify(row.body) || state.outbox[row.id].path !== row.path) throw new Error("Outbox idempotency conflict"); return state.outbox[row.id]; }
    if (Object.values(state.outbox).filter(value => value.status !== "accepted" && value.status !== "rejected").length >= 100) throw new Error("Reconcile pending outbox before creating more writes");
    state.outbox[row.id] = row; return row;
  }
  async execute(command: OperationalCommand): Promise<unknown> {
    if (!command || !["status", "voice.encode", "claim.id", "authority.create", "authority.signDevice", "authority.revocations", "authority.signRevocations", "enrollment.code", "trust.pin", "identity.prepare", "identity.enroll", "identity.keyPackages", "identity.syncRevocations", "backupCodes.save", "backupCodes.read", "backupCodes.clear", "http.stage", "http.confirm", "http.uncertain", "task.prepare", "group.join", "group.commit", "group.renewCredential", "group.receiveCommit", "packet.prepare", "packet.receive", "packet.quarantine", "group.read", "attachment.seal", "attachment.open"].includes(command.op)) throw new Error("Unsupported operational command");
    if (command.op === "voice.encode") { const samples = new Float32Array(command.samples); try { return { bytes: pcmToWav(samples, command.sampleRate) }; } finally { samples.fill(0); } }
    if (!navigator.locks) throw new Error("Web Locks required for durable MLS state");
    const group = "taskId" in command ? groupId(command.taskId, command.channel) : "payload" in command ? groupId(command.payload.taskId, command.payload.channel) : "identity";
    return navigator.locks.request(`gov-task-group:${this.scope}:${group}`, () => navigator.locks.request(`gov-task-state:${this.scope}`, async () => {
      const state = await loadState(this.scope, this.rust);
      const result = await this.apply(state, command);
      if (command.op !== "status" && command.op !== "group.read") await saveState(this.scope, state, this.rust, command.op === "attachment.seal" && isRecord(result) && result.bytes instanceof ArrayBuffer ? { id: command.id, bytes: result.bytes } : undefined);
      return result;
    }));
  }
  private async apply(state: DurableState, command: OperationalCommand): Promise<unknown> {
    switch (command.op) {
      case "status": return this.status(state);
      case "backupCodes.save": { await this.authenticated(); if (command.codes.length !== 10 || !command.codes.every(code => /^[A-Za-z0-9_-]{27}$/.test(code)) || new Set(command.codes).size !== 10) throw new Error("Invalid one-use backup codes"); state.backupCodes = command.codes; return null; }
      case "backupCodes.read": { await this.authenticated(); return { codes: state.backupCodes ?? [] }; }
      case "backupCodes.clear": { await this.authenticated(); delete state.backupCodes; return null; }
      case "enrollment.code": { if (binary(command.mlsPublicKey, 32).length !== 32 || binary(command.authPublicKey, 256).length < 32) throw new Error("Invalid enrollment public keys"); return { code: string(this.rust({ op: "cert.code", mls_key: command.mlsPublicKey, auth_key: command.authPublicKey }).code) }; }
      case "claim.id": { if (!validUuid(command.deviceId)) throw new Error("Invalid key package recipient"); const key = `${groupId(command.taskId, command.channel)}:${this.group(state, command.taskId, command.channel).epoch}:${command.deviceId}`; return { id: state.claims[key] ??= crypto.randomUUID() }; }
      case "authority.create": {
        await this.principal();
        const response = await fetch("/api/v1/auth/crypto/authority", { credentials: "same-origin", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(15000) }); if (!response.ok) throw new Error("Authority publication state unavailable"); const root: unknown = await response.json();
        if (!isRecord(root) || (root.publicKey !== null && root.publicKey !== state.authority?.publicKey)) throw new Error("Authority already exists on another device; explicit recovery is required");
        if (!state.authority) { const generated = this.rust({ op: "authority.generate" }); state.authority = { secret: string(generated.secret), publicKey: string(generated.public) }; }
        return { publicKey: state.authority.publicKey, fingerprint: await fingerprint(state.authority.publicKey) };
      }
      case "trust.pin": {
        const hash = await fingerprint(command.publicKey);
        if (hash !== command.fingerprint.replace(/[\s:-]/g, "").toLowerCase()) throw new Error("Authority fingerprint does not match your independently verified value");
        if (state.pin && state.pin.publicKey !== command.publicKey) throw new Error("Pinned authority cannot be overwritten; explicit recovery is required");
        state.pin = { publicKey: command.publicKey, fingerprint: hash }; return this.status(state);
      }
      case "authority.signDevice": {
        await this.principal(); if (!state.authority || state.pin?.publicKey !== state.authority.publicKey) throw new Error("This is not the pinned primary authority device; recovery is required");
        const response = await fetch("/api/v1/auth/crypto/requests", { credentials: "same-origin", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(15000) }); if (!response.ok) throw new Error("Enrollment requests unavailable");
        const value: unknown = await response.json(); if (!isRecord(value) || !Array.isArray(value.items)) throw new Error("Invalid enrollment requests");
        const request = value.items.find(item => isRecord(item) && item.deviceId === command.cert.device_id);
        const cert = command.cert; const now = Math.floor(Date.now() / 1000);
        if (!isRecord(request) || cert.user_id !== request.userId || cert.username !== request.userName || cert.mls_key !== request.mlsPublicKey || cert.auth_key !== request.authPublicKey || cert.admin !== ["principal", "manager"].includes(request.role as string) || cert.managed !== request.managed || !validUuid(cert.device_id) || !validUuid(cert.user_id) || cert.issued_at > now || cert.issued_at < now - 300 || cert.expires_at <= now || cert.expires_at > now + 90 * 86400) throw new Error("Device certificate does not match the authenticated enrollment request");
        return { credential: string(this.rust({ op: "authority.sign_cert", secret: state.authority.secret, cert }).credential), publicKey: state.authority.publicKey };
      }
      case "authority.revocations":
      case "authority.signRevocations": {
        await this.principal(); if (!state.authority || state.pin?.publicKey !== state.authority.publicKey || !Number.isSafeInteger(command.sequence) || command.sequence <= state.revocationSequence || !command.revoked.every(validUuid) || !state.revoked.every(id => command.revoked.includes(id))) throw new Error("Invalid authority/revocation sequence");
        const signed = string(this.rust({ op: "authority.sign_revocations", secret: state.authority.secret, seq: command.sequence, revoked: command.revoked }).signed);
        if (command.op === "authority.signRevocations") return { signedRevocations: signed };
        return this.stage(state, { id: crypto.randomUUID(), kind: "http", method: "POST", path: "/api/v1/auth/crypto/revocations", body: { signedRevocations: signed }, status: "prepared" });
      }
      case "identity.prepare": {
        if (!state.identity) { const created = this.rust({ op: "identity.create" }); state.identity = string(created.identity); state.mlsPublicKey = string(created.mls_key); }
        const prior = Object.values(state.outbox).find(row => row.path === "/api/v1/auth/crypto/identity" && row.body.mlsPublicKey === state.mlsPublicKey);
        return prior ?? this.stage(state, { id: crypto.randomUUID(), kind: "http", method: "POST", path: "/api/v1/auth/crypto/identity", body: { mlsPublicKey: state.mlsPublicKey }, status: "prepared" });
      }
      case "identity.enroll": {
        if (!state.identity || !state.pin || state.pin.publicKey !== command.publicKey) throw new Error("Verify and pin the authority before enrollment");
        const cert = this.rust({ op: "cert.verify", authority: command.publicKey, credential: command.credential }).cert as DeviceCert;
        if (!cert || cert.user_id !== this.userId || cert.device_id !== this.deviceId || cert.mls_key !== state.mlsPublicKey || cert.auth_key !== command.authPublicKey || cert.managed !== false || cert.expires_at <= Math.floor(Date.now() / 1000)) throw new Error("Certificate is not for this personal browser device");
        const enrolled = this.rust({ op: "identity.enroll", identity: state.identity, credential: command.credential, authority: command.publicKey }); state.identity = string(enrolled.identity); state.credential = command.credential;
        if (command.revocationSequence < state.revocationSequence) throw new Error("Revocation rollback rejected");
        if (command.signedRevocations) { const applied = this.rust({ op: "identity.revocations", identity: state.identity, signed: command.signedRevocations }); if (number(applied.seq) !== command.revocationSequence) throw new Error("Revocation sequence mismatch"); state.identity = string(applied.identity); state.revocationSequence = number(applied.seq); const signed = JSON.parse(new TextDecoder().decode(binary(command.signedRevocations))); const list = JSON.parse(new TextDecoder().decode(binary(signed.p))); if (!Array.isArray(list.revoked) || !list.revoked.every(validUuid)) throw new Error("Invalid signed revocation list"); state.revoked = list.revoked; }
        else if (command.revocationSequence !== 0) throw new Error("Missing signed revocations");
        return this.status(state);
      }
      case "identity.keyPackages": {
        const pending = Object.values(state.outbox).filter(row => row.path === "/api/v1/crypto/key-packages" && row.status !== "accepted"); if (pending.length) return pending;
        const out = this.rust({ op: "identity.key_packages", identity: this.identity(state), count: 5 }); state.identity = string(out.identity); if (!Array.isArray(out.key_packages) || out.key_packages.length !== 5) throw new Error("Invalid key packages");
        return out.key_packages.map(value => { const id = crypto.randomUUID(); return this.stage(state, { id, kind: "http", method: "POST", path: "/api/v1/crypto/key-packages", body: { id, package: string(value), expiresAt: new Date(Date.now() + 6 * 86400000).toISOString() }, status: "prepared" }); });
      }
      case "identity.syncRevocations": {
        if (state.pin?.publicKey !== command.publicKey || !state.identity || !state.credential || !Number.isSafeInteger(command.revocationSequence) || command.revocationSequence < state.revocationSequence) throw new Error("Revocation rollback or unpinned authority rejected");
        if (command.signedRevocations) { const applied = this.rust({ op: "identity.revocations", identity: state.identity, signed: command.signedRevocations }); if (number(applied.seq) !== command.revocationSequence) throw new Error("Revocation sequence mismatch"); const envelope = JSON.parse(new TextDecoder().decode(binary(command.signedRevocations))); const list = JSON.parse(new TextDecoder().decode(binary(envelope.p))); if (!Array.isArray(list.revoked) || !list.revoked.every(validUuid) || !state.revoked.every(id => list.revoked.includes(id))) throw new Error("Invalid cumulative signed revocations"); state.identity = string(applied.identity); state.revocationSequence = command.revocationSequence; state.revoked = list.revoked; }
        else if (command.revocationSequence !== 0) throw new Error("Missing signed revocations"); return this.status(state);
      }
      case "http.stage": {
        if (!validUuid(command.id) || ![/^\/api\/v1\/auth\/crypto\/authority$/, /^\/api\/v1\/auth\/crypto\/devices\/[0-9a-f-]{36}\/approve$/, /^\/api\/v1\/tasks\/[0-9a-f-]{36}\/(assign|transition)$/, /^\/api\/v1\/tasks\/[0-9a-f-]{36}\/members\/[0-9a-f-]{36}\/finance$/].some(pattern => pattern.test(command.path))) throw new Error("Unsupported crypto HTTP write");
        if (command.path.endsWith("/authority") && (!state.authority || command.body.publicKey !== state.authority.publicKey)) throw new Error("Authority publication must use this worker's root");
        if (command.path.endsWith("/assign") && (!Array.isArray(command.body.members) || !command.body.members.every(validUuid) || command.body.members.length < 1 || command.body.members.length > 50 || !Number.isSafeInteger(command.body.expectedRevision))) throw new Error("Invalid assignment metadata");
        if (command.path.endsWith("/finance") && (!["none", "read", "write", "approve"].includes(command.body.access as string) || command.method !== "PUT")) throw new Error("Invalid finance permission");
        if (command.path.endsWith("/transition")) { const message = state.messages[command.body.idempotencyKey as string]; if (!message || message.payload.type !== "task.decision" || !["sent", "received"].includes(message.status) || message.payload.phase !== command.body.phase || command.body.encryptedReason !== message.ciphertext || command.body.epoch !== message.epoch || command.path !== `/api/v1/tasks/${message.payload.taskId}/transition` || !Number.isSafeInteger(command.body.expectedRevision)) throw new Error("Accepted encrypted decision proof required"); const existing = Object.values(state.outbox).find(row => row.path === command.path && row.body.idempotencyKey === command.body.idempotencyKey); if (existing) return existing; }
        return this.stage(state, { ...command, kind: "http", method: command.method ?? "POST", status: "prepared" });
      }
      case "http.uncertain": { const row = state.outbox[command.id]; if (!row || row.status === "accepted") return null; row.status = "uncertain"; const local = state.messages[command.id]; if (local) local.status = "uncertain"; return null; }
      case "http.confirm": {
        const row = state.outbox[command.id]; if (!row) throw new Error("Unknown outbox write"); if (row.status === "accepted") return row;
        if (row.kind === "membership") {
          if (!isRecord(command.result) || command.result.epoch !== Number(row.body.baseEpoch) + 1) throw new Error("Membership acceptance epoch mismatch");
          const group = this.group(state, row.taskId!, row.channel!); if (group.pending !== row.id) throw new Error("Pending membership mismatch");
          const merged = this.rust({ op: "group.merge", identity: this.identity(state), group_id: groupId(row.taskId!, row.channel!), group: group.blob });
          if (number(merged.epoch) !== command.result.epoch) throw new Error("Merged epoch mismatch"); group.blob = string(merged.group); group.epoch = number(merged.epoch); group.members = row.body.devices as string[]; delete group.pending;
          const actual = this.rust({ op: "group.members", identity: this.identity(state), group_id: groupId(row.taskId!, row.channel!), group: group.blob }).members as { device_id: string }[]; if (!Array.isArray(actual) || !sameSet(actual.map(member => member.device_id), group.members)) throw new Error("Accepted roster differs from authenticated MLS members");
        }
        if (row.kind === "packet") { if (!isRecord(command.result) || !Number.isSafeInteger(command.result.sequence) || !validUuid(command.result.id) || command.result.messageId !== row.id || command.result.senderDevice !== this.deviceId || command.result.epoch !== row.body.epoch || command.result.ciphertextBase64 !== (row.body.ciphertextBase64 ?? row.body.encryptedDetails ?? row.body.encryptedReason ?? row.body.encryptedDescription ?? row.body.encryptedResolution)) throw new Error("Canonical packet acceptance receipt missing"); const local = state.messages[row.id]; if (local) { await this.domainProof(local, command.result as import("./types").Packet); local.status = "sent"; local.sequence = number(command.result.sequence); } }
        if (row.kind === "attachment") { if (!isRecord(command.result) || command.result.id !== row.id || typeof command.result.sha256 !== "string") throw new Error("Attachment acceptance receipt missing"); const cipher = await loadCipherFile(this.scope, row.id); const hash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", cipher)), b => b.toString(16).padStart(2, "0")).join(""); if (command.result.sha256.toLowerCase() !== hash) throw new Error("Attachment acceptance hash mismatch"); }
        if (row.path.endsWith("/crypto/revocations")) { const root = JSON.parse(new TextDecoder().decode(binary(row.body.signedRevocations as string))); const list = JSON.parse(new TextDecoder().decode(binary(root.p))); if (state.identity && state.credential) { const applied = this.rust({ op: "identity.revocations", identity: state.identity, signed: row.body.signedRevocations }); if (applied.seq !== list.seq) throw new Error("Revocation acceptance mismatch"); state.identity = string(applied.identity); } state.revocationSequence = list.seq; state.revoked = list.revoked; }
        row.status = "accepted"; return row;
      }
      case "task.prepare": {
        const existing = Object.values(state.outbox).find(row => row.kind === "task" && row.taskId === command.id); if (existing) return existing;
        if (!validUuid(command.id) || !Number.isInteger(command.priority) || command.priority < 1 || command.priority > 4 || !Number.isFinite(Date.parse(command.dueAt))) throw new Error("Invalid task metadata");
        for (const channel of ["WORK", "CHAT", "FINANCE"] as const) { const key = groupId(command.id, channel); if (state.groups[key]) throw new Error("Task groups already exist"); const created = this.rust({ op: "group.create", identity: this.identity(state), group_id: key }); state.groups[key] = { blob: string(created.group), epoch: number(created.epoch), joinEpoch: 0, cursor: 0, members: [this.deviceId] }; }
        const payload = validatePayload({ type: "task.details", taskId: command.id, channel: "WORK", messageId: command.id, title: command.title, description: command.description }, command.id, "WORK", command.id);
        const group = this.group(state, command.id, "WORK"); const encrypted = this.rust({ op: "group.encrypt", identity: this.identity(state), group_id: groupId(command.id, "WORK"), group: group.blob, plaintext: base64(utf8(JSON.stringify(payload))), aad: messageAad(command.id, "WORK", command.id) }); group.blob = string(encrypted.group);
        state.messages[command.id] = { payload, ciphertext: string(encrypted.message), epoch: number(encrypted.epoch), sequence: null, senderDevice: this.deviceId, senderUserId: this.userId, status: "pending", at: new Date().toISOString() };
        return this.stage(state, { id: command.id, kind: "task", taskId: command.id, method: "POST", path: "/api/v1/tasks", status: "prepared", body: { id: command.id, encryptedPayload: encrypted.message, priority: command.priority, dueAt: command.dueAt, idempotencyKey: command.id, timeZone: "Asia/Damascus" } });
      }
      case "group.join": {
        const key = groupId(command.taskId, command.channel); if (state.groups[key]) return state.groups[key];
        const joined = this.rust({ op: "group.join", identity: this.identity(state), group_id: key, welcome: command.welcome }); if (number(joined.epoch) !== command.epoch) throw new Error("Welcome epoch mismatch");
        state.identity = string(joined.identity); const members = joined.members as { device_id: string }[]; if (!Array.isArray(members) || !members.some(row => row.device_id === this.deviceId)) throw new Error("Welcome does not enroll this device");
        state.groups[key] = { blob: string(joined.group), epoch: command.epoch, joinEpoch: command.epoch, cursor: 0, members: members.map(row => row.device_id) }; return { epoch: command.epoch };
      }
      case "group.commit": {
        const group = this.group(state, command.taskId, command.channel); if (group.pending || Object.values(state.outbox).some(row => row.taskId === command.taskId && row.channel === command.channel && row.status !== "accepted" && row.status !== "rejected")) throw new Error("Reconcile pending channel writes before another commit");
        if (!command.devices.every(validUuid) || !sameSet(command.devices, [...new Set(command.devices)]) || !command.writers.every(id => command.devices.includes(id))) throw new Error("Invalid membership roster");
        const out = this.rust({ op: "group.commit", identity: this.identity(state), group_id: groupId(command.taskId, command.channel), group: group.blob, add: command.add, remove: command.remove }); if (number(out.base_epoch) !== group.epoch) throw new Error("Commit base epoch mismatch");
        const id = crypto.randomUUID(); group.blob = string(out.group); group.pending = id;
        return this.stage(state, { id, kind: "membership", method: "POST", taskId: command.taskId, channel: command.channel, path: `/api/v1/tasks/${command.taskId}/channels/${command.channel}/membership`, status: "prepared", body: { id, baseEpoch: group.epoch, devices: command.devices, writers: command.writers, commit: string(out.commit), welcome: out.welcome ?? null } });
      }
      case "group.renewCredential": {
        const group = this.group(state, command.taskId, command.channel);
        if (group.pending) { const pending = state.outbox[group.pending]; if (pending?.operation === "credential-renewal" && command.credential === state.credential) return pending; throw new Error("Reconcile the current pending commit before renewing a credential"); }
        if (group.epoch < 1 || !group.members.includes(this.deviceId) || group.blocked || !sameSet(command.devices, group.members) || !command.writers.every(id => command.devices.includes(id)) || Object.values(state.outbox).some(row => row.taskId === command.taskId && row.channel === command.channel && row.status !== "accepted" && row.status !== "rejected")) throw new Error("Renewal requires an active, reconciled member and unchanged roster");
        const response = await fetch("/api/v1/auth/me", { credentials: "same-origin", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(15000) }); if (!response.ok) throw new Error("Authenticated owner-manager session required"); const actor: unknown = await response.json();
        const taskResponse = await fetch(`/api/v1/tasks/${command.taskId}`, { credentials: "same-origin", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(15000) }); if (!taskResponse.ok) throw new Error("Owner metadata unavailable"); const task: unknown = await taskResponse.json();
        if (!isRecord(actor) || actor.userId !== this.userId || actor.deviceId !== this.deviceId || !["principal", "manager"].includes(actor.role as string) || actor.role !== "principal" && (!Array.isArray(actor.permissions) || !actor.permissions.includes("crypto.manage")) || !isRecord(task) || task.ownerId !== this.userId) throw new Error("Only the authorized current owner-manager member can publish self-renewal");
        const cert = this.rust({ op: "cert.verify", authority: state.pin?.publicKey, credential: command.credential }).cert as DeviceCert; if (!cert || cert.device_id !== this.deviceId || cert.user_id !== this.userId || cert.mls_key !== state.mlsPublicKey || cert.auth_key !== this.authPublicKey || cert.managed !== false || !cert.admin) throw new Error("Renewal certificate does not match this personal owner device");
        const out = this.rust({ op: "group.renew_credential", identity: this.identity(state), group_id: groupId(command.taskId, command.channel), group: group.blob, credential: command.credential }); if (number(out.base_epoch) !== group.epoch || out.welcome !== null) throw new Error("Renewal must be a pure self-update at the current epoch");
        state.identity = string(out.identity); state.credential = command.credential; group.blob = string(out.group); const id = crypto.randomUUID(); group.pending = id;
        return this.stage(state, { id, kind: "membership", operation: "credential-renewal", method: "POST", taskId: command.taskId, channel: command.channel, path: `/api/v1/tasks/${command.taskId}/channels/${command.channel}/membership`, status: "prepared", body: { id, baseEpoch: group.epoch, devices: command.devices, writers: command.writers, commit: string(out.commit), welcome: null } });
      }
      case "group.receiveCommit": {
        const group = this.group(state, command.taskId, command.channel); const commit = command.commit;
        if (commit.epoch <= group.epoch) return null;
        if (commit.baseEpoch !== group.epoch || commit.epoch !== group.epoch + 1 || !group.members.includes(commit.senderDevice)) throw new Error("Commit gap or untrusted sender");
        if (group.pending) {
          const pending = state.outbox[group.pending];
          if (pending.id === commit.id && pending.body.commit === commit.commit && sameSet(pending.body.devices as string[], commit.devices) && sameSet(pending.body.writers as string[], commit.writers)) return this.apply(state, { op: "http.confirm", id: pending.id, result: { epoch: commit.epoch } });
          // A durable different commit at this base epoch proves the pending proposal lost.
          group.blob = string(this.rust({ op: "group.discard", identity: this.identity(state), group_id: groupId(command.taskId, command.channel), group: group.blob }).group); pending.status = "rejected"; pending.error = "Another durable commit won this epoch"; delete group.pending;
        }
        const out = this.rust({ op: "group.process", identity: this.identity(state), group_id: groupId(command.taskId, command.channel), group: group.blob, message: commit.commit });
        if (out.kind !== "commit" || number(out.epoch) !== commit.epoch || !isRecord(out.sender) || out.sender.device_id !== commit.senderDevice) throw new Error("Commit authentication mismatch");
        group.blob = string(out.group); group.epoch = commit.epoch; group.removed = out.self_removed === true;
        if (!group.removed) { const members = this.rust({ op: "group.members", identity: this.identity(state), group_id: groupId(command.taskId, command.channel), group: group.blob }).members as { device_id: string }[]; if (!Array.isArray(members) || !sameSet(members.map(row => row.device_id), commit.devices)) throw new Error("Server roster differs from authenticated MLS roster"); }
        group.members = commit.devices; return null;
      }
      case "packet.prepare": {
        const payload = validatePayload(command.payload, command.payload.taskId, command.payload.channel, command.payload.messageId); if (state.outbox[payload.messageId]) { if (JSON.stringify(state.messages[payload.messageId]?.payload) !== JSON.stringify(payload)) throw new Error("Message ID is already bound to different plaintext; reconcile the original before composing a new message"); return state.outbox[payload.messageId]; }
        const group = this.group(state, payload.taskId, payload.channel); if (group.pending || group.blocked || Object.values(state.outbox).some(row => row.taskId === payload.taskId && row.channel === payload.channel && row.status !== "accepted" && row.status !== "rejected")) throw new Error("Reconcile pending channel writes before encrypting again");
        const encrypted = this.rust({ op: "group.encrypt", identity: this.identity(state), group_id: groupId(payload.taskId, payload.channel), group: group.blob, plaintext: base64(utf8(JSON.stringify(payload))), aad: messageAad(payload.taskId, payload.channel, payload.messageId) }); if (number(encrypted.epoch) !== group.epoch) throw new Error("Encryption epoch mismatch"); group.blob = string(encrypted.group);
        state.messages[payload.messageId] = { payload, senderDevice: this.deviceId, senderUserId: this.userId, sequence: null, status: "pending", ciphertext: string(encrypted.message), epoch: group.epoch, at: new Date().toISOString() };
        let path = `/api/v1/tasks/${payload.taskId}/packets`; let body: Record<string, unknown> = { channel: payload.channel, kind: "application", epoch: group.epoch, sequence: 0, ciphertextBase64: encrypted.message, idempotencyKey: payload.messageId };
        if (payload.type === "task.decision") { path = `/api/v1/tasks/${payload.taskId}/transition`; body = { phase: payload.phase, expectedRevision: payload.expectedRevision, encryptedReason: encrypted.message, epoch: group.epoch, idempotencyKey: payload.messageId }; }
        if (payload.type === "obstacle.details") { path = `/api/v1/tasks/${payload.taskId}/obstacles`; body = { id: payload.obstacleId, encryptedDescription: encrypted.message, severity: payload.severity, followUpAt: payload.followUpAt, responsibleId: payload.responsibleId, epoch: group.epoch }; }
        if (payload.type === "obstacle.resolution") { path = `/api/v1/tasks/${payload.taskId}/obstacles/${payload.obstacleId}/resolve`; body = { expectedRevision: payload.expectedRevision, encryptedResolution: encrypted.message, epoch: group.epoch, idempotencyKey: payload.messageId }; }
        if (payload.type === "expense.details") { path = `/api/v1/tasks/${payload.taskId}/expenses`; body = { id: payload.expenseId, encryptedDetails: encrypted.message, epoch: group.epoch }; }
        if (payload.type === "expense.decision") { path = `/api/v1/tasks/${payload.taskId}/expenses/${payload.expenseId}/state`; body = { state: payload.state, expectedRevision: payload.expectedRevision, encryptedReason: encrypted.message, epoch: group.epoch, idempotencyKey: payload.messageId }; }
        return this.stage(state, { id: payload.messageId, kind: "packet", method: "POST", taskId: payload.taskId, channel: payload.channel, path, body, status: "prepared" });
      }
      case "packet.receive": {
        // The server time is display metadata only; it is stripped so replay comparison covers the authenticated transport fields.
        const { createdAt, ...packet } = command.packet; const group = this.group(state, command.taskId, command.channel); const inboxKey = `${groupId(command.taskId, command.channel)}:${packet.sequence}`;
        if (state.inbox[inboxKey]) { if (JSON.stringify(state.inbox[inboxKey]) !== JSON.stringify(packet)) throw new Error("Packet replay mismatch"); return null; }
        if (packet.sequence !== group.cursor + 1) throw new Error("Packet cursor gap");
        if (packet.epoch >= group.joinEpoch) {
          if (packet.epoch !== group.epoch) throw new Error("Synchronize membership before packet processing");
          try {
            // Rust may return a merged commit state for maliciously labelled packets. It is only a copy.
            const result = this.rust({ op: "group.process", identity: this.identity(state), group_id: groupId(command.taskId, command.channel), group: group.blob, message: packet.ciphertextBase64, expected_aad: messageAad(command.taskId, command.channel, packet.messageId) });
            const accepted = acceptApplicationResult(result, packet, command.taskId, command.channel, this.deviceId, this.userId, state.messages[packet.messageId]);
            await this.domainProof(accepted.message, packet);
            group.blob = accepted.group; state.messages[packet.messageId] = { ...accepted.message, at: accepted.message.at ?? createdAt }; delete group.blocked;
          } catch {
            // Persist only the original blob + an explicit blocked cipher record. No cursor/epoch advance.
            group.blocked = { packet, reason: "application_authentication_or_type_rejected" }; return { blocked: true };
          }
        }
        state.inbox[inboxKey] = packet; group.cursor = packet.sequence;
        const outgoing = state.outbox[packet.messageId]; if (outgoing && outgoing.body.ciphertextBase64 === packet.ciphertextBase64) outgoing.status = "accepted";
        return null;
      }
      case "packet.quarantine": { const group = this.group(state, command.taskId, command.channel); const blocked = group.blocked; if (!blocked || blocked.packet.sequence !== command.sequence || command.sequence !== group.cursor + 1 || blocked.packet.epoch !== group.epoch || (group.quarantined ?? 0) >= 100) throw new Error("Quarantine requires the exact current blocked packet; epoch/cursor gaps cannot be bypassed"); state.inbox[`${groupId(command.taskId, command.channel)}:${command.sequence}`] = blocked.packet; group.cursor = command.sequence; group.quarantined = (group.quarantined ?? 0) + 1; delete group.blocked; return null; }
      case "group.read": { const group = state.groups[groupId(command.taskId, command.channel)]; let verifiedMembers: unknown = null; if (group && !group.removed && state.identity && state.credential) { try { verifiedMembers = this.rust({ op: "group.members", identity: this.identity(state), group_id: groupId(command.taskId, command.channel), group: group.blob }).members; } catch { verifiedMembers = null; } } return { epoch: group?.epoch ?? null, cursor: group?.cursor ?? 0, joinEpoch: group?.joinEpoch ?? null, members: group?.members ?? [], verifiedMembers, pending: group?.pending ?? null, removed: group?.removed ?? false, blocked: group?.blocked ? { sequence: group.blocked.packet.sequence, messageId: group.blocked.packet.messageId, senderDevice: group.blocked.packet.senderDevice, reason: group.blocked.reason } : null, quarantined: group?.quarantined ?? 0, messages: group?.removed ? [] : Object.values(state.messages).filter(row => row.payload.taskId === command.taskId && row.payload.channel === command.channel), outbox: Object.values(state.outbox).filter(row => row.taskId === command.taskId && row.channel === command.channel && row.status !== "accepted") }; }
      case "attachment.seal": {
        const prior = state.files[command.id]; if (prior) { const row = state.outbox[command.id]; if (row.taskId !== command.taskId || row.channel !== command.channel || (command.expenseId && row.body.expenseId !== command.expenseId)) throw new Error("Attachment context mismatch"); if (command.bytes.byteLength) { const digest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", command.bytes)), byte => byte.toString(16).padStart(2, "0")).join(""); if (digest !== prior.plaintextHash) throw new Error("Attachment ID already belongs to a different file; reconcile the original"); } return { metadata: prior.metadata, bytes: await loadCipherFile(this.scope, command.id), epoch: prior.epoch, outbox: row }; }
        if (Object.keys(state.files).length >= 50) throw new Error("Local attachment quota reached");
        const group = this.group(state, command.taskId, command.channel); if (group.pending || group.blocked) throw new Error("Reconcile membership and blocked packets first"); if (command.expenseId && (command.channel !== "FINANCE" || !validUuid(command.expenseId))) throw new Error("Invalid invoice context"); const bytes = new Uint8Array(command.bytes); const mime = sniffFile(bytes); const plaintextHash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", command.bytes)), byte => byte.toString(16).padStart(2, "0")).join("");
        const out = this.rust({ op: "attachment.seal", data: base64(bytes), aad: fileAad(command.taskId, command.channel, command.id) }); bytes.fill(0);
        const cipher = binary(string(out.data), 25 * 1024 * 1024); if (out.version !== 2 || String.fromCharCode(...cipher.subarray(0, 4)) !== "TMA2") throw new Error("Official TMA2 envelope required");
        const metadata = { id: command.id, name: command.name.replace(/[\x00-\x1f/\\]/g, "_").slice(0, 200), mime, size: command.bytes.byteLength, key: string(out.key) }; state.files[command.id] = { metadata, epoch: group.epoch, plaintextHash };
        const outbox = this.stage(state, { id: command.id, kind: "attachment", method: "POST", path: `/api/v1/tasks/${command.taskId}/channels/${command.channel}/attachments/${command.id}?epoch=${group.epoch}${command.expenseId ? `&expenseId=${command.expenseId}` : ""}`, taskId: command.taskId, channel: command.channel, body: { epoch: group.epoch, ...(command.expenseId ? { expenseId: command.expenseId } : {}) }, status: "prepared" }); return { metadata, bytes: cipher.buffer, epoch: group.epoch, outbox };
      }
      case "attachment.open": { const cipher = new Uint8Array(command.bytes); if (cipher.length > 25 * 1024 * 1024 || String.fromCharCode(...cipher.subarray(0, 4)) !== "TMA2") throw new Error("Only bounded TMA2 attachments are accepted"); const out = this.rust({ op: "attachment.open", key: command.metadata.key, data: base64(cipher), aad: fileAad(command.taskId, command.channel, command.metadata.id), allow_legacy: false }); const bytes = binary(string(out.data), 26207981); if (bytes.length !== command.metadata.size || sniffFile(bytes) !== command.metadata.mime) { bytes.fill(0); throw new Error("Decrypted file signature/metadata mismatch"); } return { bytes: bytes.buffer, mime: command.metadata.mime, name: command.metadata.name }; }
    }
  }
}
