"use client";

import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";

/* ---------------------------- Player sync ---------------------------- */

export interface PlayerApi {
  seekTo: (seconds: number) => void;
}

interface PlayerContextValue {
  register: (api: PlayerApi | null) => void;
  seek: (seconds: number) => void;
  hasPlayer: boolean;
}

const PlayerContext = createContext<PlayerContextValue | null>(null);

/* ---------------------------- Deep search ---------------------------- */

interface SearchContextValue {
  /** Monotonic id so re-searching the same text still triggers the panel. */
  request: { id: number; query: string } | null;
  search: (query: string) => void;
  subject: string | null;
}

const SearchContext = createContext<SearchContextValue | null>(null);

export function ReportProviders({ children, subject }: { children: ReactNode; subject: string | null }) {
  const apiRef = useRef<PlayerApi | null>(null);
  const [hasPlayer, setHasPlayer] = useState(false);
  const register = useCallback((api: PlayerApi | null) => {
    apiRef.current = api;
    setHasPlayer(api !== null);
  }, []);
  const seek = useCallback((seconds: number) => {
    apiRef.current?.seekTo(seconds);
    document.getElementById("video-player")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, []);
  const player = useMemo(() => ({ register, seek, hasPlayer }), [register, seek, hasPlayer]);

  const [request, setRequest] = useState<{ id: number; query: string } | null>(null);
  const search = useCallback((query: string) => {
    setRequest((prev) => ({ id: (prev?.id ?? 0) + 1, query }));
    document.getElementById("deep-search")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, []);
  const searchValue = useMemo(() => ({ request, search, subject }), [request, search, subject]);

  return (
    <PlayerContext.Provider value={player}>
      <SearchContext.Provider value={searchValue}>{children}</SearchContext.Provider>
    </PlayerContext.Provider>
  );
}

export function usePlayer(): PlayerContextValue {
  const ctx = useContext(PlayerContext);
  if (!ctx) throw new Error("usePlayer must be used inside <ReportProviders>");
  return ctx;
}

export function useDeepSearch(): SearchContextValue {
  const ctx = useContext(SearchContext);
  if (!ctx) throw new Error("useDeepSearch must be used inside <ReportProviders>");
  return ctx;
}
