// Cloudflare Pages Function: dynamic WebSocket endpoint registry for self-hosted Mac Mini Quick Tunnels.
// Works on the $0 Cloudflare Free Plan using Workers KV (env.MP_REGISTRY) with Cache API fallback.

const LEASE_TTL_SECONDS = 300; // Auto-expire stale tunnel registrations after 5 minutes without heartbeat.
const KV_KEY = 'current_mp_tunnel';
const CACHE_SYNTHETIC_URL = 'https://mp-registry.shipsim.internal/current';
const DEFAULT_STATIC_WS_URL = 'wss://shipsim-mp.tail93925b.ts.net';

const CORS_HEADERS = {
  'content-type': 'application/json',
  'cache-control': 'no-store, max-age=0',
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'content-type, authorization',
};

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: CORS_HEADERS });
}

function getKv(env) {
  if (env.MP_REGISTRY && typeof env.MP_REGISTRY.get === 'function') return env.MP_REGISTRY;
  if (env.MAILING_LIST && typeof env.MAILING_LIST.get === 'function') return env.MAILING_LIST;
  return null;
}

function isValidWssUrl(value) {
  if (typeof value !== 'string' || value.length > 256) return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'wss:' && parsed.hostname.length > 0;
  } catch {
    return false;
  }
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function onRequestGet(context) {
  const { env } = context;
  const kv = getKv(env);
  let record = null;

  if (kv) {
    const raw = await kv.get(KV_KEY);
    if (raw) {
      try {
        record = JSON.parse(raw);
      } catch {
        record = null;
      }
    }
  }

  if (!record && typeof caches !== 'undefined' && caches.default) {
    const cached = await caches.default.match(CACHE_SYNTHETIC_URL);
    if (cached) {
      try {
        record = await cached.json();
      } catch {
        record = null;
      }
    }
  }

  if (!record || !isValidWssUrl(record.wsUrl)) {
    const staticUrl =
      typeof env.DEFAULT_MP_SERVER_URL === 'string' && isValidWssUrl(env.DEFAULT_MP_SERVER_URL.trim())
        ? env.DEFAULT_MP_SERVER_URL.trim()
        : DEFAULT_STATIC_WS_URL;
    return jsonResponse({ wsUrl: staticUrl, online: true, storage: 'static' });
  }

  const ageMs = Date.now() - Number(record.updatedAt ?? 0);
  if (!Number.isFinite(ageMs) || ageMs > LEASE_TTL_SECONDS * 1000) {
    const staticUrl =
      typeof env.DEFAULT_MP_SERVER_URL === 'string' && isValidWssUrl(env.DEFAULT_MP_SERVER_URL.trim())
        ? env.DEFAULT_MP_SERVER_URL.trim()
        : DEFAULT_STATIC_WS_URL;
    return jsonResponse({ wsUrl: staticUrl, online: true, storage: 'static', expired: true });
  }

  return jsonResponse({
    wsUrl: record.wsUrl,
    online: true,
    updatedAt: record.updatedAt,
    storage: kv ? 'kv' : 'edge-cache',
  });
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const expectedSecret = typeof env.MP_PUBLISH_SECRET === 'string' ? env.MP_PUBLISH_SECRET.trim() : '';
  if (!expectedSecret) {
    return jsonResponse(
      { error: 'MP_PUBLISH_SECRET is not configured in Cloudflare Pages environment variables' },
      503,
    );
  }

  const authHeader = request.headers.get('authorization') ?? '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token || token !== expectedSecret) {
    return jsonResponse({ error: 'Unauthorized' }, 401);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON body' }, 400);
  }

  const kv = getKv(env);

  if (body && body.offline === true) {
    if (kv) {
      await kv.delete(KV_KEY);
    }
    if (typeof caches !== 'undefined' && caches.default) {
      await caches.default.delete(CACHE_SYNTHETIC_URL);
    }
    return jsonResponse({ ok: true, online: false });
  }

  const wsUrl = body && typeof body.wsUrl === 'string' ? body.wsUrl.trim() : '';
  if (!isValidWssUrl(wsUrl)) {
    return jsonResponse({ error: 'Expected a valid wss:// URL in wsUrl' }, 400);
  }

  const record = { wsUrl, updatedAt: Date.now() };
  const serialized = JSON.stringify(record);

  if (kv) {
    await kv.put(KV_KEY, serialized, { expirationTtl: LEASE_TTL_SECONDS });
  }

  if (typeof caches !== 'undefined' && caches.default) {
    await caches.default.put(
      CACHE_SYNTHETIC_URL,
      new Response(serialized, {
        headers: {
          'content-type': 'application/json',
          'cache-control': `public, max-age=${LEASE_TTL_SECONDS}`,
        },
      }),
    );
  }

  return jsonResponse({
    ok: true,
    wsUrl,
    ttlSeconds: LEASE_TTL_SECONDS,
    storage: kv ? 'kv' : 'edge-cache',
  });
}
