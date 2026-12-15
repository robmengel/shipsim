// Cloudflare Pages Function: opt-in $0 Workers KV sync for Captain's Log (`shipsim.logbook.v1`).
// Uses Bearer syncKey hashed via Web Crypto SHA-256 (`logbook:<hex>`). Zero KV writes on stale/equal revision.

const MAX_BODY_BYTES = 32_768;

const CORS_HEADERS = {
  'content-type': 'application/json',
  'cache-control': 'no-store, max-age=0',
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, PUT, OPTIONS',
  'access-control-allow-headers': 'content-type, authorization',
};

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: CORS_HEADERS });
}

function getKv(env) {
  if (env?.LOGBOOK_KV && typeof env.LOGBOOK_KV.get === 'function') return env.LOGBOOK_KV;
  if (env?.MP_REGISTRY && typeof env.MP_REGISTRY.get === 'function') return env.MP_REGISTRY;
  if (env?.MAILING_LIST && typeof env.MAILING_LIST.get === 'function') return env.MAILING_LIST;
  return null;
}

function extractBearerKey(request) {
  const auth = request.headers.get('authorization') ?? '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (token.length < 16 || token.length > 64) return null;
  return token;
}

async function deriveKvKey(syncKey) {
  const bytes = new TextEncoder().encode(`shipsim-log-v1:${syncKey}`);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  return `logbook:${hex}`;
}

function validateLogPayload(log) {
  if (!log || typeof log !== 'object' || Array.isArray(log)) return false;
  if (log.version !== 1) return false;
  if (typeof log.revision !== 'number' || !Number.isFinite(log.revision) || log.revision < 0) return false;
  if (!log.stats || typeof log.stats !== 'object' || Array.isArray(log.stats)) return false;
  if (Array.isArray(log.ledger) && log.ledger.length > 100) return false;
  return true;
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function onRequestGet(context) {
  const { request, env } = context;
  const syncKey = extractBearerKey(request);
  if (!syncKey) {
    return jsonResponse({ error: 'Valid Bearer sync key required' }, 401);
  }

  const kv = getKv(env);
  if (!kv) {
    return jsonResponse({ error: 'Logbook KV storage is not configured' }, 503);
  }

  const kvKey = await deriveKvKey(syncKey);
  const existing = await kv.get(kvKey, 'json');
  if (!existing) {
    return jsonResponse({ ok: false, error: 'Not found' }, 404);
  }
  return jsonResponse({ ok: true, log: existing }, 200);
}

export async function onRequestPut(context) {
  const { request, env } = context;
  const syncKey = extractBearerKey(request);
  if (!syncKey) {
    return jsonResponse({ error: 'Valid Bearer sync key required' }, 401);
  }

  const kv = getKv(env);
  if (!kv) {
    return jsonResponse({ error: 'Logbook KV storage is not configured' }, 503);
  }

  const rawText = await request.text();
  if (new TextEncoder().encode(rawText).byteLength > MAX_BODY_BYTES) {
    return jsonResponse({ error: 'Payload exceeds 32 KB limit' }, 413);
  }

  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return jsonResponse({ error: 'Invalid JSON body' }, 400);
  }

  const incoming = parsed?.log ?? parsed;
  if (!validateLogPayload(incoming)) {
    return jsonResponse({ error: 'Invalid CaptainsLog schema' }, 400);
  }

  const kvKey = await deriveKvKey(syncKey);
  const existing = await kv.get(kvKey, 'json');
  if (existing && typeof existing.revision === 'number' && incoming.revision <= existing.revision) {
    return jsonResponse({ ok: true, skipped: true, log: existing }, 200);
  }

  await kv.put(kvKey, JSON.stringify(incoming));
  return jsonResponse({ ok: true, skipped: false, revision: incoming.revision }, 200);
}
