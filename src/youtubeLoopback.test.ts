// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { loopbackYoutubePlayer, youtubeLoopbackEmbed } from "./youtubeLoopback";

it("accepts only the native loopback origin", () => {
  vi.stubGlobal("__TINE_YOUTUBE_EMBED_ORIGIN__", "http://127.0.0.1:49152");
  expect(youtubeLoopbackEmbed("JI-AyLv68Xs")).toBe("http://127.0.0.1:49152/embed/JI-AyLv68Xs");
  vi.stubGlobal("__TINE_YOUTUBE_EMBED_ORIGIN__", "https://example.com");
  expect(youtubeLoopbackEmbed("JI-AyLv68Xs")).toBeUndefined();
  vi.unstubAllGlobals();
});

it("scopes wrapper state and seek commands to the iframe origin", () => {
  const iframe = document.createElement("iframe");
  iframe.src = "http://127.0.0.1:49152/embed/JI-AyLv68Xs";
  document.body.append(iframe);
  const onPlaying = vi.fn();
  const player = loopbackYoutubePlayer(iframe, onPlaying);
  const post = vi.spyOn(iframe.contentWindow!, "postMessage");
  player.seekTo(42, true);
  expect(post).toHaveBeenCalledWith(
    { type: "tine-youtube-seek", seconds: 42, allowSeekAhead: true },
    "http://127.0.0.1:49152",
  );
  window.dispatchEvent(new MessageEvent("message", {
    origin: "http://127.0.0.1:49152",
    source: iframe.contentWindow,
    data: { type: "tine-youtube-state", currentTime: 43.5, playerState: 1 },
  }));
  expect(player.getCurrentTime()).toBe(43.5);
  expect(onPlaying).toHaveBeenCalledOnce();
  window.dispatchEvent(new MessageEvent("message", {
    origin: "https://example.com",
    source: iframe.contentWindow,
    data: { type: "tine-youtube-state", currentTime: 99 },
  }));
  expect(player.getCurrentTime()).toBe(43.5);
  player.destroy?.();
  iframe.remove();
});
