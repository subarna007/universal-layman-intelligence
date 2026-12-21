"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { usePlayer } from "./report-context";

/* Minimal typings for the YouTube IFrame Player API. */
interface YTPlayer {
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  playVideo(): void;
  destroy(): void;
}
interface YTNamespace {
  Player: new (
    el: HTMLElement | string,
    opts: {
      videoId: string;
      playerVars?: Record<string, string | number>;
      events?: { onReady?: () => void };
    },
  ) => YTPlayer;
}
declare global {
  interface Window {
    YT?: YTNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

let apiPromise: Promise<YTNamespace> | null = null;

function loadYouTubeApi(): Promise<YTNamespace> {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  apiPromise ??= new Promise<YTNamespace>((resolve, reject) => {
    const previous = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      previous?.();
      if (window.YT) resolve(window.YT);
    };
    const script = document.createElement("script");
    script.src = "https://www.youtube.com/iframe_api";
    script.async = true;
    script.onerror = () => {
      apiPromise = null;
      reject(new Error("Couldn't load the YouTube player."));
    };
    document.head.appendChild(script);
  });
  return apiPromise;
}

export function YouTubePlayerSync({ videoId, startSec, title }: { videoId: string; startSec: number | null; title: string }) {
  const { register } = usePlayer();
  const mountId = useId().replace(/:/g, "");
  const playerRef = useRef<YTPlayer | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");

  useEffect(() => {
    let cancelled = false;
    loadYouTubeApi()
      .then((YT) => {
        if (cancelled) return;
        playerRef.current = new YT.Player(`yt-${mountId}`, {
          videoId,
          playerVars: { rel: 0, modestbranding: 1, playsinline: 1, ...(startSec ? { start: startSec } : {}) },
          events: {
            onReady: () => {
              if (cancelled) return;
              setState("ready");
              register({
                seekTo: (s) => {
                  playerRef.current?.seekTo(s, true);
                  playerRef.current?.playVideo();
                },
              });
            },
          },
        });
      })
      .catch(() => !cancelled && setState("error"));
    return () => {
      cancelled = true;
      register(null);
      playerRef.current?.destroy();
      playerRef.current = null;
    };
  }, [videoId, startSec, mountId, register]);

  return (
    <div id="video-player" className="relative aspect-video w-full overflow-hidden rounded-xl border bg-black shadow-sm">
      {state === "loading" && <Skeleton className="absolute inset-0 rounded-none" />}
      {state === "error" ? (
        <a
          href={`https://www.youtube.com/watch?v=${videoId}`}
          target="_blank"
          rel="noopener noreferrer"
          className="absolute inset-0 flex items-center justify-center p-4 text-center text-sm text-white/80 underline"
        >
          The player couldn&apos;t load. Watch “{title}” on YouTube.
        </a>
      ) : (
        <div id={`yt-${mountId}`} className="absolute inset-0 size-full [&>iframe]:size-full" title={title} />
      )}
    </div>
  );
}
