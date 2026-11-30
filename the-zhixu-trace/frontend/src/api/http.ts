import type { Job } from "./contracts";

const base = (import.meta.env.VITE_API_BASE_URL || "/api/v1").replace(
  /\/$/,
  "",
);
export const apiUrl = (path: string) => base + path;
export const id = encodeURIComponent;
export const errorText = (error: unknown) =>
  error instanceof Error ? error.message : "请求失败，请重试。";
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}
export class Http {
  private readonly lifetime = new AbortController();
  constructor(
    private readonly csrf?: string,
    private readonly invalidate?: () => void,
  ) {}
  close() {
    this.lifetime.abort();
  }

  private async request(
    path: string,
    method: string,
    body?: unknown,
    signal?: AbortSignal,
    key?: string,
  ) {
    const headers = new Headers();
    const data =
      body instanceof FormData
        ? body
        : body === undefined
          ? undefined
          : JSON.stringify(body);
    if (typeof data === "string")
      headers.set("Content-Type", "application/json");
    if (method !== "GET" && this.csrf) headers.set("X-CSRF-Token", this.csrf);
    if (key) headers.set("Idempotency-Key", key);
    const response = await fetch(apiUrl(path), {
      method,
      headers,
      body: data,
      credentials: "include",
      signal: signal
        ? AbortSignal.any([signal, this.lifetime.signal])
        : this.lifetime.signal,
    });
    if (!response.ok) {
      const err = await response.json().catch(() => ({}));
      if (response.status === 401 || err.code === "invalid_csrf")
        this.invalidate?.();
      throw new ApiError(
        response.status,
        err.code || "http_error",
        err.message || `服务请求失败（${response.status}）`,
      );
    }
    return response;
  }
  async json<T>(
    path: string,
    method = "GET",
    body?: unknown,
    signal?: AbortSignal,
    key?: string,
  ): Promise<T> {
    const response = await this.request(path, method, body, signal, key);
    if (response.status === 204) return undefined as T;
    return response.json();
  }
  async blob(path: string) {
    return (await this.request(path, "GET")).blob();
  }
  async list<T>(path: string, signal?: AbortSignal): Promise<T[]> {
    const items: T[] = [];
    let cursor: string | null = null;
    do {
      const query = new URLSearchParams({ limit: "100" });
      if (cursor) query.set("cursor", cursor);
      const page: { items: T[]; next_cursor: string | null } = await this.json(
        path + (path.includes("?") ? "&" : "?") + query,
        "GET",
        undefined,
        signal,
      );
      items.push(...page.items);
      cursor = page.next_cursor;
    } while (cursor);
    return items;
  }
  async waitJob(
    jobId: string,
    onStage?: (stage: string) => void,
    signal?: AbortSignal,
    onClaim?: () => void,
  ) {
    const active = signal
      ? AbortSignal.any([this.lifetime.signal, signal])
      : this.lifetime.signal;
    let useStream = typeof EventSource !== "undefined";
    for (;;) {
      const job = await this.json<Job>(
        `/jobs/${id(jobId)}`,
        "GET",
        undefined,
        active,
      );
      if (job.status === "succeeded") return;
      if (job.status === "failed" || job.status === "cancelled")
        throw new Error(job.error || "任务已取消或执行失败。");
      onStage?.(job.stage);
      if (useStream) {
        useStream = false;
        await new Promise<void>((resolve, reject) => {
          const stream = new EventSource(apiUrl("/jobs/" + id(jobId) + "/events"), { withCredentials: true });
          let failures = 0;
          let timer = setTimeout(finish, 60000);
          function received() {
            clearTimeout(timer);
            timer = setTimeout(finish, 60000);
            failures = 0;
          }
          function close() {
            stream.close();
            clearTimeout(timer);
            active.removeEventListener("abort", abort);
          }
          function finish() { close(); resolve(); }
          function abort() { close(); reject(active.reason); }
          stream.addEventListener("heartbeat", received);
          stream.addEventListener("stage", e => {
            received();
            const stage = JSON.parse(e.data).stage;
            if (stage) onStage?.(stage);
          });
          stream.addEventListener("claim", () => { received(); onClaim?.(); });
          for (const event of ["completed", "failed", "cancelled"]) stream.addEventListener(event, finish);
          // Native reconnection carries Last-Event-ID. Read the authoritative job after repeated failures.
          stream.onerror = () => { if (++failures >= 2 || stream.readyState === EventSource.CLOSED) finish(); };
          if (active.aborted) abort();
          else active.addEventListener("abort", abort, { once: true });
        });
        continue;
      }
      await new Promise<void>((resolve, reject) => {
        const abort = () => {
          clearTimeout(timer);
          reject(active.reason);
        };
        const timer = setTimeout(() => {
          active.removeEventListener("abort", abort);
          resolve();
        }, 800);
        if (active.aborted) abort();
        else active.addEventListener("abort", abort, { once: true });
      });
    }
  }
}
export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
