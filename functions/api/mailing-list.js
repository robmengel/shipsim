// Cloudflare Pages Function: lightweight $0 mailing list signup & admin export.
// Stores subscribers in Workers KV (env.MAILING_LIST, or falls back to env.MP_REGISTRY)
// under `mailing_list:<normalized-email>` keys.

const KEY_PREFIX = 'mailing_list:';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const CORS_HEADERS = {
  'content-type': 'application/json',
  'cache-control': 'no-store, max-age=0',
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS',
  'access-control-allow-headers': 'content-type, authorization',
};

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: CORS_HEADERS });
}

function getKv(env) {
  if (env.MAILING_LIST && typeof env.MAILING_LIST.put === 'function') return env.MAILING_LIST;
  if (env.MP_REGISTRY && typeof env.MP_REGISTRY.put === 'function') return env.MP_REGISTRY;
  return null;
}

function normalizeEmail(raw) {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim().toLowerCase();
  if (trimmed.length < 5 || trimmed.length > 254) return '';
  return EMAIL_RE.test(trimmed) ? trimmed : '';
}

function checkAdminAuth(request, env) {
  const secret =
    (typeof env.MAILING_LIST_ADMIN_SECRET === 'string' && env.MAILING_LIST_ADMIN_SECRET.trim()) ||
    (typeof env.MP_PUBLISH_SECRET === 'string' && env.MP_PUBLISH_SECRET.trim()) ||
    '';
  if (!secret) {
    return { ok: false, status: 503, error: 'Admin secret (MAILING_LIST_ADMIN_SECRET or MP_PUBLISH_SECRET) not configured' };
  }
  const auth = request.headers.get('authorization') ?? '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!token || token !== secret) {
    return { ok: false, status: 401, error: 'Unauthorized' };
  }
  return { ok: true };
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function onRequestPost(context) {
  const { request, env } = context;

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON body' }, 400);
  }

  // Silently swallow simple bot submissions that fill the hidden honeypot field.
  if (body && typeof body.website === 'string' && body.website.trim().length > 0) {
    return jsonResponse({ ok: true });
  }

  const email = normalizeEmail(body?.email);
  if (!email) {
    return jsonResponse({ error: 'Please enter a valid email address.' }, 400);
  }

  const kv = getKv(env);
  if (!kv) {
    return jsonResponse(
      { error: 'Mailing list storage is not configured yet (bind MAILING_LIST KV in Cloudflare Pages).' },
      503,
    );
  }

  const key = `${KEY_PREFIX}${email}`;
  const existing = await kv.get(key);
  if (existing) {
    return jsonResponse({ ok: true, alreadySubscribed: true, email });
  }

  const record = {
    email,
    subscribedAt: new Date().toISOString(),
    source: typeof body?.source === 'string' ? body.source.slice(0, 32) : 'lobby',
  };
  await kv.put(key, JSON.stringify(record));

  return jsonResponse({ ok: true, alreadySubscribed: false, email }, 201);
}

export async function onRequestGet(context) {
  const { request, env } = context;
  const auth = checkAdminAuth(request, env);
  if (!auth.ok) return jsonResponse({ error: auth.error }, auth.status);

  const kv = getKv(env);
  if (!kv) {
    return jsonResponse({ error: 'MAILING_LIST KV binding is not configured' }, 503);
  }

  const keys = [];
  let cursor;
  do {
    const page = await kv.list({ prefix: KEY_PREFIX, ...(cursor ? { cursor } : {}) });
    for (const k of page.keys) keys.push(k.name);
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);

  const subscribers = [];
  for (const key of keys) {
    const raw = await kv.get(key);
    if (!raw) continue;
    try {
      subscribers.push(JSON.parse(raw));
    } catch {
      subscribers.push({ email: key.slice(KEY_PREFIX.length), subscribedAt: null });
    }
  }
  subscribers.sort((a, b) => String(a.subscribedAt ?? '').localeCompare(String(b.subscribedAt ?? '')));

  const url = new URL(request.url);
  if (url.searchParams.get('format') === 'csv') {
    const lines = ['email,subscribedAt,source'];
    for (const s of subscribers) {
      const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      lines.push(`${esc(s.email)},${esc(s.subscribedAt)},${esc(s.source ?? '')}`);
    }
    return new Response(`${lines.join('\n')}\n`, {
      status: 200,
      headers: {
        ...CORS_HEADERS,
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': 'attachment; filename="shipsim-mailing-list.csv"',
      },
    });
  }

  return jsonResponse({ count: subscribers.length, subscribers });
}

export async function onRequestDelete(context) {
  const { request, env } = context;
  const auth = checkAdminAuth(request, env);
  if (!auth.ok) return jsonResponse({ error: auth.error }, auth.status);

  const kv = getKv(env);
  if (!kv) {
    return jsonResponse({ error: 'MAILING_LIST KV binding is not configured' }, 503);
  }

  const url = new URL(request.url);
  const email = normalizeEmail(url.searchParams.get('email'));
  if (!email) {
    return jsonResponse({ error: 'Provide a valid ?email= query parameter' }, 400);
  }

  await kv.delete(`${KEY_PREFIX}${email}`);
  return jsonResponse({ ok: true, removed: email });
}
