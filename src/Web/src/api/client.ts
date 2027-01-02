import { CryptoOperationError } from "../crypto/errors";
export class ApiError extends Error {
  constructor(public readonly status: number, message: string, public readonly code?: string) { super(message); }
}

export function errorMessage(error: unknown): string {
  if (error instanceof CryptoOperationError) return ({ session_required: "يلزم تسجيل دخول صالح للجهاز وصلاحية المصدر الرئيسي.", trust_required: "هذا الجهاز ليس جهاز جذر الثقة أو لا يملك مفتاحه الخاص. افتح الجهاز الذي أنشأ الجذر لاعتماد هذا الجهاز، أو استعد النسخة الاحتياطية المشفرة؛ لا يمكن نسخ شهادة جهاز آخر.", pending_write: "توجد عملية مشفرة غير مؤكدة. صالح الحزمة الأصلية قبل تعديلها أو إعادة التشفير.", membership_required: "يلزم Welcome وعضوية قناة صالحة؛ قد يكون الجهاز ملغى أو غير عضو.", stale_epoch: "لم تتطابق الحقبة أو تسلسل الحزم. زامن الالتزامات والحزم قبل الكتابة.", storage_limit: "تعذر تثبيت الحالة المشفرة أو تجاوزت حدود التخزين/الحجم. لم تُنشر حالة غير محفوظة.", crypto_rejected: "رفضت وحدة التشفير العملية أو فشل تحقق سلامة المحتوى؛ لا يوجد بديل بنص واضح." } as Record<string, string>)[error.code] ?? "تعذرت العملية المشفرة دون بديل غير آمن.";
  if (error instanceof Error && error.message === "A principal must approve this published MLS identity first") return "سيعتمد الجهاز الرئيسي هويته الأولى تلقائياً؛ حدّث الصفحة مرة أخرى إذا كان الخادم لا يزال يعرض الطلب القديم.";
  if (error instanceof Error && error.message === "The primary device has not published an encryption request yet") return "لم يُنشر طلب هوية الجهاز الرئيسي بعد. اضغط تحديث ثم أعد المحاولة.";
  if (error instanceof ApiError) {
    if (error.code === "signed_revocations_required") return "هذا الجهاز معتمد تشفيرياً؛ يلزم إلغاء موقّع من جهاز الجذر عبر صفحة هوية التشفير، لا حذف عادي.";
    if (error.status === 401) return "انتهت الجلسة أو بيانات الدخول غير صحيحة.";
    if (error.status === 403) return "لا تملك صلاحية هذه العملية أو تعذر التحقق الأمني.";
    if (error.status === 429) return "طلبات كثيرة. انتظر قليلاً ثم أعد المحاولة.";
    if (error.status === 409) return "تغيرت البيانات أو لا تسمح الحالة الحالية بالعملية. حدّث البيانات وتحقق من الاستلام السابق ثم أعد المحاولة.";
    if (error.status >= 500) return "الخدمة غير متاحة حالياً. لم يتم عرض بيانات بديلة.";
    return error.message;
  }
  return "تعذر الاتصال بالخدمة. تحقق من الشبكة ثم أعد المحاولة.";
}

/** Cookies and CSRF tokens stay out of persistent browser storage. */
export type ApiMethod = "GET" | "POST" | "PUT" | "DELETE";
export function requestPolicy(method: ApiMethod, body?: unknown, csrfToken?: string): RequestInit {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (method !== "GET") {
    if (!csrfToken?.trim()) throw new ApiError(502, "رمز التحقق الأمني غير متاح.");
    headers["X-CSRF-Token"] = csrfToken;
    if (body !== undefined) headers["Content-Type"] = "application/json";
  }
  return { method, headers, credentials: "same-origin", cache: "no-store", redirect: "error", ...(method !== "GET" && body !== undefined ? { body: JSON.stringify(body) } : {}) };
}

export class ApiClient {
  private recovery: (() => Promise<boolean>) | null = null;
  constructor(private readonly origin: string, private readonly unauthorized: () => void = () => {}) {}
  setRecovery(handler: (() => Promise<boolean>) | null) { this.recovery = handler; }
  private url(path: string) {
    if (!path.startsWith("/api/v1/") || path.includes("\\") || path.includes("#")) throw new Error("Invalid API path");
    const url = new URL(path, this.origin); if (url.origin !== new URL(this.origin).origin || !url.pathname.startsWith("/api/v1/")) throw new Error("Cross-origin or non-API request is forbidden"); return url;
  }
  async upload(path: string, bytes: ArrayBuffer): Promise<unknown> {
    if (bytes.byteLength > 25 * 1024 * 1024) throw new ApiError(413, "الملف المشفر يتجاوز الحد المسموح.");
    const csrf = await this.csrfToken();
    const response = await fetch(this.url(path), { method: "POST", body: bytes, headers: { "Content-Type": "application/octet-stream", "X-CSRF-Token": csrf, Accept: "application/json" }, credentials: "same-origin", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(60000) });
    if (!response.ok) { if (response.status === 401 || response.status === 400) this.csrf = null; if (response.status === 401 && this.recovery && await this.recovery()) throw new ApiError(409, "تم تجديد الجلسة. صالح الملف المشفر المحفوظ قبل إعادة إرساله."); if (response.status === 401) this.unauthorized(); throw new ApiError(response.status, "تعذر إرسال الملف المشفر."); } return await response.json();
  }
  async download(path: string, recovered = false): Promise<ArrayBuffer> {
    const response = await fetch(this.url(path), { credentials: "same-origin", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(60000) });
    if (!response.ok) { if (response.status === 401 && !recovered && this.recovery && await this.recovery()) return this.download(path, true); if (response.status === 401) this.unauthorized(); throw new ApiError(response.status, "تعذر جلب الملف المشفر."); }
    if (!response.body || !response.headers.get("content-type")?.startsWith("application/octet-stream")) throw new ApiError(502, "استجابة الملف غير صالحة.");
    const reader = response.body.getReader(); const chunks: Uint8Array[] = []; let size = 0;
    try { while (true) { const chunk = await reader.read(); if (chunk.done) break; size += chunk.value.length; if (size > 25 * 1024 * 1024) { await reader.cancel(); throw new ApiError(413, "الملف يتجاوز الحد المسموح."); } chunks.push(chunk.value); } } finally { reader.releaseLock(); }
    const result = new Uint8Array(size); let offset = 0; for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.length; } return result.buffer;
  }

  // The CSRF request token is kept in memory only and reused, halving mutation round-trips.
  private csrf: Promise<string> | null = null;
  private csrfToken(signal?: AbortSignal, allowUnauthorized?: boolean): Promise<string> {
    if (!this.csrf) {
      this.csrf = this.request("/api/v1/auth/csrf", { signal, allowUnauthorized }).then(value => {
        if (!isRecord(value) || typeof value.token !== "string" || !value.token.trim()) throw new ApiError(502, "استجابة التحقق الأمني غير صالحة.");
        return value.token;
      });
      this.csrf.catch(() => { this.csrf = null; });
    }
    return this.csrf;
  }
  resetCsrf() { this.csrf = null; }

  async request(path: string, options: { method?: ApiMethod; body?: unknown; signal?: AbortSignal; allowUnauthorized?: boolean; recovered?: boolean; csrfRetried?: boolean; throttled?: boolean } = {}): Promise<unknown> {
    if (!path.startsWith("/api/v1/") || path.includes("\\") || path.includes("#")) throw new Error("Invalid API path");
    const url = new URL(path, this.origin);
    if (url.origin !== new URL(this.origin).origin || !url.pathname.startsWith("/api/v1/")) throw new Error("Cross-origin or non-API request is forbidden");
    const method = options.method ?? "GET";
    const token = method !== "GET" ? await this.csrfToken(options.signal, options.allowUnauthorized) : undefined;
    const signal = options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000);
    const response = await fetch(url, { ...requestPolicy(method, options.body, token), signal });
    if (!response.ok) {
      if (response.status === 401) this.csrf = null;
      if (response.status === 401 && !options.allowUnauthorized && !options.recovered && this.recovery && await this.recovery()) {
        if (method === "GET") return this.request(path, { ...options, recovered: true });
        throw new ApiError(409, "تم تجديد الجلسة. صالح العملية المحفوظة قبل إعادة نفس الطلب؛ لم يُعد إرسال التغيير تلقائياً.");
      }
      if (response.status === 401 && !options.allowUnauthorized) this.unauthorized();
      let code: string | undefined; if (response.headers.get("content-type")?.includes("application/json")) { try { const failure: unknown = await response.json(); if (isRecord(failure) && typeof failure.code === "string" && /^[a-z_]{1,64}$/.test(failure.code)) code = failure.code; } catch { code = undefined; } }
      // Antiforgery rejection happens before any endpoint runs, so one retry with a fresh token cannot duplicate a change.
      if (code === "csrf_validation_failed" && method !== "GET" && !options.csrfRetried) { this.csrf = null; return this.request(path, { ...options, csrfRetried: true }); }
      // Idempotent reads wait for the server-advertised Retry-After once (bounded), instead of hammering the limiter.
      if (response.status === 429 && method === "GET" && !options.throttled) {
        const wait = Math.min(5, Math.max(1, Number(response.headers.get("retry-after")) || 2));
        await new Promise(resolve => setTimeout(resolve, wait * 1000));
        if (!options.signal?.aborted) return this.request(path, { ...options, throttled: true });
      }
      throw new ApiError(response.status, "تعذر تنفيذ الطلب.", code);
    }
    if (response.status === 204) return null;
    if (!response.headers.get("content-type")?.includes("application/json")) throw new ApiError(502, "استجابة الخدمة غير صالحة.");
    try { return await response.json(); } catch { throw new ApiError(502, "استجابة الخدمة غير صالحة."); }
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }
