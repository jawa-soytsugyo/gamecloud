import { unzipSync } from "../vendor/fflate/browser.js";

function normalizeZipPath(rawPath) {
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

self.onmessage = (event) => {
  try {
    const buffers = event.data?.buffers || [];
    const fileMap = new Map();
    let hasCstrike = false;
    let hasValve = false;

    for (const buf of buffers) {
      const unpacked = unzipSync(new Uint8Array(buf));
      for (const [rawName, content] of Object.entries(unpacked)) {
        if (!content || rawName.endsWith("/")) continue;
        const relPath = normalizeZipPath(rawName);
        if (!relPath) continue;
        if (relPath.startsWith("cstrike/")) hasCstrike = true;
        if (relPath.startsWith("valve/")) hasValve = true;
        fileMap.set(relPath, content);
      }
    }

    const entries = [];
    const transferables = [];
    for (const [relPath, bytes] of fileMap.entries()) {
      const slice =
        bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
          ? bytes.buffer
          : bytes.slice().buffer;
      entries.push([relPath, slice]);
      transferables.push(slice);
    }

    self.postMessage({ ok: true, entries, hasCstrike, hasValve }, transferables);
  } catch (err) {
    self.postMessage({ ok: false, error: err?.message || String(err) });
  }
};
