// Base64 of bytes, for a data URL.
//
// One implementation for both sides of the agent: the page (attachments) and the
// worker (image parts in a model request). `btoa` is a web standard available in a
// window, a worker and Node, and chunking matters because `String.fromCharCode` over
// a whole megabyte would blow the argument limit.

/** Base64 of `bytes`, chunked so a large image does not overflow the call stack. */
export function base64Bytes(bytes: Uint8Array): string {
  let binary = "";
  const CHUNK = 8192;
  for (let index = 0; index < bytes.length; index += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(index, index + CHUNK));
  }
  return btoa(binary);
}

/** Bytes as a data URL of `mediaType` — what a provider takes for an image. */
export function dataUrl(mediaType: string, bytes: Uint8Array): string {
  return `data:${mediaType};base64,${base64Bytes(bytes)}`;
}
