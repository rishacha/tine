// Reading what a user attached, and refusing what cannot be sent.
//
// Two shapes only, and the split is not arbitrary: an **image** goes to the provider
// as an image part (a data URL, which every vision model understands), while a
// **text** file is inlined into the message as text. Inlining is deliberate — it
// works with every model, needs no provider file-upload API, and keeps the file's
// bytes inside the message the user can see in the transcript.
//
// Everything else is refused with a reason, because a silent drop is the one
// outcome a user cannot debug.

import { dataUrl } from "./base64";
import type { Attachment } from "./conversations";

/** A vision model's image limit is generous; this keeps a stray 40 MB photo out of
 *  memory and out of the request. */
export const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
/** Text is inlined into the prompt, so it spends context: half a megabyte is
 *  already ~125k tokens of prose. */
export const MAX_TEXT_BYTES = 512 * 1024;
/** How many files one message may carry. */
export const MAX_ATTACHMENTS = 8;

/** Why a file could not be attached. A *reason*, so the panel can localize it. */
export type AttachmentRefusal = "too-many" | "too-large" | "not-supported" | "unreadable";

export interface AttachmentResult {
  attachment: Attachment | null;
  refusal: AttachmentRefusal | null;
}

/** Raster formats every vision provider accepts. SVG is deliberately absent: it is
 *  text, and providers reject it as an image — it is attached as text instead. */
const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif", "image/bmp", "image/avif"]);

/** Extensions read as text when the browser reports no useful type. */
const TEXT_EXTENSIONS = new Set([
  "md", "markdown", "mdx", "txt", "org", "rst", "json", "json5", "jsonc", "yaml", "yml",
  "csv", "tsv", "log", "xml", "svg", "toml", "ini", "cfg", "conf", "env",
  "js", "jsx", "mjs", "cjs", "ts", "tsx", "py", "rb", "php", "go", "rs", "java", "kt",
  "swift", "dart", "c", "h", "cc", "cpp", "hpp", "cs", "sh", "bash", "zsh", "fish",
  "sql", "html", "htm", "css", "scss", "less", "vue", "svelte", "lua", "r", "jl",
  "clj", "cljs", "cljc", "edn", "ex", "exs", "erl", "hs", "scala", "pl", "tex",
]);

/** Types the browser reports as text even without an extension we know. */
const TEXT_TYPES = new Set([
  "application/json", "application/xml", "application/x-yaml", "application/javascript",
  "application/x-sh", "application/x-httpd-php", "application/sql",
]);

function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot < 0 ? "" : name.slice(dot + 1).toLowerCase();
}

/** `image` | `text` | `null` (cannot be sent). */
export function classify(name: string, mediaType: string): "image" | "text" | null {
  const type = mediaType.toLowerCase().split(";")[0].trim();
  const extension = extensionOf(name);
  // An image type we do not send as an image falls through: SVG is an `image/*` type
  // that providers reject, and it is text, so it gets the text path instead of a no.
  if (type.startsWith("image/") && IMAGE_TYPES.has(type)) return "image";
  if (type.startsWith("text/") || TEXT_TYPES.has(type)) return "text";
  // An unknown browser type still gets a chance by extension: a `.md` served as
  // `application/octet-stream` is a text file, and refusing it would be wrong.
  if (TEXT_EXTENSIONS.has(extension)) return "text";
  if (IMAGE_TYPES.has(`image/${extension}`) || extension === "jpg") return "image";
  return null;
}

let seq = 0;

/**
 * Read one file, or say why it cannot be sent.
 *
 * Reading goes through the file's own `text()` / `arrayBuffer()` rather than a
 * `FileReader`: the promise-based methods are the current standard, and they exist
 * everywhere this code runs (the webview, and the DOM-less test environment), which
 * a callback-based reader does not guarantee.
 */
async function read(file: File, kind: "image" | "text"): Promise<string> {
  if (kind === "text") return file.text();
  return dataUrl(file.type || "image/png", new Uint8Array(await file.arrayBuffer()));
}

/**
 * Read one file into an attachment, or say why it cannot be sent.
 *
 * `already` is how many this message already carries, so the cap is enforced before
 * anything is read — a dropped 500th file must not first be decoded.
 */
export async function readAttachment(file: File, already = 0): Promise<AttachmentResult> {
  if (already >= MAX_ATTACHMENTS) return { attachment: null, refusal: "too-many" };
  const kind = classify(file.name, file.type);
  if (!kind) return { attachment: null, refusal: "not-supported" };
  if (file.size > (kind === "image" ? MAX_IMAGE_BYTES : MAX_TEXT_BYTES)) {
    return { attachment: null, refusal: "too-large" };
  }
  try {
    return {
      attachment: {
        id: `att-${++seq}`,
        name: file.name || (kind === "image" ? "image" : "file"),
        kind,
        mediaType: file.type || (kind === "image" ? "image/png" : "text/plain"),
        data: await read(file, kind),
        size: file.size,
      },
      refusal: null,
    };
  } catch {
    return { attachment: null, refusal: "unreadable" };
  }
}

/** Read a list of picked or dropped files, in order, stopping at the cap. */
export async function readAttachments(
  files: readonly File[],
  already = 0,
): Promise<AttachmentResult[]> {
  const results: AttachmentResult[] = [];
  for (const file of files) {
    const result = await readAttachment(file, already + results.filter((item) => item.attachment).length);
    results.push(result);
  }
  return results;
}

/** Bytes as a chip label ("1.2 MB"), so a size is readable at a glance. */
export function formatBytes(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(0)} kB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}
