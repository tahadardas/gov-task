export class ApiError extends Error {
  constructor(public readonly status: number, message: string) { super(message); }
}

export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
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
  constructor(private readonly origin: string, private readonly unauthorized: () => void = () => {}) {}

  async request(path: string, options: { method?: ApiMethod; body?: unknown; signal?: AbortSignal; allowUnauthorized?: boolean } = {}): Promise<unknown> {
    if (!path.startsWith("/api/v1/") || path.includes("\\") || path.includes("#")) throw new Error("Invalid API path");
    const url = new URL(path, this.origin);
    if (url.origin !== new URL(this.origin).origin || !url.pathname.startsWith("/api/v1/")) throw new Error("Cross-origin or non-API request is forbidden");
    const method = options.method ?? "GET";
    let token: string | undefined;
    if (method !== "GET") {
      const csrf = await this.request("/api/v1/auth/csrf", { signal: options.signal, allowUnauthorized: options.allowUnauthorized });
      if (!isRecord(csrf) || typeof csrf.token !== "string" || !csrf.token.trim()) throw new ApiError(502, "استجابة التحقق الأمني غير صالحة.");
      token = csrf.token;
    }
    const signal = options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000);
    const response = await fetch(url, { ...requestPolicy(method, options.body, token), signal });
    if (!response.ok) {
      if (response.status === 401 && !options.allowUnauthorized) this.unauthorized();
      throw new ApiError(response.status, "تعذر تنفيذ الطلب.");
    }
    if (response.status === 204) return null;
    if (!response.headers.get("content-type")?.includes("application/json")) throw new ApiError(502, "استجابة الخدمة غير صالحة.");
    try { return await response.json(); } catch { throw new ApiError(502, "استجابة الخدمة غير صالحة."); }
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }
