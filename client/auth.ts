export type AuthUser = {
  id: number;
  name: string;
  email: string;
  role: 'customer' | 'product_manager';
  organization_id: number | null;
  organization_name: string | null;
};
export type Session = { user: AuthUser | null; csrfToken: string };

export class ApiError extends Error {
  constructor(message: string, public status: number, public fields: Record<string, string> = {}, public body: Record<string, unknown> = {}) { super(message); }
}

export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(path, { credentials: 'same-origin', cache: 'no-store', ...options });
  if (response.status === 204) return undefined as T;
  let body: unknown;
  try { body = await response.json(); }
  catch (failure) {
    if (options.signal?.aborted) throw failure;
    // Nginx may return an HTML error page before the API is reachable.
    throw new ApiError(response.status >= 500
      ? 'The server is unavailable. Please reload the page and try again.'
      : 'The server returned an unreadable response. Please reload the page and try again.', response.status);
  }
  if (!response.ok) {
    const errorBody = body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : {};
    const fields = errorBody.fields && typeof errorBody.fields === 'object' && !Array.isArray(errorBody.fields)
      ? Object.fromEntries(Object.entries(errorBody.fields).filter(([, value]) => typeof value === 'string')) : {};
    throw new ApiError(typeof errorBody.error === 'string' ? errorBody.error : 'The request could not be completed.', response.status, fields, errorBody);
  }
  return body as T;
}
