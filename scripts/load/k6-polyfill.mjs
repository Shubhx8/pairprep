// Runs BEFORE any lib0/yjs module evaluation inside k6 Goja via esbuild `inject`.
import k6Crypto from "k6/crypto";

if (typeof globalThis.crypto !== "object" || globalThis.crypto === null) {
  globalThis.crypto = {};
}
if (typeof globalThis.crypto.getRandomValues !== "function") {
  globalThis.crypto.getRandomValues = function getRandomValues(typedArray) {
    const bytes = new Uint8Array(k6Crypto.randomBytes(typedArray.byteLength));
    const view = new Uint8Array(
      typedArray.buffer,
      typedArray.byteOffset,
      typedArray.byteLength
    );
    view.set(bytes);
    return typedArray;
  };
}
