const DB_NAME = "gamecloud_assets_db";
const DB_VERSION = 2;
const STORE_NAME = "packs";
const META_STORE_NAME = "pack_meta";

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
    updatedAt: pack.updatedAt || Date.now()
  };
}

function isZipBuffer(buffer) {
  if (!(buffer instanceof ArrayBuffer) || buffer.byteLength < 4) return false;
  const sig = new Uint8Array(buffer, 0, 4);
  return sig[0] === 0x50 && sig[1] === 0x4b && (sig[2] === 0x03 || sig[2] === 0x05) && (sig[3] === 0x04 || sig[3] === 0x06);
}

/**
 * Manages game asset packs cached persistently on the user's device via IndexedDB.
 * Metadata is stored separately in `pack_meta` so UI refreshes read 0 bytes of binary ZIP data.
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
   * Reads a single full binary pack by ID.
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
   * Reads full binary packs (only call right before unpacking!).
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
    const meta = toMetaRecord(record);
    return new Promise((resolve, reject) => {
      const tx = db.transaction([STORE_NAME, META_STORE_NAME], "readwrite");
      tx.objectStore(STORE_NAME).put(record);
      tx.objectStore(META_STORE_NAME).put(meta);
      tx.oncomplete = () => resolve(record);
      tx.onerror = () => reject(tx.error || new Error("Keshga saqlanmadi"));
      tx.onabort = () => reject(tx.error || new Error("Keshga saqlash bekor qilindi (xotira yetmasligi mumkin)"));
    });
  }

  async deletePack(id) {
    const db = await this.openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction([STORE_NAME, META_STORE_NAME], "readwrite");
      tx.objectStore(STORE_NAME).delete(id);
      tx.objectStore(META_STORE_NAME).delete(id);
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
   * Downloads a `.zip` pack with streaming progress, validates completeness & ZIP header, and caches it.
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
        // Pre-allocate single ArrayBuffer to avoid 2x RAM spike during mobile downloads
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
   * Downloads a chunked ZIP pack described by a manifest.json (`{ version, totalSize, parts }`),
   * reassembles it in a single pre-allocated buffer (zero 2x RAM spike), validates ZIP magic bytes,
   * and caches it persistently in IndexedDB.
   */
  async downloadChunkedPack(opts) {
    const { id, gameId, name, manifestUrl, onProgress, signal } = opts;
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
    const out = new Uint8Array(total);
    let loaded = 0;
    let lastReportTime = 0;

    const report = (force = false) => {
      const now = performance.now();
      if (!force && now - lastReportTime < 120) return;
      lastReportTime = now;
      onProgress?.({ loaded, total, percent: Math.min(100, Math.round((loaded / total) * 100)) });
    };

    for (const part of parts) {
      const partUrl = `${baseUrl}${part.file}`;
      const partStartOffset = loaded;
      let partOk = false;
      let lastErr = null;

      for (let attempt = 0; attempt < 3; attempt++) {
        loaded = partStartOffset;
        try {
          const res = await fetch(partUrl, { signal });
          if (!res.ok) {
            throw new Error(`Bo‘lak yuklanmadi: ${part.file} (${res.status})`);
          }

          if (res.body && typeof res.body.getReader === "function") {
            const reader = res.body.getReader();
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              if (loaded + value.byteLength > total) {
                throw new Error("Yuklangan fayl hajmi mos kelmadi");
              }
              out.set(value, loaded);
              loaded += value.byteLength;
              report(false);
            }
          } else {
            const chunkBuf = new Uint8Array(await res.arrayBuffer());
            if (loaded + chunkBuf.byteLength > total) {
              throw new Error("Yuklangan fayl hajmi mos kelmadi");
            }
            out.set(chunkBuf, loaded);
            loaded += chunkBuf.byteLength;
          }

          if (part.size && loaded - partStartOffset !== part.size) {
            throw new Error(`Bo‘lak to‘liq kelmadi: ${part.file}`);
          }
          report(true);
          partOk = true;
          break;
        } catch (err) {
          if (err?.name === "AbortError") throw err;
          lastErr = err;
          if (attempt < 2) {
            await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
          }
        }
      }

      if (!partOk) {
        throw lastErr || new Error(`Bo‘lak yuklanmadi: ${part.file}`);
      }
    }

    if (loaded !== total) {
      throw new Error(`Yuklab olish uzilib qoldi (${formatBytes(loaded)} / ${formatBytes(total)})`);
    }
    if (!isZipBuffer(out.buffer)) {
      throw new Error("Yig‘ilgan fayl to‘g‘ri ZIP arxiv emas");
    }

    return this.savePack({
      id,
      gameId,
      name,
      data: out.buffer,
      source: manifestUrl,
      isCustom: false
    });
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

  /**
   * Unpacks cached ZIP archives inside a dedicated Web Worker so the UI never freezes.
   * @param {Array<{name: string, data: ArrayBuffer}>} packs
   * @param {AbortSignal} [signal]
   */
  unpackPacks(packs, signal = undefined) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(new DOMException("Bekor qilindi", "AbortError"));
        return;
      }
      const worker = new Worker(new URL("./unzip-worker.js", import.meta.url), { type: "module" });
      const buffers = packs.map((p) => p.data);

      const onAbort = () => {
        worker.terminate();
        reject(new DOMException("Bekor qilindi", "AbortError"));
      };
      signal?.addEventListener("abort", onAbort, { once: true });

      const cleanup = () => {
        signal?.removeEventListener("abort", onAbort);
        worker.terminate();
      };

      worker.onmessage = (event) => {
        cleanup();
        const res = event.data;
        if (!res?.ok) {
          reject(new Error(res?.error || "Arxiv ochishda xato"));
          return;
        }
        const files = new Map();
        for (const [path, buf] of res.entries) {
          files.set(path, new Uint8Array(buf));
        }
        resolve({ files, hasCstrike: res.hasCstrike, hasValve: res.hasValve });
      };

      worker.onerror = (err) => {
        cleanup();
        reject(new Error(err?.message || "Unzip worker xatosi"));
      };

      try {
        worker.postMessage({ buffers }, buffers);
      } catch (err) {
        cleanup();
        reject(err);
      }
    });
  }
}
