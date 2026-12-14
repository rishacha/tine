import { describe, expect, it } from "vitest";
import {
  MAX_ATTACHMENTS,
  MAX_TEXT_BYTES,
  classify,
  formatBytes,
  readAttachment,
  readAttachments,
} from "./attachments";

describe("what can be attached", () => {
  it("classifies images by type, generous with what counts as text", () => {
    expect(classify("shot.png", "image/png")).toBe("image");
    expect(classify("photo.jpg", "image/jpeg")).toBe("image");
    expect(classify("notes.md", "text/markdown")).toBe("text");
    expect(classify("data.json", "application/json")).toBe("text");
    // A text file the browser mislabels is still text: refusing it would be wrong.
    expect(classify("notes.org", "application/octet-stream")).toBe("text");
    expect(classify("main.rs", "")).toBe("text");
  });

  it("refuses what it cannot send, with no guessing", () => {
    // SVG is text, not an image: providers reject it as one.
    expect(classify("diagram.svg", "image/svg+xml")).toBe("text");
    expect(classify("archive.zip", "application/zip")).toBeNull();
    expect(classify("movie.mp4", "video/mp4")).toBeNull();
    expect(classify("report.pdf", "application/pdf")).toBeNull();
  });

  it("reads a text file into an attachment that carries its bytes", async () => {
    const result = await readAttachment(
      new File(["# Notes\n\nhello"], "notes.md", { type: "text/markdown" }),
    );
    expect(result.refusal).toBeNull();
    expect(result.attachment).toMatchObject({
      name: "notes.md",
      kind: "text",
      mediaType: "text/markdown",
      data: "# Notes\n\nhello",
    });
  });

  it("reads an image as a data URL the provider can take", async () => {
    const result = await readAttachment(new File(["png"], "shot.png", { type: "image/png" }));
    expect(result.attachment?.kind).toBe("image");
    expect(result.attachment?.data.startsWith("data:image/png;base64,")).toBe(true);
  });

  it("refuses a file it cannot send, and one past the size cap", async () => {
    const unsupported = await readAttachment(new File(["x"], "a.zip", { type: "application/zip" }));
    expect(unsupported).toEqual({ attachment: null, refusal: "not-supported" });

    const big = new File([new Uint8Array(MAX_TEXT_BYTES + 1)], "big.md", { type: "text/markdown" });
    const tooLarge = await readAttachment(big);
    expect(tooLarge).toEqual({ attachment: null, refusal: "too-large" });
  });

  it("stops at the attachment cap before reading anything", async () => {
    const files = Array.from(
      { length: 3 },
      (_, index) => new File(["x"], `f${index}.md`, { type: "text/markdown" }),
    );
    const results = await readAttachments(files, MAX_ATTACHMENTS);
    expect(results.every((result) => result.refusal === "too-many")).toBe(true);
    expect(results.every((result) => result.attachment === null)).toBe(true);

    // Under the cap, the whole batch is read.
    const ok = await readAttachments(files, MAX_ATTACHMENTS - 2);
    expect(ok.filter((result) => result.attachment).length).toBe(2);
    expect(ok.at(-1)?.refusal).toBe("too-many");
  });

  it("shows a size a person can read", () => {
    expect(formatBytes(48)).toBe("48 B");
    expect(formatBytes(2048)).toBe("2 kB");
    expect(formatBytes(3 * 1024 * 1024)).toBe("3.0 MB");
  });
});
