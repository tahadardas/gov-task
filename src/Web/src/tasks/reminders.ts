import { ApiError } from "../api/client";
import { validUuid } from "../api/management";
export function reminderRequest(localTime: string, id: string, now = Date.now(), options: { recipientId?: string; repeatEverySeconds?: number; repeatCount?: number } = {}) {
  const time = new Date(localTime); if (!Number.isFinite(time.getTime()) || time.getTime() <= now) throw new ApiError(400, "اختر موعداً صالحاً في المستقبل.");
  if (options.recipientId && !validUuid(options.recipientId)) throw new ApiError(400, "المستلم غير صالح.");
  if (options.repeatEverySeconds !== undefined && (!Number.isSafeInteger(options.repeatEverySeconds) || options.repeatEverySeconds < 60 || options.repeatEverySeconds > 2592000 || !Number.isSafeInteger(options.repeatCount) || options.repeatCount! < 1 || options.repeatCount! > 1000) || options.repeatCount !== undefined && options.repeatEverySeconds === undefined) throw new ApiError(400, "التكرار 60–2592000 ثانية، وعدد المرات 1–1000.");
  return { id, runAt: time.toISOString(), kind: "scheduled" as const, ...options };
}
