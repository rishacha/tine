import type { YoutubePlayer } from "./youtubePlayer";

type LoopbackGlobal = typeof globalThis & { __TINE_YOUTUBE_EMBED_ORIGIN__?: unknown };

/** macOS production supplies this origin from its loopback-only native server.
 * Development and platforms whose WebView sends a Referer use YouTube directly. */
export function youtubeLoopbackEmbed(videoId: string): string | undefined {
  const value = (globalThis as LoopbackGlobal).__TINE_YOUTUBE_EMBED_ORIGIN__;
  if (typeof value !== "string" || !/^http:\/\/127\.0\.0\.1:\d+$/.test(value)) return undefined;
  return `${value}/embed/${videoId}`;
}

type LoopbackState = { type?: unknown; currentTime?: unknown; playerState?: unknown };

/** Adapt the loopback wrapper's postMessage protocol to the player boundary
 * shared with YouTube's IFrame API. Only the wrapper's own origin and window
 * may update playback state; seek commands go only to that same origin. */
export function loopbackYoutubePlayer(iframe: HTMLIFrameElement, onPlaying: () => void): YoutubePlayer {
  const origin = new URL(iframe.src).origin;
  const view = iframe.ownerDocument.defaultView ?? window;
  let currentTime = 0;
  const onMessage = (event: MessageEvent) => {
    if (event.origin !== origin || event.source !== iframe.contentWindow) return;
    const message = event.data as LoopbackState | null;
    if (message?.type !== "tine-youtube-state") return;
    if (typeof message.currentTime === "number" && Number.isFinite(message.currentTime)) {
      currentTime = Math.max(0, message.currentTime);
    }
    if (message.playerState === 1) onPlaying();
  };
  view.addEventListener("message", onMessage);
  return {
    seekTo(seconds, allowSeekAhead) {
      iframe.contentWindow?.postMessage({ type: "tine-youtube-seek", seconds, allowSeekAhead }, origin);
    },
    getCurrentTime() {
      return currentTime;
    },
    destroy() {
      view.removeEventListener("message", onMessage);
    },
  };
}
