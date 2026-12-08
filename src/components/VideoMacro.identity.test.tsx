import { afterEach, expect, it, vi } from "vitest";
import { render } from "solid-js/web";
import { VideoMacro, youtubeTimestampMacroFor } from "./Macro";

afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ""; });

// Diagnostic evidence for GH #600: the shared markup is identical on macOS
// and Linux. Linux's native WebProcess hook supplies its HTTP Referer; this
// iframe policy cannot manufacture a Referer from a tauri: parent on macOS.
it.each(["Mozilla/5.0 (Macintosh; Intel Mac OS X)", "Mozilla/5.0 (X11; Linux x86_64)"])("documents the generated YouTube iframe identity boundary on %s", (userAgent) => {
  vi.stubGlobal("navigator", { userAgent });
  const root = document.createElement("div");
  document.body.append(root);
  const dispose = render(() => <VideoMacro body="video https://youtu.be/JI-AyLv68Xs" />, root);
  const iframe = root.querySelector("iframe")!;
  const url = new URL(iframe.src);
  expect(url.origin).toBe("https://www.youtube.com");
  expect(url.pathname).toBe("/embed/JI-AyLv68Xs");
  expect(url.searchParams.get("enablejsapi")).toBe("1");
  expect(url.searchParams.has("origin")).toBe(false);
  expect(url.searchParams.has("widget_referrer")).toBe(false);
  expect(iframe.getAttribute("referrerpolicy")).toBe("strict-origin-when-cross-origin");
  dispose();
});

it("uses the native loopback wrapper when macOS production provides one", () => {
  vi.stubGlobal("__TINE_YOUTUBE_EMBED_ORIGIN__", "http://127.0.0.1:49152");
  const root = document.createElement("div");
  document.body.append(root);
  const dispose = render(() => <VideoMacro body="youtube JI-AyLv68Xs" />, root);
  const iframe = root.querySelector("iframe")!;
  expect(iframe.src).toBe("http://127.0.0.1:49152/embed/JI-AyLv68Xs");
  expect(iframe.dataset.youtubeVideoId).toBe("JI-AyLv68Xs");
  expect(iframe.getAttribute("referrerpolicy")).toBe("strict-origin-when-cross-origin");
  const target = document.createElement("span");
  root.append(target);
  window.dispatchEvent(new MessageEvent("message", {
    origin: "http://127.0.0.1:49152",
    source: iframe.contentWindow,
    data: { type: "tine-youtube-state", currentTime: 65.8, playerState: 1 },
  }));
  expect(youtubeTimestampMacroFor(target)).toBe("{{youtube-timestamp 65}}");
  dispose();
});
