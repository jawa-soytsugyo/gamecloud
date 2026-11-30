const ROOM_TTL_MS = 50000;
const MAX_ROOMS = 30;
const ROOM_CODE_RE = /^[A-Z0-9]{4,12}$/;
const MAP_RE = /^[a-z0-9_-]{2,32}$/i;

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Cache-Control": "no-store"
};

function getMemoryStore() {
  return (globalThis.__gcRooms ||= new Map());
}

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...CORS_HEADERS
    }
  });
}

function normalizeRoomCode(raw) {
  const code = String(raw ?? "").trim().toUpperCase();
  return ROOM_CODE_RE.test(code) ? code : null;
}

function sanitizeHostName(raw) {
  const cleaned = String(raw ?? "")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim()
    .slice(0, 24);
  return cleaned || "Host";
}

function sanitizeMap(raw) {
  const cleaned = String(raw ?? "")
    .trim()
    .replace(/[^a-z0-9_-]/gi, "")
    .slice(0, 32);
  return MAP_RE.test(cleaned) ? cleaned : "de_dust2";
}

function clampPlayerCounts(playersRaw, maxPlayersRaw) {
  const parsedMax = Number.parseInt(maxPlayersRaw, 10);
  const maxPlayers = Number.isFinite(parsedMax) ? Math.min(32, Math.max(2, parsedMax)) : 16;
  const parsedPlayers = Number.parseInt(playersRaw, 10);
  const players = Number.isFinite(parsedPlayers) ? Math.min(maxPlayers, Math.max(1, parsedPlayers)) : 1;
  return { players, maxPlayers };
}

function pruneMemoryRooms(now) {
  const store = getMemoryStore();
  for (const [code, room] of store.entries()) {
    if (!room || now - room.updatedAt > ROOM_TTL_MS) {
      store.delete(code);
    }
  }
  return store;
}

export function onRequestOptions() {
  return new Response(null, {
    status: 204,
    headers: CORS_HEADERS
  });
}

export async function onRequestGet({ env }) {
  const now = Date.now();
  const kv = env?.GAMECLOUD_ROOMS;

  if (kv) {
    const listed = await kv.list({ prefix: "room:", limit: 100 });
    const rooms = [];
    for (const key of listed.keys) {
      const room = key.metadata ?? (await kv.get(key.name, "json"));
      if (room && typeof room.updatedAt === "number" && now - room.updatedAt <= ROOM_TTL_MS) {
        rooms.push(room);
      }
    }
    rooms.sort((a, b) => b.updatedAt - a.updatedAt);
    return jsonResponse({
      ok: true,
      edge: true,
      rooms: rooms.slice(0, MAX_ROOMS)
    });
  }

  const store = pruneMemoryRooms(now);
  const rooms = [...store.values()]
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, MAX_ROOMS);

  return jsonResponse({
    ok: true,
    edge: true,
    rooms
  });
}

export async function onRequestPost({ request, env }) {
  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: "Invalid JSON" }, 400);
  }

  const roomCode = normalizeRoomCode(body?.roomCode);
  if (!roomCode) {
    return jsonResponse({ ok: false, error: "Invalid roomCode" }, 400);
  }

  const hostName = sanitizeHostName(body?.hostName);
  const map = sanitizeMap(body?.map);
  const { players, maxPlayers } = clampPlayerCounts(body?.players, body?.maxPlayers);
  const room = {
    roomCode,
    hostName,
    map,
    players,
    maxPlayers,
    updatedAt: Date.now()
  };

  const kv = env?.GAMECLOUD_ROOMS;
  if (kv) {
    await kv.put(`room:${roomCode}`, JSON.stringify(room), {
      expirationTtl: 60,
      metadata: room
    });
  } else {
    const store = pruneMemoryRooms(room.updatedAt);
    store.set(roomCode, room);
  }

  return jsonResponse({ ok: true, room });
}

export async function onRequestDelete({ request, env }) {
  const url = new URL(request.url);
  const code = normalizeRoomCode(url.searchParams.get("code"));
  if (!code) {
    return jsonResponse({ ok: false, error: "Invalid room code" }, 400);
  }

  const kv = env?.GAMECLOUD_ROOMS;
  if (kv) {
    await kv.delete(`room:${code}`);
  } else {
    getMemoryStore().delete(code);
  }

  return jsonResponse({ ok: true });
}
