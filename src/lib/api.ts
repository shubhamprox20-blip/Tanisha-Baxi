const BASE = import.meta.env.VITE_API_BASE ?? "";

export interface ApiResponse<T = unknown> {
  status: "success" | "error";
  message?: string;
  data?: T;
  [key: string]: unknown;
}

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const AUTH_TOKEN_KEY = "tb_auth_token";
let memoryToken: string | null = null;

export function getAuthToken(): string | null {
  if (memoryToken) return memoryToken;
  try {
    const stored = window.sessionStorage.getItem(AUTH_TOKEN_KEY);
    if (stored) {
      memoryToken = stored;
      return stored;
    }
  } catch {
    // Ignore storage access errors in sandboxed iframes
  }
  return null;
}

export function setAuthToken(token: string | null): void {
  memoryToken = token;
  try {
    if (token) {
      window.sessionStorage.setItem(AUTH_TOKEN_KEY, token);
    } else {
      window.sessionStorage.removeItem(AUTH_TOKEN_KEY);
    }
  } catch {
    // Ignore storage access errors
  }
}

async function request<T = unknown>(
  path: string,
  options: RequestInit = {},
): Promise<ApiResponse<T>> {
  const isForm = options.body instanceof FormData;
  const headers: Record<string, string> = {};
  if (!isForm) {
    headers["Content-Type"] = "application/json";
  }
  if (options.headers && !Array.isArray(options.headers)) {
    Object.assign(headers, options.headers as Record<string, string>);
  }
  const token = getAuthToken();
  if (token && !headers["Authorization"]) {
    headers["Authorization"] = `Bearer ${token}`;
  }

  const method = (options.method ?? "GET").toUpperCase();
  const res = await fetch(`${BASE}/api${path}`, {
    ...options,
    cache: options.cache ?? (method === "GET" ? "no-store" : undefined),
    credentials: "include",
    headers,
  });

  const rawText = await res.text();
  let body: ApiResponse<T>;
  try {
    body = JSON.parse(rawText) as ApiResponse<T>;
  } catch {
    const cleanText = rawText
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 140);
    throw new ApiError(
      res.status,
      cleanText && !rawText.trim().startsWith("<")
        ? cleanText
        : `Server returned status ${res.status}. Please try again.`,
    );
  }

  if (!res.ok || body.status === "error") {
    throw new ApiError(res.status, body.message || "Request failed.");
  }

  if (
    (path === "/auth/login" ||
      path === "/auth/register" ||
      path === "/auth/google") &&
    typeof body.token === "string"
  ) {
    setAuthToken(body.token);
  } else if (path === "/auth/logout") {
    setAuthToken(null);
  }

  return body;
}

export const api = {
  get: <T = unknown>(path: string) => request<T>(path),
  post: <T = unknown>(path: string, data?: unknown) =>
    request<T>(path, {
      method: "POST",
      body:
        data instanceof FormData
          ? data
          : data
            ? JSON.stringify(data)
            : undefined,
    }),
  put: <T = unknown>(path: string, data?: unknown) =>
    request<T>(path, {
      method: "PUT",
      body: data ? JSON.stringify(data) : undefined,
    }),
  del: <T = unknown>(path: string) => request<T>(path, { method: "DELETE" }),
};

/** Absolute URL for an uploaded image path returned by the API (e.g. Cloudflare CDN URL or /api/media/...). */
export function assetUrl(path: string): string {
  const trimmed = path.trim();
  if (!trimmed || /^(javascript|data|vbscript):/i.test(trimmed)) return "";
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (trimmed.startsWith("/api/media/") || trimmed.startsWith("/uploads/"))
    return `${BASE}${trimmed}`;
  return trimmed;
}
