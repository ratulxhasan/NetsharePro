export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let val = bytes;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val < 10 && idx > 0 ? val.toFixed(1) : Math.round(val)} ${units[idx]}`;
}

export function formatUptime(sec: number): string {
  if (sec <= 0) return '0s';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status = 0) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

type LoadingListener = (activeCount: number) => void;
const loadingListeners = new Set<LoadingListener>();
let activeRequests = 0;

function notifyLoading(delta: number) {
  activeRequests = Math.max(0, activeRequests + delta);
  loadingListeners.forEach((fn) => fn(activeRequests));
}

export function subscribeGlobalLoading(listener: LoadingListener): () => void {
  loadingListeners.add(listener);
  listener(activeRequests);
  return () => {
    loadingListeners.delete(listener);
  };
}

export async function apiRequest<T>(
  url: string,
  token: string | null,
  options: RequestInit & { timeoutMs?: number; silentLoading?: boolean } = {}
): Promise<T> {
  const { timeoutMs = 15000, silentLoading = false, ...fetchOpts } = options;
  const headers = new Headers(fetchOpts.headers || {});
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  if (fetchOpts.body && !(fetchOpts.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs);
  if (!silentLoading) notifyLoading(1);

  try {
    const res = await fetch(url, { ...fetchOpts, headers, signal: controller.signal });
    const text = await res.text();
    let data: unknown = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = { error: text };
    }
    if (!res.ok) {
      const errMsg =
        (data as { error?: string; detail?: string }).error ||
        (data as { detail?: string }).detail ||
        `Request failed (${res.status})`;
      throw new ApiError(errMsg, res.status);
    }
    return data as T;
  } catch (err: unknown) {
    if (err instanceof ApiError) throw err;
    if ((err as Error)?.name === 'AbortError') {
      throw new ApiError('Request timed out after 15s. Please try again.', 408);
    }
    throw new ApiError((err as Error)?.message || 'Network error: unable to reach server.', 0);
  } finally {
    window.clearTimeout(timeoutId);
    if (!silentLoading) notifyLoading(-1);
  }
}

export async function apiDownload(
  url: string,
  token: string | null,
  filename: string,
  timeoutMs = 30000
): Promise<void> {
  const headers = new Headers();
  if (token) headers.set('Authorization', `Bearer ${token}`);

  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs);
  notifyLoading(1);

  try {
    const res = await fetch(url, { headers, signal: controller.signal });
    if (!res.ok) {
      let msg = `Download failed (${res.status})`;
      try {
        const data = await res.json();
        if (data?.error || data?.detail) msg = data.error || data.detail;
      } catch {
        // ignore non-json error body
      }
      throw new ApiError(msg, res.status);
    }
    const blob = await res.blob();
    const blobUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(blobUrl);
  } catch (err: unknown) {
    if (err instanceof ApiError) throw err;
    if ((err as Error)?.name === 'AbortError') {
      throw new ApiError('Download timed out. Please retry.', 408);
    }
    throw new ApiError((err as Error)?.message || 'Download failed due to network error.', 0);
  } finally {
    window.clearTimeout(timeoutId);
    notifyLoading(-1);
  }
}
