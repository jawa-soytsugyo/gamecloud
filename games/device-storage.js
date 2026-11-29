const DB_NAME = "gamecloud_assets_db";
const DB_VERSION = 3;
const STORE_NAME = "packs";
const META_STORE_NAME = "pack_meta";
const CHUNK_STORE_NAME = "pack_chunks";
const LEGACY_SLICE_BYTES = 16 * 1024 * 1024;

/**
 * Formats byte count into a readable KB/MB string.
 * @param {number} bytes
 * @returns {string}
 */
export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 MB";
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function toMetaRecord(pack) {
  return {
    id: pack.id,
    gameId: pack.gameId || "cs16",
    name: pack.name,
    size: pack.size ?? pack.data?.byteLength ?? 0,
    source: pack.source || "server",
    isCustom: Boolean(pack.isCustom),
    chunkCount: Number.isInteger(pack.chunkCount) ? pack.chunkCount : 0,
    updatedAt: pack.updatedAt || Date.now()
  };
}

function isZipBuffer(buffer) {
  if (!(buffer instanceof ArrayBuffer) || buffer.byteLength < 4) return false;
  const sig = new Uint8Array(buffer, 0, 4);
  return sig[0] === 0x50 && sig[1] === 0x4b && (sig[2] === 0x03 || sig[2] === 0x05) && (sig[3] === 0x04 || sig[3] === 0x06);
}

function hasLocalZipMagic(bytes) {
  return (
    bytes instanceof Uint8Array &&
    bytes.byteLength >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    bytes[2] === 0x03 &&
    bytes[3] === 0x04
  );
}

function makeAbortError() {
  return new DOMException("Bekor qilindi", "AbortError");
}

function throwIfAborted(signal) {
  if (signal?.aborted) {
    throw makeAbortError();
  }
}

function abortableDelay(ms, signal) {
  if (!signal) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
  if (signal.aborted) {
    return Promise.reject(makeAbortError());
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(makeAbortError());
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function chunkRangeForPack(packId) {
  return IDBKeyRange.bound(`${packId}:`, `${packId}:\uffff`);
}

function isAbortSignalLike(val) {
  return Boolean(val && typeof val === "object" && typeof val.aborted === "boolean" && typeof val.addEventListener === "function");
}

/**
 * Manages game asset packs cached persistently on the user's device via IndexedDB v3.
 * - `pack_meta`: lightweight metadata (0 bytes of binary ZIP data loaded for UI refreshes)
 * - `pack_chunks`: chunk-granular ~22 MB binary pieces (`key = "${packId}:${index}"`) for ultra-low RAM
 * - `packs`: legacy monolithic binary records & custom user-uploaded `.zip`s (100% backward compatible)
 */
export class GameDeviceStorage {
  constructor() {
    this.dbPromise = null;
  }

  openDb() {
    if (this.dbPromise) return this.dbPromise;
    this.dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: "id" });
        }
        if (!db.objectStoreNames.contains(META_STORE_NAME)) {
          const metaStore = db.createObjectStore(META_STORE_NAME, { keyPath: "id" });
          // Backfill metadata from any existing v1 packs inside the upgrade transaction
          const packStore = req.transaction.objectStore(STORE_NAME);
          const cursorReq = packStore.openCursor();
          cursorReq.onsuccess = () => {
            const cursor = cursorReq.result;
            if (!cursor) return;
            metaStore.put(toMetaRecord(cursor.value));
            cursor.continue();
          };
        }
        if (!db.objectStoreNames.contains(CHUNK_STORE_NAME)) {
          db.createObjectStore(CHUNK_STORE_NAME, { keyPath: "key" });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          this.dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        this.dbPromise = null;
        reject(req.error || new Error("IndexedDB ochilmadi"));
      };
      req.onblocked = () => {
        this.dbPromise = null;
        reject(new Error("IndexedDB boshqa oyna tomonidan band qilingan"));
      };
    });
    return this.dbPromise;
  }

  /**
   * Lists lightweight pack metadata without reading binary ZIP blobs into RAM.
   * @param {string | null} [gameId]
   */
  async listPackMeta(gameId = null) {
    const db = await this.openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(META_STORE_NAME, "readonly");
      const req = tx.objectStore(META_STORE_NAME).getAll();
      req.onsuccess = () => {
        const all = req.result || [];
        resolve(all.filter((item) => !gameId || item.gameId === gameId));
      };
      req.onerror = () => reject(req.error || new Error("Kesh ro‘yxati o‘qilmadi"));
      tx.onabort = () => reject(tx.error || new Error("IndexedDB tranzaksiyasi bekor qilindi"));
    });
  }

  /**
   * Reads a single pack metadata record by ID without touching binary data.
   * @param {string} id
   */
  async getPackMeta(id) {
    const db = await this.openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(META_STORE_NAME, "readonly");
      const req = tx.objectStore(META_STORE_NAME).get(id);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error || new Error("Kesh metadati o‘qilmadi"));
      tx.onabort = () => reject(tx.error || new Error("IndexedDB tranzaksiyasi bekor qilindi"));
    });
  }

  /**
   * Reads a single legacy monolithic binary pack by ID.
   * @param {string} id
   */
  async getPack(id) {
    const db = await this.openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(id);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error || new Error("Kesh fayli o‘qilmadi"));
      tx.onabort = () => reject(tx.error || new Error("IndexedDB tranzaksiyasi bekor qilindi"));
    });
  }

  /**
   * Reads a single chunk record `{ key, packId, index, data }` from `pack_chunks`.
   * @param {string} packId
   * @param {number} index
   */
  async getPackChunk(packId, index) {
    const db = await this.openDb();
    const key = `${packId}:${index}`;
    return new Promise((resolve, reject) => {
      const tx = db.transaction(CHUNK_STORE_NAME, "readonly");
      const req = tx.objectStore(CHUNK_STORE_NAME).get(key);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error || new Error(`Kesh bo‘lagi o‘qilmadi: ${key}`));
      tx.onabort = () => reject(tx.error || new Error("IndexedDB tranzaksiyasi bekor qilindi"));
    });
  }

  async _putPackChunk(packId, index, arrayBuffer) {
    const db = await this.openDb();
    const record = {
      key: `${packId}:${index}`,
      packId,
      index,
      data: arrayBuffer
    };
    return new Promise((resolve, reject) => {
      const tx = db.transaction(CHUNK_STORE_NAME, "readwrite");
      tx.objectStore(CHUNK_STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error("Kesh bo‘lagi saqlanmadi"));
      tx.onabort = () => reject(tx.error || new Error("Keshga saqlash bekor qilindi (xotira yetmasligi mumkin)"));
    });
  }

  async _deletePackChunks(id) {
    const db = await this.openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(CHUNK_STORE_NAME, "readwrite");
      tx.objectStore(CHUNK_STORE_NAME).delete(chunkRangeForPack(id));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error("Kesh bo‘laklari o‘chirilmadi"));
      tx.onabort = () => reject(tx.error || new Error("O‘chirish bekor qilindi"));
    });
  }

  /**
   * Reads full legacy binary packs from `packs` store.
   * @param {string | null} [gameId]
   */
  async listPacks(gameId = null) {
    const metas = await this.listPackMeta(gameId);
    if (metas.length === 0) return [];
    const db = await this.openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const store = tx.objectStore(STORE_NAME);
      const results = [];
      let pending = metas.length;
      for (const m of metas) {
        const req = store.get(m.id);
        req.onsuccess = () => {
          if (req.result) results.push(req.result);
          pending -= 1;
          if (pending === 0) resolve(results);
        };
        req.onerror = () => reject(req.error || new Error("Kesh fayli o‘qilmadi"));
      }
      tx.onabort = () => reject(tx.error || new Error("IndexedDB tranzaksiyasi bekor qilindi"));
    });
  }

  async savePack(pack) {
    const db = await this.openDb();
    const record = {
      ...pack,
      size: pack.data?.byteLength || 0,
      isCustom: Boolean(pack.isCustom),
      updatedAt: Date.now()
    };
    const meta = toMetaRecord({ ...record, chunkCount: 0 });
    return new Promise((resolve, reject) => {
      const tx = db.transaction([STORE_NAME, META_STORE_NAME, CHUNK_STORE_NAME], "readwrite");
      tx.objectStore(STORE_NAME).put(record);
      tx.objectStore(META_STORE_NAME).put(meta);
      tx.objectStore(CHUNK_STORE_NAME).delete(chunkRangeForPack(record.id));
      tx.oncomplete = () => resolve(record);
      tx.onerror = () => reject(tx.error || new Error("Keshga saqlanmadi"));
      tx.onabort = () => reject(tx.error || new Error("Keshga saqlash bekor qilindi (xotira yetmasligi mumkin)"));
    });
  }

  async deletePack(id) {
    const db = await this.openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction([STORE_NAME, META_STORE_NAME, CHUNK_STORE_NAME], "readwrite");
      tx.objectStore(STORE_NAME).delete(id);
      tx.objectStore(META_STORE_NAME).delete(id);
      tx.objectStore(CHUNK_STORE_NAME).delete(chunkRangeForPack(id));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error("Kesh fayli o‘chirilmadi"));
      tx.onabort = () => reject(tx.error || new Error("O‘chirish bekor qilindi"));
    });
  }

  async clearPacks(gameId = null) {
    const metas = await this.listPackMeta(gameId);
    for (const m of metas) {
      await this.deletePack(m.id);
    }
  }

  /**
   * Downloads a single `.zip` pack with streaming progress, validates completeness & ZIP header, and caches it.
   */
  async downloadZipToCache(url, onProgress, version = "v2", gameId = "cs16", signal = undefined) {
    const response = await fetch(url, { signal });
    if (!response.ok) {
      throw new Error(`Faylni yuklab bo‘lmadi (${response.status})`);
    }

    const total = Number(response.headers.get("content-length") || 0);
    let buffer;

    if (response.body && typeof response.body.getReader === "function") {
      const reader = response.body.getReader();
      let loaded = 0;

      if (total > 0) {
        const out = new Uint8Array(total);
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (loaded + value.byteLength > total) {
            throw new Error("Yuklangan fayl hajmi mos kelmadi");
          }
          out.set(value, loaded);
          loaded += value.byteLength;
          onProgress?.({ loaded, total, percent: Math.min(100, Math.round((loaded / total) * 100)) });
        }
        if (loaded !== total) {
          throw new Error(`Yuklab olish uzilib qoldi (${formatBytes(loaded)} / ${formatBytes(total)})`);
        }
        buffer = out.buffer;
      } else {
        const chunks = [];
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(value);
          loaded += value.byteLength;
          onProgress?.({ loaded, total: 0, percent: 0 });
        }
        const merged = new Uint8Array(loaded);
        let offset = 0;
        for (const chunk of chunks) {
          merged.set(chunk, offset);
          offset += chunk.byteLength;
        }
        buffer = merged.buffer;
      }
    } else {
      buffer = await response.arrayBuffer();
      if (total > 0 && buffer.byteLength !== total) {
        throw new Error("Yuklab olish to‘liq tugamadi");
      }
      onProgress?.({ loaded: buffer.byteLength, total: buffer.byteLength, percent: 100 });
    }

    if (!isZipBuffer(buffer)) {
      throw new Error("Yuklangan fayl to‘g‘ri ZIP arxiv emas");
    }

    return this.savePack({
      id: `${gameId}:data-${version}`,
      gameId,
      name: url.split("/").pop()?.split("?")[0] || "cs16-data.zip",
      data: buffer,
      source: url,
      isCustom: false
    });
  }

  /**
   * Downloads a chunked ZIP pack (`manifest.json` -> `part-XX.bin`) ONE ~22 MB part at a time,
   * validates ZIP magic on part 0, writes each part immediately into `pack_chunks` without ever
   * allocating a full 153 MB buffer, and atomically commits `pack_meta` only after all parts succeed.
   * Returns lightweight metadata (never a monolithic binary buffer).
   */
  async downloadChunkedPack(opts) {
    const { id, gameId, name, manifestUrl, onProgress, signal } = opts;
    throwIfAborted(signal);

    const mRes = await fetch(manifestUrl, { signal });
    if (!mRes.ok) {
      throw new Error(`Manifest yuklanmadi (${mRes.status})`);
    }
    const manifest = await mRes.json();
    const parts = Array.isArray(manifest?.parts) ? manifest.parts : [];
    const total = Number(manifest?.totalSize || 0);
    if (parts.length === 0 || total <= 0) {
      throw new Error("Manifest fayli noto‘g‘ri");
    }

    const baseUrl = new URL("./", new URL(manifestUrl, window.location.href)).toString();
    const existingMeta = await this.getPackMeta(id).catch(() => null);

    let totalLoaded = 0;
    let lastReportTime = 0;

    const report = (force = false) => {
      const now = performance.now();
      if (!force && now - lastReportTime < 120) return;
      lastReportTime = now;
      onProgress?.({
        loaded: totalLoaded,
        total,
        percent: Math.min(100, Math.round((totalLoaded / total) * 100))
      });
    };

    try {
      for (let partIdx = 0; partIdx < parts.length; partIdx++) {
        throwIfAborted(signal);
        const part = parts[partIdx];
        const partUrl = `${baseUrl}${part.file}`;
        const expectedPartSize = Number(part.size || 0);
        const partStartLoaded = totalLoaded;
        let partOk = false;
        let lastErr = null;

        for (let attempt = 0; attempt < 3; attempt++) {
          throwIfAborted(signal);
          totalLoaded = partStartLoaded;
          let partBuf = null;

          try {
            const res = await fetch(partUrl, { signal });
            if (!res.ok) {
              throw new Error(`Bo‘lak yuklanmadi: ${part.file} (${res.status})`);
            }

            const targetSize = expectedPartSize || Number(res.headers.get("content-length") || 0);

            if (res.body && typeof res.body.getReader === "function") {
              const reader = res.body.getReader();
              let partLoaded = 0;

              if (targetSize > 0) {
                partBuf = new Uint8Array(targetSize);
                while (true) {
                  const { done, value } = await reader.read();
                  if (done) break;
                  if (partLoaded + value.byteLength > targetSize) {
                    throw new Error("Yuklangan fayl hajmi mos kelmadi");
                  }
                  partBuf.set(value, partLoaded);
                  partLoaded += value.byteLength;
                  totalLoaded = partStartLoaded + partLoaded;
                  report(false);
                }
                if (partLoaded !== targetSize) {
                  throw new Error(`Bo‘lak to‘liq kelmadi: ${part.file}`);
                }
              } else {
                const subChunks = [];
                while (true) {
                  const { done, value } = await reader.read();
                  if (done) break;
                  subChunks.push(value);
                  partLoaded += value.byteLength;
                  totalLoaded = partStartLoaded + partLoaded;
                  report(false);
                }
                partBuf = new Uint8Array(partLoaded);
                let off = 0;
                for (let k = 0; k < subChunks.length; k++) {
                  partBuf.set(subChunks[k], off);
                  off += subChunks[k].byteLength;
                }
              }
            } else {
              const ab = await res.arrayBuffer();
              partBuf = new Uint8Array(ab);
              totalLoaded = partStartLoaded + partBuf.byteLength;
            }

            if (expectedPartSize > 0 && partBuf.byteLength !== expectedPartSize) {
              throw new Error(`Bo‘lak to‘liq kelmadi: ${part.file}`);
            }

            if (partIdx === 0 && !hasLocalZipMagic(partBuf)) {
              throw new Error("Yuklangan fayl to‘g‘ri ZIP arxiv emas");
            }

            // Persist this single ~22 MB chunk directly into IndexedDB and release buffer before next fetch
            const tightBuf =
              partBuf.byteOffset === 0 && partBuf.byteLength === partBuf.buffer.byteLength
                ? partBuf.buffer
                : partBuf.slice().buffer;
            partBuf = null;
            await this._putPackChunk(id, partIdx, tightBuf);

            report(true);
            partOk = true;
            break;
          } catch (err) {
            partBuf = null;
            if (err?.name === "AbortError" || signal?.aborted) {
              throw err?.name === "AbortError" ? err : makeAbortError();
            }
            lastErr = err;
            if (attempt < 2) {
              await abortableDelay(400 * (attempt + 1), signal);
            }
          }
        }

        if (!partOk) {
          throw lastErr || new Error(`Bo‘lak yuklanmadi: ${part.file}`);
        }
      }

      if (totalLoaded !== total) {
        throw new Error(`Yuklab olish uzilib qoldi (${formatBytes(totalLoaded)} / ${formatBytes(total)})`);
      }

      const meta = {
        id,
        gameId,
        name,
        size: totalLoaded,
        source: manifestUrl,
        isCustom: false,
        chunkCount: parts.length,
        updatedAt: Date.now()
      };

      const db = await this.openDb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction([STORE_NAME, META_STORE_NAME, CHUNK_STORE_NAME], "readwrite");
        tx.objectStore(META_STORE_NAME).put(meta);
        // Remove any stale legacy monolithic record for this ID
        tx.objectStore(STORE_NAME).delete(id);
        // Remove any leftover higher-index chunks if a prior version had more parts
        if (existingMeta?.chunkCount > parts.length) {
          const chunkStore = tx.objectStore(CHUNK_STORE_NAME);
          for (let staleIdx = parts.length; staleIdx < existingMeta.chunkCount; staleIdx++) {
            chunkStore.delete(`${id}:${staleIdx}`);
          }
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error || new Error("Kesh metadati saqlanmadi"));
        tx.onabort = () => reject(tx.error || new Error("Keshga saqlash bekor qilindi (xotira yetmasligi mumkin)"));
      });

      return meta;
    } catch (err) {
      // Avoid leaking orphan partial chunks if a brand-new download failed or was aborted
      if (!existingMeta) {
        await this._deletePackChunks(id).catch(() => {});
      }
      throw err;
    }
  }

  async saveLocalFile(file, gameId = "cs16") {
    const buffer = await file.arrayBuffer();
    if (!isZipBuffer(buffer)) {
      throw new Error("Tanlangan fayl to‘g‘ri .zip arxiv emas");
    }
    return this.savePack({
      id: `${gameId}:custom:${file.name}`,
      gameId,
      name: file.name,
      data: buffer,
      source: "local-upload",
      isCustom: true
    });
  }

  async getStorageQuota() {
    if (!navigator.storage?.estimate) {
      return { usage: 0, quota: 0, label: "IndexedDB tayyor" };
    }
    const est = await navigator.storage.estimate();
    const quotaMb = est.quota ? `${Math.round(est.quota / (1024 * 1024))} MB` : "Noma'lum";
    return {
      usage: est.usage || 0,
      quota: est.quota || 0,
      label: `Ruxsat: ${quotaMb}`
    };
  }

  _createStreamingWorkerSession(signal) {
    throwIfAborted(signal);
    const worker = new Worker(new URL("./unzip-worker.js?v=bots5", import.meta.url), { type: "module" });
    const files = new Map();
    let totalBytes = 0;
    let pending = null;
    let fatalError = null;
    let terminated = false;

    const failPending = (err) => {
      if (!fatalError) fatalError = err;
      if (pending) {
        const { reject } = pending;
        pending = null;
        reject(err);
      }
    };

    const onAbort = () => {
      terminate();
      failPending(makeAbortError());
    };
    signal?.addEventListener("abort", onAbort, { once: true });

    const terminate = () => {
      if (terminated) return;
      terminated = true;
      signal?.removeEventListener("abort", onAbort);
      worker.onmessage = null;
      worker.onerror = null;
      worker.onmessageerror = null;
      worker.terminate();
    };

    worker.onmessage = (event) => {
      const msg = event.data;
      if (!msg || typeof msg !== "object") return;

      if (msg.type === "batch") {
        const entries = msg.entries || [];
        for (let i = 0; i < entries.length; i++) {
          const [relPath, ab] = entries[i];
          const prev = files.get(relPath);
          if (prev) totalBytes -= prev.byteLength;
          const u8 = new Uint8Array(ab);
          files.set(relPath, u8);
          totalBytes += u8.byteLength;
        }
        return;
      }

      if (msg.type === "error") {
        failPending(new Error(msg.error || "Arxiv ochishda xato"));
        return;
      }

      if (pending && msg.type === pending.expectedType) {
        const { resolve } = pending;
        pending = null;
        resolve(msg);
      }
    };

    worker.onerror = (err) => {
      failPending(new Error(err?.message || "Unzip worker xatosi"));
    };

    worker.onmessageerror = () => {
      failPending(new Error("Unzip worker xabar xatosi"));
    };

    const sendAndWait = (payload, expectedType, transferables = undefined) => {
      if (signal?.aborted) {
        return Promise.reject(makeAbortError());
      }
      if (fatalError) {
        return Promise.reject(fatalError);
      }
      return new Promise((resolve, reject) => {
        pending = { expectedType, resolve, reject };
        try {
          if (transferables && transferables.length > 0) {
            worker.postMessage(payload, transferables);
          } else {
            worker.postMessage(payload);
          }
        } catch (err) {
          pending = null;
          reject(err);
        }
      });
    };

    return {
      files,
      getTotalBytes: () => totalBytes,
      sendAndWait,
      terminate
    };
  }

  async _streamMonolithicBuffer(session, rawBuffer, signal, onChunkDone = null) {
    let fullBuf = rawBuffer;
    const totalLen = fullBuf.byteLength;
    if (totalLen === 0) {
      const empty = new ArrayBuffer(0);
      fullBuf = null;
      await session.sendAndWait({ cmd: "chunk", buf: empty, final: true }, "chunkDone", [empty]);
      onChunkDone?.(0, 1);
      return;
    }

    if (totalLen <= LEGACY_SLICE_BYTES) {
      const bufToSend = fullBuf;
      fullBuf = null;
      await session.sendAndWait({ cmd: "chunk", buf: bufToSend, final: true }, "chunkDone", [bufToSend]);
      onChunkDone?.(0, 1);
      return;
    }

    const totalSlices = Math.ceil(totalLen / LEGACY_SLICE_BYTES);
    let sliceIndex = 0;
    for (let offset = 0; offset < totalLen; offset += LEGACY_SLICE_BYTES) {
      throwIfAborted(signal);
      const end = Math.min(offset + LEGACY_SLICE_BYTES, totalLen);
      const isFinal = end >= totalLen;
      let sliceBuf = fullBuf.slice(offset, end);
      if (isFinal) {
        // Release reference to the monolithic buffer before awaiting worker processing
        fullBuf = null;
      }
      await session.sendAndWait({ cmd: "chunk", buf: sliceBuf, final: isFinal }, "chunkDone", [sliceBuf]);
      sliceBuf = null;
      onChunkDone?.(sliceIndex, totalSlices);
      sliceIndex += 1;
    }
  }

  /**
   * Streams cached packs by ID straight from IndexedDB (`pack_chunks` or legacy `packs`) into
   * a single streaming Web Worker one ~16–22 MB chunk at a time with strict `chunkDone` backpressure.
   * @param {string[]} packIds
   * @param {{ selectedMap?: string | null, lowRamMode?: boolean, customPackIds?: string[], hasCustomPacks?: boolean, onProgress?: Function }} [opts]
   * @param {AbortSignal} [signal]
   */
  async unpackPacksByIds(packIds, opts = {}, signal = undefined) {
    throwIfAborted(signal);
    const ids = Array.isArray(packIds) ? packIds : [];
    const customIdSet = new Set(Array.isArray(opts?.customPackIds) ? opts.customPackIds : []);

    const packInfos = [];
    for (let i = 0; i < ids.length; i++) {
      throwIfAborted(signal);
      const id = ids[i];
      const meta = await this.getPackMeta(id);
      if (!meta) {
        throw new Error(`Kesh fayli topilmadi: ${id}`);
      }
      const isCustom = Boolean(meta.isCustom || customIdSet.has(id));
      packInfos.push({ id, meta, isCustom });
    }

    const hasCustomPacks =
      opts?.hasCustomPacks !== undefined
        ? Boolean(opts.hasCustomPacks)
        : customIdSet.size > 0 || packInfos.some((p) => p.isCustom);

    const session = this._createStreamingWorkerSession(signal);

    try {
      await session.sendAndWait(
        {
          cmd: "init",
          selectedMap: opts?.selectedMap ?? null,
          lowRamMode: Boolean(opts?.lowRamMode),
          hasCustomPacks
        },
        "ready"
      );

      for (let packIndex = 0; packIndex < packInfos.length; packIndex++) {
        throwIfAborted(signal);
        const { id, meta, isCustom } = packInfos[packIndex];
        await session.sendAndWait({ cmd: "startPack", isCustom }, "packReady");

        if (meta.chunkCount > 0) {
          for (let chunkIndex = 0; chunkIndex < meta.chunkCount; chunkIndex++) {
            throwIfAborted(signal);
            let chunkRec = await this.getPackChunk(id, chunkIndex);
            if (!chunkRec || !(chunkRec.data instanceof ArrayBuffer)) {
              throw new Error(`Kesh bo‘lagi topilmadi: ${id}:${chunkIndex}`);
            }
            let buf = chunkRec.data;
            chunkRec = null;
            const isFinal = chunkIndex === meta.chunkCount - 1;
            await session.sendAndWait({ cmd: "chunk", buf, final: isFinal }, "chunkDone", [buf]);
            buf = null;
            opts?.onProgress?.({
              packIndex,
              totalPacks: packInfos.length,
              chunkIndex,
              totalChunks: meta.chunkCount,
              filesCount: session.files.size
            });
          }
        } else {
          let rec = await this.getPack(id);
          if (!rec || !(rec.data instanceof ArrayBuffer)) {
            throw new Error(`Kesh fayli topilmadi: ${meta.name || id}`);
          }
          const rawBuf = rec.data;
          rec = null;
          await this._streamMonolithicBuffer(session, rawBuf, signal, (chunkIndex, totalChunks) => {
            opts?.onProgress?.({
              packIndex,
              totalPacks: packInfos.length,
              chunkIndex,
              totalChunks,
              filesCount: session.files.size
            });
          });
        }
      }

      const doneMsg = await session.sendAndWait({ cmd: "finalize" }, "done");
      const stats = {
        ...(doneMsg.stats || {}),
        totalBytes: session.getTotalBytes()
      };

      return {
        files: session.files,
        hasCstrike: Boolean(doneMsg.hasCstrike),
        hasValve: Boolean(doneMsg.hasValve),
        keptMaps: Array.isArray(doneMsg.keptMaps) ? doneMsg.keptMaps : [],
        stats
      };
    } finally {
      session.terminate();
    }
  }

  /**
   * Backward-compatible pack unpacker using the same streaming Web Worker.
   * Supports both in-memory `{ data: ArrayBuffer }` packs and chunked `{ id, chunkCount }` descriptors.
   * @param {Array<{id?: string, name?: string, data?: ArrayBuffer, isCustom?: boolean, chunkCount?: number}>} packs
   * @param {AbortSignal | { selectedMap?: string | null, lowRamMode?: boolean, hasCustomPacks?: boolean }} [optsOrSignal]
   * @param {AbortSignal} [maybeSignal]
   */
  async unpackPacks(packs, optsOrSignal = undefined, maybeSignal = undefined) {
    const isSignal = isAbortSignalLike(optsOrSignal);
    const signal = isSignal ? optsOrSignal : maybeSignal;
    const opts = isSignal ? {} : optsOrSignal || {};

    throwIfAborted(signal);
    const list = Array.isArray(packs) ? packs : [];
    const hasCustomPacks =
      opts?.hasCustomPacks !== undefined
        ? Boolean(opts.hasCustomPacks)
        : list.some((p) => Boolean(p?.isCustom));

    const session = this._createStreamingWorkerSession(signal);

    try {
      await session.sendAndWait(
        {
          cmd: "init",
          selectedMap: opts?.selectedMap ?? null,
          lowRamMode: Boolean(opts?.lowRamMode),
          hasCustomPacks
        },
        "ready"
      );

      for (let packIndex = 0; packIndex < list.length; packIndex++) {
        throwIfAborted(signal);
        const pack = list[packIndex];
        if (!pack) continue;
        await session.sendAndWait({ cmd: "startPack", isCustom: Boolean(pack.isCustom) }, "packReady");

        if (pack.data instanceof ArrayBuffer) {
          const rawBuf = pack.data;
          pack.data = null;
          await this._streamMonolithicBuffer(session, rawBuf, signal);
        } else if (pack.id && pack.chunkCount > 0) {
          for (let chunkIndex = 0; chunkIndex < pack.chunkCount; chunkIndex++) {
            throwIfAborted(signal);
            let chunkRec = await this.getPackChunk(pack.id, chunkIndex);
            if (!chunkRec || !(chunkRec.data instanceof ArrayBuffer)) {
              throw new Error(`Kesh bo‘lagi topilmadi: ${pack.id}:${chunkIndex}`);
            }
            let buf = chunkRec.data;
            chunkRec = null;
            await session.sendAndWait(
              { cmd: "chunk", buf, final: chunkIndex === pack.chunkCount - 1 },
              "chunkDone",
              [buf]
            );
            buf = null;
          }
        } else if (pack.id) {
          let rec = await this.getPack(pack.id);
          if (!rec || !(rec.data instanceof ArrayBuffer)) {
            throw new Error(`Kesh fayli topilmadi: ${pack.name || pack.id}`);
          }
          const rawBuf = rec.data;
          rec = null;
          await this._streamMonolithicBuffer(session, rawBuf, signal);
        }
      }

      const doneMsg = await session.sendAndWait({ cmd: "finalize" }, "done");
      const stats = {
        ...(doneMsg.stats || {}),
        totalBytes: session.getTotalBytes()
      };

      return {
        files: session.files,
        hasCstrike: Boolean(doneMsg.hasCstrike),
        hasValve: Boolean(doneMsg.hasValve),
        keptMaps: Array.isArray(doneMsg.keptMaps) ? doneMsg.keptMaps : [],
        stats
      };
    } finally {
      session.terminate();
    }
  }
}
