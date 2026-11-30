/**
 * GameCloud CS 1.6 Cross-Country P2P WebRTC Multiplayer & Xash3D UDP Bridge.
 * Zero backend servers: uses public MQTT-over-WSS brokers for room-code signaling
 * (with manual base64 offer/answer fallback) and unreliable UDP RTCDataChannels
 * mapped directly to Xash3D's _sendto_js / _recvfrom_js ABI.
 */

export const ICE_SERVERS = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun1.l.google.com:19302" },
  { urls: "stun:stun2.l.google.com:19302" },
  { urls: "stun:stun.cloudflare.com:3478" }
];

export const MQTT_BROKERS = [
  "wss://broker.emqx.io:8084/mqtt",
  "wss://broker.hivemq.com:8884/mqtt"
];

const TOPIC_PREFIX = "gamecloud/cs16/mp1";
const HOST_VIRTUAL_IP = [10, 10, 0, 1];
const HOST_VIRTUAL_IP_STR = "10.10.0.1";
const HOST_PORT = 27015;
const CLIENT_PORT = 27005;
const MAX_PEERS = 15;
const MAX_PEER_SLOT = 32;
const MAX_PACKETS = 256;
const PING_INTERVAL_MS = 25000;
const EAGAIN_ERRNO = 6; // WASI/Emscripten EAGAIN & EWOULDBLOCK in xash-cs.js

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function normalizeRoomCode(code) {
  return String(code || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
}

function randomId(len = 10) {
  const chars = "0123456789abcdefghijklmnopqrstuvwxyz";
  if (typeof crypto !== "undefined" && crypto.getRandomValues) {
    const bytes = new Uint8Array(len);
    crypto.getRandomValues(bytes);
    let out = "";
    for (let i = 0; i < len; i++) out += chars[bytes[i] % chars.length];
    return out;
  }
  let out = "";
  for (let i = 0; i < len; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

function encodeBase64Json(obj) {
  const bytes = textEncoder.encode(JSON.stringify(obj));
  if (typeof Buffer !== "undefined" && typeof btoa !== "function") {
    return Buffer.from(bytes).toString("base64");
  }
  let bin = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(bin);
}

function decodeBase64Json(code) {
  const cleaned = String(code || "")
    .trim()
    .replace(/\s+/g, "")
    .replace(/-/g, "+")
    .replace(/_/g, "/");
  if (!cleaned) {
    throw new Error("Kod bo'sh.");
  }
  const padded = cleaned.length % 4 === 0 ? cleaned : cleaned + "=".repeat(4 - (cleaned.length % 4));
  let bytes;
  if (typeof Buffer !== "undefined" && typeof atob !== "function") {
    bytes = new Uint8Array(Buffer.from(padded, "base64"));
  } else {
    const bin = atob(padded);
    bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  }
  return JSON.parse(textDecoder.decode(bytes));
}

function toUint8Array(data) {
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data)) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  }
  return new Uint8Array(data);
}

/**
 * Fixed-capacity O(1) circular ring queue for incoming UDP packets.
 * Drops the oldest packet when full so real-time multiplayer never accumulates stale lag.
 */
export class PacketRingQueue {
  constructor(capacity = MAX_PACKETS) {
    this.capacity = capacity;
    this.slots = new Array(capacity).fill(null);
    this.head = 0;
    this.tail = 0;
    this.count = 0;
  }

  push(packet) {
    if (this.count === this.capacity) {
      this.slots[this.head] = null;
      this.head = (this.head + 1) % this.capacity;
      this.count--;
    }
    this.slots[this.tail] = packet;
    this.tail = (this.tail + 1) % this.capacity;
    this.count++;
  }

  pull() {
    if (this.count === 0) return null;
    const packet = this.slots[this.head];
    this.slots[this.head] = null;
    this.head = (this.head + 1) % this.capacity;
    this.count--;
    return packet;
  }

  clear() {
    this.slots.fill(null);
    this.head = 0;
    this.tail = 0;
    this.count = 0;
  }
}

/**
 * Minimal, zero-dependency MQTT v3.1.1 wire codec (CONNECT, SUBSCRIBE, PUBLISH, PINGREQ, DISCONNECT).
 */
export const MqttPacketCodec = {
  encodeRemainingLength(len) {
    const out = [];
    let x = len >>> 0;
    do {
      let byte = x % 128;
      x = Math.floor(x / 128);
      if (x > 0) byte |= 0x80;
      out.push(byte);
    } while (x > 0);
    return out;
  },

  decodeRemainingLength(buf, offset) {
    let multiplier = 1;
    let value = 0;
    let pos = offset;
    while (true) {
      if (pos >= buf.length) return null;
      const encoded = buf[pos++];
      value += (encoded & 0x7f) * multiplier;
      if ((encoded & 0x80) === 0) {
        return { length: value, nextOffset: pos };
      }
      multiplier *= 128;
      if (multiplier > 128 * 128 * 128) {
        throw new Error("Malformed MQTT remaining length");
      }
    }
  },

  encodeUtf8String(str) {
    const bytes = textEncoder.encode(String(str));
    if (bytes.length > 0xffff) {
      throw new Error("MQTT string exceeds 65535 bytes");
    }
    const out = new Uint8Array(2 + bytes.length);
    out[0] = (bytes.length >> 8) & 0xff;
    out[1] = bytes.length & 0xff;
    out.set(bytes, 2);
    return out;
  },

  buildPacket(headerByte, bodyParts) {
    let bodyLen = 0;
    for (const part of bodyParts) bodyLen += part.length;
    const remBytes = MqttPacketCodec.encodeRemainingLength(bodyLen);
    const out = new Uint8Array(1 + remBytes.length + bodyLen);
    out[0] = headerByte;
    out.set(remBytes, 1);
    let offset = 1 + remBytes.length;
    for (const part of bodyParts) {
      out.set(part, offset);
      offset += part.length;
    }
    return out;
  },

  encodeConnect({ clientId, keepAlive = 60 } = {}) {
    const varHeader = new Uint8Array([
      0x00, 0x04, 0x4d, 0x51, 0x54, 0x54, // "MQTT"
      0x04, // Protocol Level 4 (v3.1.1)
      0x02, // Clean Session
      (keepAlive >> 8) & 0xff,
      keepAlive & 0xff
    ]);
    const cid = MqttPacketCodec.encodeUtf8String(clientId || `gc_${randomId(12)}`);
    return MqttPacketCodec.buildPacket(0x10, [varHeader, cid]);
  },

  encodeSubscribe({ packetId, topic, qos = 0 }) {
    const pid = new Uint8Array([(packetId >> 8) & 0xff, packetId & 0xff]);
    const topicBytes = MqttPacketCodec.encodeUtf8String(topic);
    const qosByte = new Uint8Array([qos & 0x03]);
    // MQTT 3.1.1 requires fixed header flags = 0x02 for SUBSCRIBE -> 0x82
    return MqttPacketCodec.buildPacket(0x82, [pid, topicBytes, qosByte]);
  },

  encodePublish({ topic, payload, retain = false }) {
    const topicBytes = MqttPacketCodec.encodeUtf8String(topic);
    const payloadBytes = typeof payload === "string" ? textEncoder.encode(payload) : toUint8Array(payload);
    const header = 0x30 | (retain ? 0x01 : 0x00);
    return MqttPacketCodec.buildPacket(header, [topicBytes, payloadBytes]);
  },

  encodePubAck(packetId) {
    return new Uint8Array([0x40, 0x02, (packetId >> 8) & 0xff, packetId & 0xff]);
  },

  encodePingReq() {
    return new Uint8Array([0xc0, 0x00]);
  },

  encodePingResp() {
    return new Uint8Array([0xd0, 0x00]);
  },

  encodeDisconnect() {
    return new Uint8Array([0xe0, 0x00]);
  },

  decodePackets(buf) {
    const packets = [];
    let offset = 0;

    while (offset + 2 <= buf.length) {
      const header = buf[offset];
      const rem = MqttPacketCodec.decodeRemainingLength(buf, offset + 1);
      if (!rem) break;

      const totalEnd = rem.nextOffset + rem.length;
      if (totalEnd > buf.length) break;

      const type = (header >> 4) & 0x0f;
      const flags = header & 0x0f;
      const bodyStart = rem.nextOffset;

      if (type === 2 && rem.length >= 2) {
        packets.push({
          type: "connack",
          sessionPresent: Boolean(buf[bodyStart] & 0x01),
          returnCode: buf[bodyStart + 1]
        });
      } else if (type === 3) {
        const qos = (flags >> 1) & 0x03;
        const topicLen = (buf[bodyStart] << 8) | buf[bodyStart + 1];
        const topicStart = bodyStart + 2;
        const topicEnd = topicStart + topicLen;
        if (topicEnd <= totalEnd) {
          const topic = textDecoder.decode(buf.subarray(topicStart, topicEnd));
          let payloadStart = topicEnd;
          let packetId = null;
          if (qos > 0 && payloadStart + 2 <= totalEnd) {
            packetId = (buf[payloadStart] << 8) | buf[payloadStart + 1];
            payloadStart += 2;
          }
          const payload = buf.slice(payloadStart, totalEnd);
          packets.push({
            type: "publish",
            dup: Boolean(flags & 0x08),
            qos,
            retain: Boolean(flags & 0x01),
            packetId,
            topic,
            payload
          });
        }
      } else if (type === 4 && rem.length >= 2) {
        packets.push({
          type: "puback",
          packetId: (buf[bodyStart] << 8) | buf[bodyStart + 1]
        });
      } else if (type === 9 && rem.length >= 2) {
        packets.push({
          type: "suback",
          packetId: (buf[bodyStart] << 8) | buf[bodyStart + 1],
          returnCodes: Array.from(buf.subarray(bodyStart + 2, totalEnd))
        });
      } else if (type === 12) {
        packets.push({ type: "pingreq" });
      } else if (type === 13) {
        packets.push({ type: "pingresp" });
      }

      offset = totalEnd;
    }

    return { packets, consumed: offset };
  }
};

/**
 * Lightweight MQTT v3.1.1 over WebSocket signaling transport with broker auto-failover.
 */
class MqttWsClient {
  constructor({ onMessage, onClose, onError } = {}) {
    this.onMessage = onMessage || (() => {});
    this.onClose = onClose || (() => {});
    this.onError = onError || (() => {});
    this.ws = null;
    this.rxBuf = new Uint8Array(0);
    this.nextPacketId = 1;
    this.pendingSubAcks = new Map();
    this.pingTimer = null;
    this.brokerUrl = null;
    this.closed = false;
  }

  async connect(brokers = MQTT_BROKERS, { connectTimeoutMs = 5000 } = {}) {
    let lastError = null;
    for (const url of brokers) {
      if (this.closed) throw new Error("Signaling closed");
      try {
        await this._connectSingle(url, connectTimeoutMs);
        this.brokerUrl = url;
        return url;
      } catch (err) {
        lastError = err;
      }
    }
    throw lastError || new Error("Barcha MQTT signal serverlariga ulanib bo'lmadi.");
  }

  _connectSingle(url, timeoutMs) {
    return new Promise((resolve, reject) => {
      if (typeof WebSocket !== "function") {
        reject(new Error("WebSocket mavjud emas."));
        return;
      }

      let settled = false;
      let timer = null;
      const ws = new WebSocket(url, "mqtt");
      ws.binaryType = "arraybuffer";

      const cleanup = () => {
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
      };

      const fail = (err) => {
        if (settled) return;
        settled = true;
        cleanup();
        try {
          ws.close();
        } catch {
          // Ignore
        }
        reject(err);
      };

      timer = setTimeout(() => fail(new Error(`MQTT timeout (${url})`)), timeoutMs);

      ws.onopen = () => {
        try {
          ws.send(
            MqttPacketCodec.encodeConnect({
              clientId: `gc${randomId(14)}`,
              keepAlive: 60
            })
          );
        } catch (err) {
          fail(err);
        }
      };

      ws.onerror = () => {
        fail(new Error(`MQTT WebSocket error (${url})`));
      };

      ws.onclose = () => {
        if (!settled) {
          fail(new Error(`MQTT closed before CONNACK (${url})`));
        } else if (this.ws === ws) {
          this._stopPing();
          this.ws = null;
          if (!this.closed) {
            this.onClose();
          }
        }
      };

      ws.onmessage = (ev) => {
        const chunk = toUint8Array(ev.data);
        const merged = new Uint8Array(this.rxBuf.length + chunk.length);
        merged.set(this.rxBuf, 0);
        merged.set(chunk, this.rxBuf.length);
        this.rxBuf = merged;

        let decoded;
        try {
          decoded = MqttPacketCodec.decodePackets(this.rxBuf);
        } catch (err) {
          this.rxBuf = new Uint8Array(0);
          if (!settled) fail(err);
          else this.onError(err);
          return;
        }

        if (decoded.consumed > 0) {
          this.rxBuf = this.rxBuf.slice(decoded.consumed);
        }

        for (const pkt of decoded.packets) {
          if (pkt.type === "connack") {
            if (!settled) {
              if (pkt.returnCode === 0) {
                settled = true;
                cleanup();
                this.ws = ws;
                this._startPing();
                resolve(url);
              } else {
                fail(new Error(`MQTT CONNACK rejected: ${pkt.returnCode}`));
                return;
              }
            }
          } else if (pkt.type === "suback") {
            const pending = this.pendingSubAcks.get(pkt.packetId);
            if (pending) {
              this.pendingSubAcks.delete(pkt.packetId);
              clearTimeout(pending.timer);
              if (pkt.returnCodes.some((c) => c === 0x80)) {
                pending.reject(new Error("MQTT SUBSCRIBE rejected"));
              } else {
                pending.resolve();
              }
            }
          } else if (pkt.type === "publish") {
            if (pkt.qos === 1 && pkt.packetId != null && this.ws?.readyState === WebSocket.OPEN) {
              this.ws.send(MqttPacketCodec.encodePubAck(pkt.packetId));
            }
            this.onMessage(pkt.topic, textDecoder.decode(pkt.payload));
          } else if (pkt.type === "pingreq" && this.ws?.readyState === WebSocket.OPEN) {
            this.ws.send(MqttPacketCodec.encodePingResp());
          }
        }
      };
    });
  }

  _startPing() {
    this._stopPing();
    this.pingTimer = setInterval(() => {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        try {
          this.ws.send(MqttPacketCodec.encodePingReq());
        } catch {
          // Ignore send errors; onclose handles teardown
        }
      }
    }, PING_INTERVAL_MS);
  }

  _stopPing() {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  subscribe(topic, timeoutMs = 5000) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error("MQTT ulanmagan."));
    }
    const packetId = this.nextPacketId;
    this.nextPacketId = this.nextPacketId >= 0xffff ? 1 : this.nextPacketId + 1;

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingSubAcks.delete(packetId);
        reject(new Error(`MQTT SUBSCRIBE timeout (${topic})`));
      }, timeoutMs);
      this.pendingSubAcks.set(packetId, { resolve, reject, timer });
      try {
        this.ws.send(MqttPacketCodec.encodeSubscribe({ packetId, topic, qos: 0 }));
      } catch (err) {
        this.pendingSubAcks.delete(packetId);
        clearTimeout(timer);
        reject(err);
      }
    });
  }

  publish(topic, data) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    const payload = typeof data === "string" ? data : JSON.stringify(data);
    this.ws.send(MqttPacketCodec.encodePublish({ topic, payload }));
    return true;
  }

  close() {
    this.closed = true;
    this._stopPing();
    for (const pending of this.pendingSubAcks.values()) {
      clearTimeout(pending.timer);
      pending.reject(new Error("MQTT closed"));
    }
    this.pendingSubAcks.clear();
    if (this.ws) {
      try {
        if (this.ws.readyState === WebSocket.OPEN) {
          this.ws.send(MqttPacketCodec.encodeDisconnect());
        }
        this.ws.close();
      } catch {
        // Ignore
      }
      this.ws = null;
    }
    this.rxBuf = new Uint8Array(0);
  }
}

/**
 * Real cross-country P2P multiplayer engine for Counter-Strike 1.6 (Xash3D-FWGS WASM).
 */
export class GameCloudMultiplayer {
  static generateRoomCode() {
    if (typeof crypto !== "undefined" && crypto.getRandomValues) {
      const buf = new Uint16Array(1);
      crypto.getRandomValues(buf);
      return `GC${1000 + (buf[0] % 9000)}`;
    }
    return `GC${Math.floor(1000 + Math.random() * 9000)}`;
  }

  constructor(opts = {}) {
    this.onStatus = opts.onStatus || (() => {});
    this.onPeerCountChange = opts.onPeerCountChange || (() => {});
    this.onRoomMeta = opts.onRoomMeta || (() => {});
    this.onConnected = opts.onConnected || (() => {});
    this.onError = opts.onError || (() => {});

    this.em = null;
    this._memBuffer = null;
    this._heapU8 = null;
    this._heap16 = null;
    this._heap32 = null;
    this._heapU32 = null;
    this._origFsRead = null;
    this._origFsWrite = null;

    this.incoming = new PacketRingQueue(MAX_PACKETS);
    this.role = "none"; // "none" | "host" | "client"
    this.roomCode = null;
    this.map = "de_dust2";
    this.hostName = "Host";
    this.clientId = `c_${randomId(10)}`;
    this.maxPeers = MAX_PEERS;

    // Host state
    this.peersById = new Map();
    this.peersByClientId = new Map();

    // Client state
    this.hostPc = null;
    this.hostChannel = null;
    this.hostPendingIce = [];
    this.hostRemoteDescSet = false;

    // Signaling state
    this.mqtt = null;
    this._destroyed = false;
    this._lastPeerCount = 0;
  }

  // ---------------------------------------------------------------------------
  // Xash3D-FWGS Emscripten UDP Packet Bridge
  // ---------------------------------------------------------------------------

  init(em) {
    this.em = em;
    this._captureFromEm(em);

    // vendor/cs16-wasm/xash-cs.js keeps HEAPU8/wasmMemory module-scoped unless Module.wasmMemory is passed,
    // but Emscripten's doReadv/doWritev always pass HEAP8 as the buffer argument into FS.read / FS.write.
    if (!this._getHeapViews() && em?.FS && !this._origFsWrite) {
      const fs = em.FS;
      const self = this;
      if (typeof fs.write === "function") {
        this._origFsWrite = fs.write.bind(fs);
        fs.write = function wrappedFsWrite(stream, buffer, offset, length, position, canOwn) {
          self._maybeCaptureHeapBuffer(buffer);
          return self._origFsWrite(stream, buffer, offset, length, position, canOwn);
        };
      }
      if (typeof fs.read === "function") {
        this._origFsRead = fs.read.bind(fs);
        fs.read = function wrappedFsRead(stream, buffer, offset, length, position) {
          self._maybeCaptureHeapBuffer(buffer);
          return self._origFsRead(stream, buffer, offset, length, position);
        };
      }
    }
  }

  _maybeCaptureHeapBuffer(buffer) {
    if (
      buffer instanceof Int8Array &&
      buffer.buffer instanceof ArrayBuffer &&
      buffer.buffer.byteLength >= 1024 * 1024 &&
      buffer.buffer !== this._memBuffer
    ) {
      this._setBufferViews(buffer.buffer);
    }
  }

  _setBufferViews(ab) {
    this._memBuffer = ab;
    this._heapU8 = new Uint8Array(ab);
    this._heap16 = new Int16Array(ab);
    this._heap32 = new Int32Array(ab);
    this._heapU32 = new Uint32Array(ab);
  }

  _captureFromEm(em) {
    if (!em) return;
    if (em.HEAPU8 && em.HEAPU8.buffer && em.HEAPU8.buffer.byteLength > 0) {
      if (em.HEAPU8.buffer !== this._memBuffer) {
        this._memBuffer = em.HEAPU8.buffer;
        this._heapU8 = em.HEAPU8;
        this._heap16 = em.HEAP16 || new Int16Array(this._memBuffer);
        this._heap32 = em.HEAP32 || new Int32Array(this._memBuffer);
        this._heapU32 = em.HEAPU32 || new Uint32Array(this._memBuffer);
      }
      return;
    }
    if (em.wasmMemory?.buffer && em.wasmMemory.buffer.byteLength > 0) {
      if (em.wasmMemory.buffer !== this._memBuffer) {
        this._setBufferViews(em.wasmMemory.buffer);
      }
    }
  }

  _getHeapViews() {
    const em = this.em;
    if (!em) return null;

    if (em.HEAPU8 && em.HEAPU8.buffer && em.HEAPU8.buffer.byteLength > 0) {
      if (em.HEAPU8 !== this._heapU8) {
        this._captureFromEm(em);
      }
      return {
        u8: this._heapU8,
        i16: this._heap16,
        i32: this._heap32,
        u32: this._heapU32
      };
    }

    if (em.wasmMemory?.buffer && em.wasmMemory.buffer.byteLength > 0) {
      if (em.wasmMemory.buffer !== this._memBuffer) {
        this._setBufferViews(em.wasmMemory.buffer);
      }
      return {
        u8: this._heapU8,
        i16: this._heap16,
        i32: this._heap32,
        u32: this._heapU32
      };
    }

    if (this._memBuffer && this._memBuffer.byteLength > 0) {
      return {
        u8: this._heapU8,
        i16: this._heap16,
        i32: this._heap32,
        u32: this._heapU32
      };
    }

    return null;
  }

  _setErrnoEagain() {
    const em = this.em;
    if (!em) return;
    try {
      if (typeof em._errno_location === "function" && typeof em.setValue === "function") {
        const ptr = em._errno_location();
        if (ptr) em.setValue(ptr, EAGAIN_ERRNO, "i32");
      } else if (typeof em.ccall === "function" && typeof em.setValue === "function") {
        const ptr = em.ccall("getErrnoLocation", "number", [], []);
        if (ptr) em.setValue(ptr, EAGAIN_ERRNO, "i32");
      }
    } catch {
      // Optional errno update; -1 return is sufficient when unavailable
    }
  }

  recvfrom(sockfd, buf, len, flags, src_addr, addrlen) {
    const packet = this.incoming.pull();
    if (!packet) {
      this._setErrnoEagain();
      return -1;
    }

    const views = this._getHeapViews();
    if (!views) {
      return -1;
    }

    const u8 = packet.data instanceof Uint8Array ? packet.data : toUint8Array(packet.data);
    const copyLen = Math.max(0, Math.min(len | 0, u8.length));
    if (copyLen > 0 && buf) {
      views.u8.set(u8.subarray(0, copyLen), buf >>> 0);
    }

    if (src_addr) {
      const addr = src_addr >>> 0;
      const port = packet.port & 0xffff;
      if ((addr & 1) === 0) {
        views.i16[addr >> 1] = 2; // AF_INET
      } else {
        views.u8[addr] = 2;
        views.u8[addr + 1] = 0;
      }
      views.u8[addr + 2] = (port >> 8) & 0xff;
      views.u8[addr + 3] = port & 0xff;
      views.u8[addr + 4] = packet.ip[0] & 0xff;
      views.u8[addr + 5] = packet.ip[1] & 0xff;
      views.u8[addr + 6] = packet.ip[2] & 0xff;
      views.u8[addr + 7] = packet.ip[3] & 0xff;
      views.u8.fill(0, addr + 8, addr + 16);
    }

    if (addrlen) {
      views.i32[(addrlen >>> 0) >> 2] = 16;
    }

    return copyLen;
  }

  sendto(sockfd, packets, sizes, packet_count, seq_num, to, to_len) {
    if (!to || packet_count <= 0) return 0;
    const views = this._getHeapViews();
    if (!views) return 0;

    const toPtr = to >>> 0;
    const port = (views.u8[toPtr + 2] << 8) | views.u8[toPtr + 3];
    const ip0 = views.u8[toPtr + 4];
    const ip1 = views.u8[toPtr + 5];
    const ip2 = views.u8[toPtr + 6];
    const ip3 = views.u8[toPtr + 7];

    // Ignore loopback traffic; Xash3D handles localhost internally
    if (ip0 === 127) {
      return 0;
    }

    let targetChannel = null;
    if (this.role === "host") {
      if (ip0 === 10 && ip1 === 10 && ip2 === 0 && ip3 >= 2 && ip3 <= MAX_PEER_SLOT) {
        const peer = this.peersById.get(ip3);
        if (peer?.dc?.readyState === "open") {
          targetChannel = peer.dc;
        }
      }
    } else if (this.role === "client") {
      // Client routes 10.10.0.1 (or any non-loopback IP) straight to Host's DataChannel
      if (this.hostChannel?.readyState === "open") {
        targetChannel = this.hostChannel;
      }
    }

    const packetsBase = (packets >>> 0) >> 2;
    const sizesBase = (sizes >>> 0) >> 2;
    let totalBytes = 0;

    for (let i = 0; i < packet_count; i++) {
      const pktPtr = views.u32[packetsBase + i] >>> 0;
      const pktSize = views.i32[sizesBase + i] | 0;
      if (!pktPtr || pktSize <= 0) continue;

      totalBytes += pktSize;
      if (targetChannel) {
        try {
          if (targetChannel.bufferedAmount < 512 * 1024) {
            const copy = new Uint8Array(views.u8.subarray(pktPtr, pktPtr + pktSize));
            targetChannel.send(copy);
          }
        } catch {
          // Drop packet on transient DataChannel backpressure/close
        }
      }
    }

    // Keep port referenced for diagnostics/lint clarity
    void port;
    return totalBytes;
  }

  // ---------------------------------------------------------------------------
  // Peer Helpers & DataChannel Wiring
  // ---------------------------------------------------------------------------

  _allocatePeerId() {
    if (this.peersById.size >= this.maxPeers) return null;
    for (let id = 2; id <= MAX_PEER_SLOT; id++) {
      if (!this.peersById.has(id)) return id;
    }
    return null;
  }

  _notifyPeerCount() {
    const count = this.getPeerCount();
    if (count !== this._lastPeerCount) {
      this._lastPeerCount = count;
      this.onPeerCountChange(count);
    }
  }

  _enqueueIncomingPacket(rawData, ip, port) {
    if (this._destroyed) return;
    if (typeof Blob !== "undefined" && rawData instanceof Blob) {
      rawData.arrayBuffer().then((ab) => {
        if (!this._destroyed) {
          this.incoming.push({ data: new Uint8Array(ab), ip, port });
        }
      }).catch(() => {});
      return;
    }
    const u8 = toUint8Array(rawData);
    this.incoming.push({ data: u8, ip, port });
  }

  _createPeerConnection() {
    if (typeof RTCPeerConnection !== "function") {
      throw new Error("Bu brauzerda WebRTC (RTCPeerConnection) qo'llab-quvvatlanmaydi.");
    }
    return new RTCPeerConnection({
      iceServers: ICE_SERVERS,
      iceCandidatePoolSize: 4
    });
  }

  _attachHostPeerChannel(peer, dc) {
    peer.dc = dc;
    dc.binaryType = "arraybuffer";
    const peerIp = [10, 10, 0, peer.id];

    dc.onopen = () => {
      if (this._destroyed) return;
      peer.open = true;
      this._notifyPeerCount();
      this.onStatus(`${peer.name || "O'yinchi"} ulandi (${peer.virtualIpStr})`);
      this.onConnected({
        role: "host",
        peerId: peer.id,
        virtualIp: peer.virtualIpStr,
        name: peer.name
      });
    };

    dc.onclose = () => {
      peer.open = false;
      this._notifyPeerCount();
      if (peer.pc.connectionState === "failed" || peer.pc.connectionState === "closed") {
        this._removeHostPeer(peer.id);
      }
    };

    dc.onerror = () => {
      // Connection state handler handles full cleanup
    };

    dc.onmessage = (ev) => {
      this._enqueueIncomingPacket(ev.data, peerIp, CLIENT_PORT);
    };
  }

  _removeHostPeer(peerId) {
    const peer = this.peersById.get(peerId);
    if (!peer) return;
    this.peersById.delete(peerId);
    if (peer.clientId) {
      this.peersByClientId.delete(peer.clientId);
    }
    try {
      peer.dc?.close();
    } catch {
      // Ignore
    }
    try {
      peer.pc?.close();
    } catch {
      // Ignore
    }
    this._notifyPeerCount();
  }

  async _flushIceQueue(pc, queue) {
    while (queue.length > 0) {
      const candidate = queue.shift();
      try {
        await pc.addIceCandidate(candidate);
      } catch {
        // Ignore stale or duplicate ICE candidates
      }
    }
  }

  _waitForIceGathering(pc, timeoutMs = 4500) {
    if (pc.iceGatheringState === "complete") {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      let settled = false;
      let graceTimer = null;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(hardTimer);
        if (graceTimer) clearTimeout(graceTimer);
        pc.removeEventListener("icegatheringstatechange", onState);
        pc.removeEventListener("icecandidate", onCand);
        resolve();
      };
      const onState = () => {
        if (pc.iceGatheringState === "complete") done();
      };
      const onCand = (ev) => {
        if (!ev.candidate) {
          done();
        } else if (!graceTimer) {
          // Give STUN a brief window after first candidate so manual codes remain fast
          graceTimer = setTimeout(done, 1800);
        }
      };
      const hardTimer = setTimeout(done, timeoutMs);
      pc.addEventListener("icegatheringstatechange", onState);
      pc.addEventListener("icecandidate", onCand);
    });
  }

  // ---------------------------------------------------------------------------
  // Automatic Room Code Signaling (MQTT over WSS)
  // ---------------------------------------------------------------------------

  async hostRoom({ roomCode, map = "de_dust2", hostName = "Host" } = {}) {
    if (this._destroyed) throw new Error("GameCloudMultiplayer yopilgan.");
    const code = normalizeRoomCode(roomCode || GameCloudMultiplayer.generateRoomCode());
    if (!code) throw new Error("Xona kodi noto'g'ri.");

    this.role = "host";
    this.roomCode = code;
    this.map = map || "de_dust2";
    this.hostName = hostName || "Host";

    const prefix = `${TOPIC_PREFIX}/${code}`;
    const toHostTopic = `${prefix}/to-host`;

    this.onStatus("Signal serveriga ulanmoqda...");

    const mqtt = new MqttWsClient({
      onMessage: (topic, text) => {
        if (topic !== toHostTopic) return;
        this._handleHostSignalMessage(prefix, text).catch((err) => this.onError(err));
      },
      onClose: () => {
        if (!this._destroyed && this.role === "host") {
          this.onStatus("Signal aloqasi uzildi (faol P2P ishlayveradi)");
        }
      },
      onError: (err) => this.onError(err)
    });
    this.mqtt = mqtt;

    try {
      await mqtt.connect(MQTT_BROKERS);
      await mqtt.subscribe(toHostTopic);
      mqtt.publish(`${prefix}/meta`, {
        type: "host-ready",
        roomCode: code,
        map: this.map,
        hostName: this.hostName
      });
      this.onStatus(`Xona tayyor: ${code}`);
      return { roomCode: code };
    } catch (err) {
      this.onError(err);
      throw err;
    }
  }

  async _handleHostSignalMessage(prefix, text) {
    if (this._destroyed || this.role !== "host") return;
    let msg;
    try {
      msg = JSON.parse(text);
    } catch {
      return;
    }
    if (!msg || !msg.type || !msg.clientId) return;

    const toClientTopic = `${prefix}/to-client/${msg.clientId}`;

    if (msg.type === "hello") {
      let peer = this.peersByClientId.get(msg.clientId);
      if (peer) {
        if (peer.pc.signalingState === "have-local-offer" && peer.pc.localDescription) {
          this.mqtt?.publish(toClientTopic, {
            type: "room-info",
            map: this.map,
            hostName: this.hostName,
            offer: peer.pc.localDescription.toJSON
              ? peer.pc.localDescription.toJSON()
              : peer.pc.localDescription
          });
        }
        return;
      }

      const peerId = this._allocatePeerId();
      if (!peerId) {
        this.mqtt?.publish(toClientTopic, {
          type: "room-full",
          reason: `Maksimal ${this.maxPeers} ta o'yinchi limiti to'ldi.`
        });
        return;
      }

      const pc = this._createPeerConnection();
      peer = {
        id: peerId,
        clientId: msg.clientId,
        name: String(msg.name || `Player${peerId}`).slice(0, 24),
        pc,
        dc: null,
        open: false,
        remoteDescSet: false,
        pendingIce: [],
        virtualIpStr: `10.10.0.${peerId}`
      };

      this.peersById.set(peerId, peer);
      this.peersByClientId.set(msg.clientId, peer);

      const dc = pc.createDataChannel("xash-udp", {
        ordered: false,
        maxRetransmits: 0
      });
      this._attachHostPeerChannel(peer, dc);

      pc.onicecandidate = (ev) => {
        if (ev.candidate && this.mqtt) {
          this.mqtt.publish(toClientTopic, {
            type: "ice",
            clientId: msg.clientId,
            candidate: ev.candidate.toJSON ? ev.candidate.toJSON() : ev.candidate
          });
        }
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === "failed" || pc.connectionState === "closed") {
          this._removeHostPeer(peerId);
        }
      };

      try {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        this.mqtt?.publish(toClientTopic, {
          type: "room-info",
          map: this.map,
          hostName: this.hostName,
          offer: pc.localDescription.toJSON ? pc.localDescription.toJSON() : pc.localDescription
        });
        this.onStatus(`${peer.name} xonaga qo'shilmoqda...`);
      } catch (err) {
        this._removeHostPeer(peerId);
        this.onError(err);
      }
    } else if (msg.type === "answer" && msg.answer) {
      const peer = this.peersByClientId.get(msg.clientId);
      if (!peer || peer.remoteDescSet) return;
      try {
        await peer.pc.setRemoteDescription(msg.answer);
        peer.remoteDescSet = true;
        await this._flushIceQueue(peer.pc, peer.pendingIce);
      } catch (err) {
        this.onError(err);
      }
    } else if (msg.type === "ice" && msg.candidate) {
      const peer = this.peersByClientId.get(msg.clientId);
      if (!peer) return;
      if (peer.remoteDescSet) {
        try {
          await peer.pc.addIceCandidate(msg.candidate);
        } catch {
          // Ignore invalid/late ICE candidate
        }
      } else {
        peer.pendingIce.push(msg.candidate);
      }
    }
  }

  async joinRoom({ roomCode, playerName = "Player", timeoutMs = 15000 } = {}) {
    if (this._destroyed) throw new Error("GameCloudMultiplayer yopilgan.");
    const code = normalizeRoomCode(roomCode);
    if (!code) throw new Error("Xona kodini kiriting.");

    this.role = "client";
    this.roomCode = code;
    this.hostPendingIce = [];
    this.hostRemoteDescSet = false;

    const prefix = `${TOPIC_PREFIX}/${code}`;
    const toHostTopic = `${prefix}/to-host`;
    const myClientId = this.clientId;
    const toMeTopic = `${prefix}/to-client/${myClientId}`;

    this.onStatus(`Xona ${code} qidirilmoqda...`);

    return new Promise((resolve, reject) => {
      let settled = false;
      let retryTimer = null;
      let timeoutTimer = null;
      let roomMeta = { map: "de_dust2", hostName: "Host" };

      const cleanupTimers = () => {
        if (retryTimer) {
          clearInterval(retryTimer);
          retryTimer = null;
        }
        if (timeoutTimer) {
          clearTimeout(timeoutTimer);
          timeoutTimer = null;
        }
      };

      const fail = (err) => {
        if (settled) return;
        settled = true;
        cleanupTimers();
        this.onError(err);
        reject(err);
      };

      timeoutTimer = setTimeout(() => {
        fail(new Error(`Xona (${code}) javob bermadi (${Math.round(timeoutMs / 1000)}s).`));
      }, timeoutMs);

      const handleSignal = async (topic, text) => {
        if (topic !== toMeTopic || settled || this._destroyed) return;
        let msg;
        try {
          msg = JSON.parse(text);
        } catch {
          return;
        }
        if (!msg || !msg.type) return;

        if (msg.type === "room-full") {
          fail(new Error(msg.reason || "Xona to'lgan."));
          return;
        }

        if (msg.type === "room-info" && msg.offer) {
          if (retryTimer) {
            clearInterval(retryTimer);
            retryTimer = null;
          }
          if (this.hostPc) return;

          roomMeta = {
            map: msg.map || "de_dust2",
            hostName: msg.hostName || "Host"
          };
          this.map = roomMeta.map;
          this.hostName = roomMeta.hostName;
          this.onRoomMeta({ ...roomMeta, roomCode: code });
          this.onStatus(`Host topildi (${roomMeta.hostName} • ${roomMeta.map}), P2P ulanmoqda...`);

          try {
            const pc = this._createPeerConnection();
            this.hostPc = pc;

            pc.onicecandidate = (ev) => {
              if (ev.candidate && this.mqtt) {
                this.mqtt.publish(toHostTopic, {
                  type: "ice",
                  clientId: myClientId,
                  candidate: ev.candidate.toJSON ? ev.candidate.toJSON() : ev.candidate
                });
              }
            };

            pc.onconnectionstatechange = () => {
              if (pc.connectionState === "failed" && !settled) {
                fail(new Error("WebRTC P2P ulanishi amalga oshmadi (NAT/Firewall)."));
              } else if (pc.connectionState === "disconnected" || pc.connectionState === "closed") {
                this._notifyPeerCount();
              }
            };

            pc.ondatachannel = (ev) => {
              const dc = ev.channel;
              dc.binaryType = "arraybuffer";
              this.hostChannel = dc;

              dc.onopen = () => {
                if (settled || this._destroyed) return;
                settled = true;
                cleanupTimers();
                this._notifyPeerCount();
                const result = {
                  map: roomMeta.map,
                  hostName: roomMeta.hostName,
                  hostIp: HOST_VIRTUAL_IP_STR,
                  hostPort: HOST_PORT
                };
                this.onStatus(`Ulandi: ${roomMeta.hostName} (${roomMeta.map})`);
                this.onConnected({ role: "client", ...result });
                resolve(result);
              };

              dc.onclose = () => {
                this._notifyPeerCount();
              };

              dc.onmessage = (msgEv) => {
                this._enqueueIncomingPacket(msgEv.data, HOST_VIRTUAL_IP, HOST_PORT);
              };
            };

            await pc.setRemoteDescription(msg.offer);
            this.hostRemoteDescSet = true;
            await this._flushIceQueue(pc, this.hostPendingIce);

            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);

            this.mqtt?.publish(toHostTopic, {
              type: "answer",
              clientId: myClientId,
              answer: pc.localDescription.toJSON ? pc.localDescription.toJSON() : pc.localDescription
            });
          } catch (err) {
            fail(err);
          }
        } else if (msg.type === "ice" && msg.candidate) {
          if (this.hostPc && this.hostRemoteDescSet) {
            try {
              await this.hostPc.addIceCandidate(msg.candidate);
            } catch {
              // Ignore late ICE
            }
          } else {
            this.hostPendingIce.push(msg.candidate);
          }
        }
      };

      const mqtt = new MqttWsClient({
        onMessage: (topic, text) => {
          handleSignal(topic, text).catch(fail);
        },
        onError: (err) => {
          if (!settled) this.onError(err);
        }
      });
      this.mqtt = mqtt;

      mqtt
        .connect(MQTT_BROKERS)
        .then(() => mqtt.subscribe(toMeTopic))
        .then(() => {
          if (settled || this._destroyed) return;
          const sendHello = () => {
            mqtt.publish(toHostTopic, {
              type: "hello",
              clientId: myClientId,
              name: String(playerName || "Player").slice(0, 24)
            });
          };
          sendHello();
          retryTimer = setInterval(() => {
            if (!settled && !this.hostPc) sendHello();
          }, 3000);
        })
        .catch(fail);
    });
  }

  // ---------------------------------------------------------------------------
  // Manual Copy-Paste WebRTC Fallback (No MQTT Needed)
  // ---------------------------------------------------------------------------

  async createManualOffer({ map = "de_dust2", hostName = "Host" } = {}) {
    if (this._destroyed) throw new Error("GameCloudMultiplayer yopilgan.");
    this.role = "host";
    this.map = map || "de_dust2";
    this.hostName = hostName || "Host";

    const peerId = this._allocatePeerId();
    if (!peerId) {
      throw new Error(`Maksimal ${this.maxPeers} ta o'yinchi limiti to'ldi.`);
    }

    const pc = this._createPeerConnection();
    const peer = {
      id: peerId,
      clientId: `manual_${peerId}_${randomId(6)}`,
      name: `Friend ${peerId - 1}`,
      pc,
      dc: null,
      open: false,
      remoteDescSet: false,
      pendingIce: [],
      virtualIpStr: `10.10.0.${peerId}`
    };

    this.peersById.set(peerId, peer);
    this.peersByClientId.set(peer.clientId, peer);

    const dc = pc.createDataChannel("xash-udp", {
      ordered: false,
      maxRetransmits: 0
    });
    this._attachHostPeerChannel(peer, dc);

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "failed" || pc.connectionState === "closed") {
        this._removeHostPeer(peerId);
      }
    };

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await this._waitForIceGathering(pc);

    this.onStatus(`Qo'lda taklif kodi yaratildi (Slot #${peerId - 1})`);
    return encodeBase64Json({
      v: 1,
      peerId,
      map: this.map,
      hostName: this.hostName,
      sdp: pc.localDescription.toJSON ? pc.localDescription.toJSON() : pc.localDescription
    });
  }

  async acceptManualOffer(offerCode) {
    if (this._destroyed) throw new Error("GameCloudMultiplayer yopilgan.");
    const data = decodeBase64Json(offerCode);
    if (!data?.sdp) {
      throw new Error("Taklif kodi yaroqsiz.");
    }

    this.role = "client";
    this.map = data.map || "de_dust2";
    this.hostName = data.hostName || "Host";
    this.onRoomMeta({ map: this.map, hostName: this.hostName });

    if (this.hostPc) {
      try {
        this.hostPc.close();
      } catch {
        // Ignore
      }
      this.hostPc = null;
      this.hostChannel = null;
    }

    const pc = this._createPeerConnection();
    this.hostPc = pc;

    pc.ondatachannel = (ev) => {
      const dc = ev.channel;
      dc.binaryType = "arraybuffer";
      this.hostChannel = dc;

      dc.onopen = () => {
        if (this._destroyed) return;
        this._notifyPeerCount();
        this.onStatus(`Ulandi: ${this.hostName} (${this.map})`);
        this.onConnected({
          role: "client",
          map: this.map,
          hostName: this.hostName,
          hostIp: HOST_VIRTUAL_IP_STR,
          hostPort: HOST_PORT
        });
      };

      dc.onclose = () => {
        this._notifyPeerCount();
      };

      dc.onmessage = (msgEv) => {
        this._enqueueIncomingPacket(msgEv.data, HOST_VIRTUAL_IP, HOST_PORT);
      };
    };

    await pc.setRemoteDescription(data.sdp);
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    await this._waitForIceGathering(pc);

    const answerCode = encodeBase64Json({
      v: 1,
      peerId: data.peerId || null,
      sdp: pc.localDescription.toJSON ? pc.localDescription.toJSON() : pc.localDescription
    });

    this.onStatus("Javob kodi yaratildi — Hostga yuboring");
    return {
      answerCode,
      map: this.map,
      hostName: this.hostName
    };
  }

  async applyManualAnswer(answerCode) {
    if (this._destroyed) throw new Error("GameCloudMultiplayer yopilgan.");
    if (this.role !== "host") {
      throw new Error("Faqat Host javob kodini qo'llashi mumkin.");
    }
    const data = decodeBase64Json(answerCode);
    if (!data?.sdp) {
      throw new Error("Javob kodi yaroqsiz.");
    }

    let peer = data.peerId ? this.peersById.get(data.peerId) : null;
    if (!peer) {
      // Fallback to most recently created pending manual peer
      for (const candidate of this.peersById.values()) {
        if (!candidate.remoteDescSet) peer = candidate;
      }
    }
    if (!peer) {
      throw new Error("Mos keluvchi kutilayotgan ulanish topilmadi.");
    }

    await peer.pc.setRemoteDescription(data.sdp);
    peer.remoteDescSet = true;
    this.onStatus(`Javob qo'llandi, P2P ochilmoqda (${peer.virtualIpStr})...`);
    return {
      peerId: peer.id,
      virtualIp: peer.virtualIpStr
    };
  }

  // ---------------------------------------------------------------------------
  // Status & Cleanup
  // ---------------------------------------------------------------------------

  getPeerCount() {
    if (this.role === "host") {
      let openCount = 0;
      for (const peer of this.peersById.values()) {
        if (peer.open && peer.dc?.readyState === "open") {
          openCount++;
        }
      }
      return openCount;
    }
    if (this.role === "client") {
      return this.hostChannel?.readyState === "open" ? 1 : 0;
    }
    return 0;
  }

  destroy() {
    if (this._destroyed) return;
    this._destroyed = true;

    if (this.mqtt) {
      this.mqtt.close();
      this.mqtt = null;
    }

    for (const peer of this.peersById.values()) {
      try {
        peer.dc?.close();
      } catch {
        // Ignore
      }
      try {
        peer.pc?.close();
      } catch {
        // Ignore
      }
    }
    this.peersById.clear();
    this.peersByClientId.clear();

    if (this.hostChannel) {
      try {
        this.hostChannel.close();
      } catch {
        // Ignore
      }
      this.hostChannel = null;
    }
    if (this.hostPc) {
      try {
        this.hostPc.close();
      } catch {
        // Ignore
      }
      this.hostPc = null;
    }

    if (this.em?.FS) {
      if (this._origFsWrite) this.em.FS.write = this._origFsWrite;
      if (this._origFsRead) this.em.FS.read = this._origFsRead;
    }
    this._origFsWrite = null;
    this._origFsRead = null;

    this.incoming.clear();
    this.role = "none";
    this._notifyPeerCount();
  }
}
