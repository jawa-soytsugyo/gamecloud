import { Unzip, UnzipInflate } from "../vendor/fflate/browser.js";

const BATCH_FLUSH_BYTES = 12 * 1024 * 1024;
const EMPTY_U8 = new Uint8Array(0);
const NOOP = () => {};
const ASCII_DECODER = new TextDecoder("latin1");

const ALWAYS_SKIP_WADS = new Set([
  "cs_havana.wad",
  "chateau.wad",
  "torntextures.wad",
  "de_piranesi.wad",
  "de_airstrip.wad",
  "de_storm.wad",
  "cs_office.wad",
  "cs_747.wad",
  "tswad.wad",
  "de_aztec.wad",
  "de_vertigo.wad",
  "cstraining.wad",
  "n0th1ng.wad",
  "ajawad.wad",
  "prodigy.wad",
  "xeno.wad",
  "liquids.wad"
]);

const ALWAYS_SKIP_EXTS = [".ico", ".icns", ".htm", ".html", ".db", ".url"];

const MAP_SKYBOX = {
  cs_assault: "city1",
  cs_italy: "green",
  de_dust2: "des",
  de_inferno: "green",
  de_nuke: "desert",
  de_train: "trainyard",
  cs_office: "office",
  de_aztec: "doom1",
  de_cbble: "green",
  de_dust: "des"
};

const KNOWN_MAPS = new Set(Object.keys(MAP_SKYBOX));
const ALLOWED_SKYBOX_RE = /^(city1|des|desert|doom1|green|office|trainyard)(bk|dn|ft|lf|rt|up)\.tga$/;

const KEEP_VALVE_MODEL_RE =
  /^(player|playert|scientist|abone_template|skeleton|.*gibs|gib_|shell|shotgunshell|shrapnel|chick|feather|winebottle|hostage|pred_plant|w_weaponbox|w_suit|w_battery|w_medkit|w_antidote|w_longjump|barney|gman)/i;

const CORE_WADS = new Set([
  "decals.wad",
  "cached.wad",
  "fonts.wad",
  "gfx.wad",
  "spraypaint.wad",
  "tempdecal.wad",
  "halflife.wad"
]);

const MAP_SPECIFIC_WAD_USERS = {
  "cs_assault.wad": new Set(["cs_assault"]),
  "itsitaly.wad": new Set(["cs_italy"]),
  "cs_dust.wad": new Set(["de_dust", "de_dust2"]),
  "cs_bdog.wad": new Set(["de_train", "cs_office"]),
  "cs_cbble.wad": new Set(["de_cbble"]),
  "cstrike.wad": new Set(["de_nuke", "cs_italy", "de_train", "de_cbble"])
};

const SPECIAL_WAD_TEXTURES = new Set([
  "sky",
  "clip",
  "aaatrigger",
  "hint",
  "skip",
  "origin",
  "null",
  "black",
  "white"
]);

/**
 * Normalizes a ZIP entry path to `cstrike/...` or `valve/...` (returns null if outside both roots).
 * @param {string} rawPath
 * @returns {string | null}
 */
export function normalizeZipPath(rawPath) {
  const clean = rawPath.replace(/\\/g, "/").replace(/^\/+/, "");
  const parts = clean.split("/").filter(Boolean);
  const rootIdx = parts.findIndex((p) => {
    const lower = p.toLowerCase();
    return lower === "cstrike" || lower === "valve";
  });
  if (rootIdx === -1) return null;
  const rootFolder = parts[rootIdx].toLowerCase();
  const rest = parts.slice(rootIdx + 1);
  if (rest.length === 0) return null;
  return `${rootFolder}/${rest.join("/")}`;
}

/**
 * Determines whether a normalized asset path should be skipped to minimize RAM usage.
 * Custom user-uploaded `.zip` packs are NEVER filtered.
 * @param {string} relPath
 * @param {{ isCustom?: boolean, lowRamMode?: boolean, selectedMap?: string | null, hasCustomPacks?: boolean }} ctx
 * @returns {boolean}
 */
export function shouldSkipFile(relPath, ctx) {
  if (ctx?.isCustom) return false;

  const lower = relPath.toLowerCase();
  const slashIdx = lower.lastIndexOf("/");
  const basename = slashIdx >= 0 ? lower.slice(slashIdx + 1) : lower;

  for (let i = 0; i < ALWAYS_SKIP_EXTS.length; i++) {
    if (lower.endsWith(ALWAYS_SKIP_EXTS[i])) return true;
  }

  if (
    lower.startsWith("cstrike/sound/storm/") ||
    lower.startsWith("cstrike/sound/de_torn/") ||
    lower.startsWith("cstrike/manual/") ||
    lower === "cstrike/maps/de_dust2_2x2.nav" ||
    lower.startsWith("cstrike/gfx/vgui/") ||
    lower.startsWith("valve/gfx/vgui/")
  ) {
    return true;
  }

  const mapLower =
    ctx?.selectedMap && ctx.selectedMap !== "menu" ? String(ctx.selectedMap).toLowerCase() : null;
  const mapScopeActive = Boolean(ctx?.lowRamMode && mapLower && !ctx?.hasCustomPacks);

  if (lower.endsWith(".wad")) {
    if (ALWAYS_SKIP_WADS.has(basename)) return true;
    if (mapScopeActive && KNOWN_MAPS.has(mapLower) && !CORE_WADS.has(basename)) {
      const allowedMaps = MAP_SPECIFIC_WAD_USERS[basename];
      if (allowedMaps && !allowedMaps.has(mapLower)) {
        return true;
      }
    }
    return false;
  }

  if (lower.startsWith("cstrike/gfx/env/") || lower.startsWith("valve/gfx/env/")) {
    const match = ALLOWED_SKYBOX_RE.exec(basename);
    if (!match) return true;
    if (mapScopeActive) {
      const neededSky = MAP_SKYBOX[mapLower];
      if (neededSky && match[1] !== neededSky) {
        return true;
      }
    }
    return false;
  }

  if (lower.startsWith("valve/models/")) {
    if (lower.startsWith("valve/models/player/")) return true;
    if (!KEEP_VALVE_MODEL_RE.test(basename)) return true;
    return false;
  }

  if (mapScopeActive && lower.startsWith("cstrike/maps/")) {
    const dotIdx = basename.lastIndexOf(".");
    const stem = dotIdx > 0 ? basename.slice(0, dotIdx) : basename;
    if (stem !== mapLower && stem !== `${mapLower}_detail`) {
      return true;
    }
  }

  return false;
}

function readNullTerminatedAscii(bytes, start, maxLen) {
  let end = start;
  const limit = Math.min(bytes.byteLength, start + maxLen);
  while (end < limit && bytes[end] !== 0) {
    end += 1;
  }
  return ASCII_DECODER.decode(bytes.subarray(start, end));
}

/**
 * Parses GoldSrc BSP v30 Lump 2 (miptex) and collects lowercase names of external WAD textures
 * (`offsets[0] === 0`) into `outSet`.
 * @param {Uint8Array} bspBytes
 * @param {Set<string>} outSet
 * @returns {boolean} True if `bspBytes` is a valid GoldSrc BSP v30 header & Lump 2.
 */
export function extractBspExternalTextures(bspBytes, outSet) {
  if (!bspBytes || bspBytes.byteLength < 32) return false;
  const dv = new DataView(bspBytes.buffer, bspBytes.byteOffset, bspBytes.byteLength);
  if (dv.getInt32(0, true) !== 30) return false;

  // Lump 2 (textures) sits at byte offset 4 + 2*8 = 20 (uint32 fileofs, uint32 filelen)
  const texOff = dv.getUint32(20, true);
  const texLen = dv.getUint32(24, true);
  if (texLen < 4 || texOff + texLen > bspBytes.byteLength) return false;

  const numMiptex = dv.getUint32(texOff, true);
  const texEnd = texOff + texLen;
  if (texOff + 4 + numMiptex * 4 > texEnd) return false;

  for (let i = 0; i < numMiptex; i++) {
    const relOfs = dv.getInt32(texOff + 4 + i * 4, true);
    if (relOfs < 0) continue;
    const mOff = texOff + relOfs;
    if (mOff < texOff || mOff + 40 > texEnd) continue;

    // miptex_t: char name[16], uint32 width, uint32 height, uint32 offsets[4]
    const mip0 = dv.getUint32(mOff + 24, true);
    if (mip0 === 0) {
      const name = readNullTerminatedAscii(bspBytes, mOff, 16).toLowerCase();
      if (name) outSet.add(name);
    }
  }

  return true;
}

/**
 * Compacts a GoldSrc WAD3 archive (e.g. `valve/halflife.wad`) so it retains ONLY lumps referenced
 * by kept BSPs (plus special engine utility textures and animated sibling frames).
 * Falls back safely to the original buffer if header is invalid or no BSPs were parsed.
 * @param {Uint8Array} wadBytes
 * @param {Set<string>} neededTextures
 * @param {number} parsedBspCount
 * @returns {{ data: Uint8Array, lumpsBefore: number, lumpsAfter: number, compacted: boolean }}
 */
export function compactWad3(wadBytes, neededTextures, parsedBspCount) {
  if (!wadBytes || wadBytes.byteLength < 12) {
    return { data: wadBytes, lumpsBefore: 0, lumpsAfter: 0, compacted: false };
  }

  // Verify "WAD3" magic
  if (wadBytes[0] !== 0x57 || wadBytes[1] !== 0x41 || wadBytes[2] !== 0x44 || wadBytes[3] !== 0x33) {
    return { data: wadBytes, lumpsBefore: 0, lumpsAfter: 0, compacted: false };
  }

  const dv = new DataView(wadBytes.buffer, wadBytes.byteOffset, wadBytes.byteLength);
  const numLumps = dv.getUint32(4, true);
  const dirOffset = dv.getUint32(8, true);

  if (numLumps === 0 || dirOffset < 12 || dirOffset + numLumps * 32 > wadBytes.byteLength) {
    return { data: wadBytes, lumpsBefore: numLumps, lumpsAfter: numLumps, compacted: false };
  }

  // Fallback safety: if no valid BSP was parsed at all, keep every lump intact
  if (!parsedBspCount || parsedBspCount <= 0) {
    return { data: wadBytes, lumpsBefore: numLumps, lumpsAfter: numLumps, compacted: false };
  }

  // Collect stems of animated textures (`+0foo` -> keep `+1foo`, `+afoo`, etc.)
  const animStems = new Set();
  for (const texName of neededTextures) {
    if (texName.length >= 2 && texName.charCodeAt(0) === 0x2b) {
      animStems.add(texName.slice(2));
    }
  }

  const kept = [];
  let dataBytesNeeded = 0;

  for (let i = 0; i < numLumps; i++) {
    const entryOff = dirOffset + i * 32;
    const nameLower = readNullTerminatedAscii(wadBytes, entryOff + 16, 16).toLowerCase();
    const isNeeded =
      neededTextures.has(nameLower) ||
      SPECIAL_WAD_TEXTURES.has(nameLower) ||
      (animStems.size > 0 && nameLower.length >= 2 && nameLower.charCodeAt(0) === 0x2b && animStems.has(nameLower.slice(2)));

    if (!isNeeded) continue;

    const filepos = dv.getUint32(entryOff, true);
    const disksize = dv.getUint32(entryOff + 4, true);
    const size = dv.getUint32(entryOff + 8, true);
    if (filepos < 12 || filepos + disksize > wadBytes.byteLength) {
      return { data: wadBytes, lumpsBefore: numLumps, lumpsAfter: numLumps, compacted: false };
    }

    const alignedSize = (disksize + 3) & ~3;
    kept.push({
      filepos,
      disksize,
      size,
      type: wadBytes[entryOff + 12],
      compression: wadBytes[entryOff + 13],
      pad: dv.getUint16(entryOff + 14, true),
      nameOff: entryOff + 16,
      alignedSize
    });
    dataBytesNeeded += alignedSize;
  }

  if (kept.length === 0 || kept.length >= numLumps) {
    return { data: wadBytes, lumpsBefore: numLumps, lumpsAfter: numLumps, compacted: false };
  }

  const newDirOffset = 12 + dataBytesNeeded;
  const totalBytes = newDirOffset + kept.length * 32;
  const out = new Uint8Array(totalBytes);
  const outDv = new DataView(out.buffer);

  // Write WAD3 header
  out[0] = 0x57; // 'W'
  out[1] = 0x41; // 'A'
  out[2] = 0x44; // 'D'
  out[3] = 0x33; // '3'
  outDv.setUint32(4, kept.length, true);
  outDv.setUint32(8, newDirOffset, true);

  let writePos = 12;
  for (let i = 0; i < kept.length; i++) {
    const item = kept[i];
    out.set(wadBytes.subarray(item.filepos, item.filepos + item.disksize), writePos);

    const dirPos = newDirOffset + i * 32;
    outDv.setUint32(dirPos, writePos, true);
    outDv.setUint32(dirPos + 4, item.disksize, true);
    outDv.setUint32(dirPos + 8, item.size, true);
    out[dirPos + 12] = item.type;
    out[dirPos + 13] = item.compression;
    outDv.setUint16(dirPos + 14, item.pad, true);
    out.set(wadBytes.subarray(item.nameOff, item.nameOff + 16), dirPos + 16);

    writePos += item.alignedSize;
  }

  return {
    data: out,
    lumpsBefore: numLumps,
    lumpsAfter: kept.length,
    compacted: true
  };
}

// Synchronous flag toggled around file.start() so skipped DEFLATE entries perform ZERO decompression
let skipNextDecoder = false;

class SmartUnzipInflate {
  constructor() {
    this.skip = skipNextDecoder;
    if (!this.skip) {
      this.i = new UnzipInflate();
      this.i.ondata = (err, dat, final) => {
        this.ondata(err, dat, final);
      };
    }
  }

  push(chunk, final) {
    if (this.skip) {
      if (final) this.ondata(null, EMPTY_U8, true);
      return;
    }
    this.i.push(chunk, final);
  }
}
SmartUnzipInflate.compression = 8;

function mergeChunksTight(chunks, totalLen) {
  if (totalLen === 0) return new Uint8Array(0);
  if (chunks.length === 1 && chunks[0].byteOffset === 0 && chunks[0].byteLength === chunks[0].buffer.byteLength) {
    return chunks[0];
  }
  const merged = new Uint8Array(totalLen);
  let offset = 0;
  for (let i = 0; i < chunks.length; i++) {
    merged.set(chunks[i], offset);
    offset += chunks[i].byteLength;
  }
  return merged;
}

/**
 * Creates a streaming unzip session handler. Decoupled from `self.postMessage` so it can run
 * identically inside a Web Worker or inside standalone Node verification tests.
 * @param {(msg: any, transferables?: Transferable[]) => void} postFn
 */
export function createUnzipSession(postFn) {
  let selectedMap = null;
  let lowRamMode = false;
  let hasCustomPacks = false;
  let currentIsCustom = false;

  let hasCstrike = false;
  let hasValve = false;
  let keptMapsSet = new Set();
  let neededWadTextures = new Set();
  let parsedBspCount = 0;
  let heldHalflifeWad = null;

  let pendingBatch = new Map();
  let pendingBatchBytes = 0;

  let unzipper = null;
  let streamErr = null;

  let stats = {
    totalBytes: 0,
    keptFiles: 0,
    skippedFiles: 0,
    skippedBytes: 0,
    wadBeforeBytes: 0,
    wadAfterBytes: 0,
    wadLumpsBefore: 0,
    wadLumpsAfter: 0
  };

  function flushBatch() {
    if (pendingBatch.size === 0) return;
    const entries = [];
    const transferables = [];
    for (const [relPath, ab] of pendingBatch.entries()) {
      entries.push([relPath, ab]);
      transferables.push(ab);
    }
    pendingBatch.clear();
    pendingBatchBytes = 0;
    postFn({ type: "batch", entries }, transferables);
  }

  function enqueueForBatch(relPath, bytes) {
    const ab =
      bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
        ? bytes.buffer
        : bytes.slice().buffer;
    const prev = pendingBatch.get(relPath);
    if (prev) {
      pendingBatchBytes -= prev.byteLength;
      stats.totalBytes -= prev.byteLength;
    } else {
      stats.keptFiles += 1;
    }
    pendingBatch.set(relPath, ab);
    pendingBatchBytes += ab.byteLength;
    stats.totalBytes += ab.byteLength;

    if (pendingBatchBytes >= BATCH_FLUSH_BYTES) {
      flushBatch();
    }
  }

  function onFileComplete(relPath, bytes) {
    const lower = relPath.toLowerCase();
    if (lower.startsWith("cstrike/")) hasCstrike = true;
    if (lower.startsWith("valve/")) hasValve = true;

    if (lower.endsWith(".bsp")) {
      if (lower.startsWith("cstrike/maps/")) {
        const mapName = relPath.slice("cstrike/maps/".length, -4);
        if (mapName) keptMapsSet.add(mapName);
      }
      if (!hasCustomPacks && extractBspExternalTextures(bytes, neededWadTextures)) {
        parsedBspCount += 1;
      }
    }

    // Hold valve/halflife.wad until finalize so we can compact it against ALL kept BSPs
    if (!hasCustomPacks && lower === "valve/halflife.wad") {
      heldHalflifeWad = { relPath, bytes };
      return;
    }

    enqueueForBatch(relPath, bytes);
  }

  function skipFile(file) {
    stats.skippedFiles += 1;
    stats.skippedBytes += file.originalSize || 0;
    file.ondata = NOOP;
    skipNextDecoder = true;
    try {
      file.start();
    } finally {
      skipNextDecoder = false;
    }
  }

  function attachOnFile(uz) {
    uz.onfile = (file) => {
      if (!file?.name || file.name.endsWith("/")) {
        skipFile(file);
        return;
      }
      const relPath = normalizeZipPath(file.name);
      if (!relPath) {
        skipFile(file);
        return;
      }
      if (
        shouldSkipFile(relPath, {
          isCustom: currentIsCustom,
          lowRamMode,
          selectedMap,
          hasCustomPacks
        })
      ) {
        skipFile(file);
        return;
      }

      const expectedSize =
        Number.isInteger(file.originalSize) && file.originalSize > 0 ? file.originalSize : -1;

      if (expectedSize > 0) {
        let out = new Uint8Array(expectedSize);
        let offset = 0;
        let overflowChunks = null;

        file.ondata = (err, dat, final) => {
          if (err) {
            if (!streamErr) streamErr = err;
            out = null;
            overflowChunks = null;
            return;
          }
          if (dat && dat.byteLength > 0) {
            if (!overflowChunks && offset + dat.byteLength <= out.byteLength) {
              out.set(dat, offset);
              offset += dat.byteLength;
            } else {
              if (!overflowChunks) {
                overflowChunks = offset > 0 ? [out.slice(0, offset)] : [];
                out = null;
              }
              overflowChunks.push(dat.slice());
              offset += dat.byteLength;
            }
          }
          if (final) {
            let finalBytes;
            if (overflowChunks) {
              finalBytes = mergeChunksTight(overflowChunks, offset);
              overflowChunks = null;
            } else if (offset === out.byteLength) {
              finalBytes = out;
              out = null;
            } else {
              finalBytes = out.slice(0, offset);
              out = null;
            }
            onFileComplete(relPath, finalBytes);
          }
        };
      } else {
        let chunks = [];
        let totalLen = 0;

        file.ondata = (err, dat, final) => {
          if (err) {
            if (!streamErr) streamErr = err;
            chunks = null;
            return;
          }
          if (dat && dat.byteLength > 0) {
            // Always copy out of input/inflate scratch buffer so 22 MB chunks are never pinned
            chunks.push(dat.slice());
            totalLen += dat.byteLength;
          }
          if (final) {
            const finalBytes = mergeChunksTight(chunks, totalLen);
            chunks = null;
            onFileComplete(relPath, finalBytes);
          }
        };
      }

      skipNextDecoder = false;
      file.start();
    };
  }

  return function handleMessage(msg) {
    try {
      const cmd = msg?.cmd;
      if (cmd === "init") {
        selectedMap = msg.selectedMap ?? null;
        lowRamMode = Boolean(msg.lowRamMode);
        hasCustomPacks = Boolean(msg.hasCustomPacks);
        currentIsCustom = false;
        hasCstrike = false;
        hasValve = false;
        keptMapsSet = new Set();
        neededWadTextures = new Set();
        parsedBspCount = 0;
        heldHalflifeWad = null;
        pendingBatch.clear();
        pendingBatchBytes = 0;
        unzipper = null;
        streamErr = null;
        stats = {
          totalBytes: 0,
          keptFiles: 0,
          skippedFiles: 0,
          skippedBytes: 0,
          wadBeforeBytes: 0,
          wadAfterBytes: 0,
          wadLumpsBefore: 0,
          wadLumpsAfter: 0
        };
        postFn({ type: "ready" });
        return;
      }

      if (cmd === "startPack") {
        currentIsCustom = Boolean(msg.isCustom);
        streamErr = null;
        unzipper = new Unzip();
        unzipper.register(SmartUnzipInflate);
        attachOnFile(unzipper);
        postFn({ type: "packReady" });
        return;
      }

      if (cmd === "chunk") {
        if (!unzipper) {
          throw new Error("Unzip oqimi boshlanmagan (startPack chaqirilmagan)");
        }
        const chunkBytes = msg.buf ? new Uint8Array(msg.buf) : EMPTY_U8;
        const isFinal = Boolean(msg.final);
        unzipper.push(chunkBytes, isFinal);
        if (streamErr) {
          const errToThrow = streamErr;
          streamErr = null;
          throw errToThrow;
        }
        if (isFinal) {
          unzipper = null;
          flushBatch();
        }
        postFn({ type: "chunkDone" });
        return;
      }

      if (cmd === "finalize") {
        if (heldHalflifeWad) {
          const { relPath, bytes } = heldHalflifeWad;
          heldHalflifeWad = null;
          const beforeBytes = bytes.byteLength;
          const compacted = compactWad3(bytes, neededWadTextures, parsedBspCount);
          stats.wadBeforeBytes = beforeBytes;
          stats.wadAfterBytes = compacted.data.byteLength;
          stats.wadLumpsBefore = compacted.lumpsBefore;
          stats.wadLumpsAfter = compacted.lumpsAfter;
          if (compacted.compacted) {
            stats.skippedBytes += Math.max(0, beforeBytes - compacted.data.byteLength);
          }
          enqueueForBatch(relPath, compacted.data);
        }
        flushBatch();
        const keptMaps = Array.from(keptMapsSet).sort();
        postFn({
          type: "done",
          hasCstrike,
          hasValve,
          keptMaps,
          stats
        });
        return;
      }

      throw new Error(`Noma'lum worker buyrug‘i: ${String(cmd)}`);
    } catch (err) {
      unzipper = null;
      heldHalflifeWad = null;
      pendingBatch.clear();
      pendingBatchBytes = 0;
      postFn({ type: "error", error: err?.message || String(err) });
    }
  };
}

if (typeof self !== "undefined" && typeof self.postMessage === "function") {
  const handleMessage = createUnzipSession((msg, transferables) => {
    if (transferables && transferables.length > 0) {
      self.postMessage(msg, transferables);
    } else {
      self.postMessage(msg);
    }
  });
  self.onmessage = (event) => handleMessage(event.data);
}
