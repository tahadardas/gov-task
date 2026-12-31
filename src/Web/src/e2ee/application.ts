import { isRecord } from "../api/client";
import { validUuid } from "../api/management";
import { binary, validatePayload } from "./protocol";
import type { Channel, Message, Packet } from "./types";
/** Pure validation on a returned state copy. No mutation/persistence happens before all checks pass. */
export function acceptApplicationResult(result: unknown, packet: Packet, taskId: string, channel: Channel, deviceId: string, userId: string, local: Message | undefined): { group: string; message: Message } {
  if (!isRecord(result) || !["application", "own_message"].includes(result.kind as string)) throw new Error("Non-application MLS content is forbidden in application transport");
  if (result.epoch !== packet.epoch || typeof result.group !== "string") throw new Error("Authenticated application epoch/state mismatch");
  if (result.kind === "own_message") {
    if (packet.senderDevice !== deviceId || !local || local.senderDevice !== deviceId || local.senderUserId !== userId || local.ciphertext !== packet.ciphertextBase64 || local.epoch !== packet.epoch) throw new Error("Own-message cache cannot be authenticated");
    validatePayload(local.payload, taskId, channel, packet.messageId);
    return { group: result.group, message: { ...local, status: "sent", sequence: packet.sequence } };
  }
  if (!isRecord(result.sender) || result.sender.device_id !== packet.senderDevice || !validUuid(result.sender.user_id) || typeof result.plaintext !== "string") throw new Error("Application sender credential mismatch");
  const payload = validatePayload(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(binary(result.plaintext, 128 * 1024))), taskId, channel, packet.messageId);
  return { group: result.group, message: { payload, senderDevice: packet.senderDevice, senderUserId: result.sender.user_id, sequence: packet.sequence, status: "received", ciphertext: packet.ciphertextBase64, epoch: packet.epoch } };
}
