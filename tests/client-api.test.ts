import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../client/auth';

afterEach(() => vi.unstubAllGlobals());

describe('browser API errors', () => {
  it('turns an HTML gateway failure into an actionable error with its HTTP status', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('<html>Bad Gateway</html>', { status: 502, headers: { 'Content-Type': 'text/html' } })));
    await expect(api('/api/organizations/1/usage')).rejects.toMatchObject({ status: 502, message: 'The server is unavailable. Please reload the page and try again.' });
  });

  it('explains an unreadable successful response instead of exposing a JSON parser error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('<html>Unexpected page</html>', { status: 200 })));
    await expect(api('/api/dashboard')).rejects.toMatchObject({ status: 200, message: 'The server returned an unreadable response. Please reload the page and try again.' });
  });

  it('handles an empty JSON error body without throwing a TypeError', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(null, { status: 400 })));
    await expect(api('/api/billing/preview')).rejects.toMatchObject({ status: 400, message: 'The request could not be completed.', fields: {}, body: {} });
  });

  it('preserves backend validation fields and access explanations', async () => {
    const body = { error: 'Check the highlighted fields.', fields: { email: 'Enter a valid email address.' }, decision: { allowed: false } };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(body, { status: 400 })));
    await expect(api('/api/auth/register')).rejects.toMatchObject({ status: 400, message: body.error, fields: body.fields, body });
  });

  it('accepts a successful response with no body', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 204 })));
    await expect(api('/api/auth/logout', { method: 'POST' })).resolves.toBeUndefined();
  });
});
