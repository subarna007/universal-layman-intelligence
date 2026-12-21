"use client";

import { Headphones, Pause, Play, RotateCcw, SkipBack, SkipForward } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { Audio } from "@/lib/schemas/report";
import { cn } from "@/lib/utils";

const RATES = [0.9, 1, 1.15, 1.3, 1.5] as const;

/** Split a script into speakable sentences (Chrome cuts long utterances off). */
export function splitSentences(script: string): string[] {
  const parts = script.match(/[^.!?]+(?:[.!?]+["')\]]*|$)/g) ?? [script];
  return parts.map((p) => p.trim()).filter((p) => p.length > 0);
}

/** Prefer natural-sounding English voices when the system offers them. */
function rankVoice(v: SpeechSynthesisVoice): number {
  let score = 0;
  if (/^en(-|_|$)/i.test(v.lang)) score += 10;
  if (/en[-_](US|GB|IN|AU)/i.test(v.lang)) score += 2;
  if (/natural|neural|online|google|premium|enhanced/i.test(v.name)) score += 5;
  if (v.localService === false) score += 1;
  return score;
}

type Status = "idle" | "playing" | "paused" | "ended";

export function ListenPanel({ audio, pending }: { audio: Audio | undefined; pending: boolean }) {
  const sentences = useMemo(() => (audio ? splitSentences(audio.script) : []), [audio]);
  const [supported, setSupported] = useState(true);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [voiceName, setVoiceName] = useState<string>("");
  const [rate, setRate] = useState<number>(1);
  const [status, setStatus] = useState<Status>("idle");
  const [index, setIndex] = useState(0);
  // A token per playback run, so callbacks from a cancelled utterance are ignored.
  const runRef = useRef(0);
  const sentenceRefs = useRef<(HTMLSpanElement | null)[]>([]);

  useEffect(() => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setSupported(false);
      return;
    }
    const synth = window.speechSynthesis;
    const load = () => {
      const list = synth.getVoices().filter((v) => /^en/i.test(v.lang));
      const sorted = [...list].sort((a, b) => rankVoice(b) - rankVoice(a));
      setVoices(sorted);
      setVoiceName((current) => current || sorted[0]?.name || "");
    };
    load();
    synth.addEventListener("voiceschanged", load);
    const runs = runRef;
    return () => {
      synth.removeEventListener("voiceschanged", load);
      runs.current++;
      synth.cancel();
    };
  }, []);

  const speakFrom = useCallback(
    (start: number, override: { rate?: number; voiceName?: string } = {}) => {
      if (!supported || sentences.length === 0) return;
      const synth = window.speechSynthesis;
      const run = ++runRef.current;
      synth.cancel();
      const useRate = override.rate ?? rate;
      const voice = voices.find((v) => v.name === (override.voiceName ?? voiceName)) ?? null;

      const speak = (i: number) => {
        if (run !== runRef.current) return;
        if (i >= sentences.length) {
          setStatus("ended");
          setIndex(0);
          return;
        }
        setIndex(i);
        const u = new SpeechSynthesisUtterance(sentences[i]);
        if (voice) u.voice = voice;
        u.lang = voice?.lang ?? "en-US";
        u.rate = useRate;
        u.onend = () => speak(i + 1);
        u.onerror = (ev) => {
          // "interrupted"/"canceled" happen on pause or skip; anything else stops playback.
          if (run === runRef.current && ev.error !== "interrupted" && ev.error !== "canceled") setStatus("idle");
        };
        synth.speak(u);
      };
      setStatus("playing");
      speak(start);
    },
    [rate, sentences, supported, voiceName, voices],
  );

  const pause = useCallback(() => {
    runRef.current++;
    window.speechSynthesis.cancel();
    setStatus("paused");
  }, []);

  // Changing speed or voice mid-play restarts the current sentence with the new setting.
  const changeRate = (r: number) => {
    setRate(r);
    if (status === "playing") speakFrom(index, { rate: r });
  };
  const changeVoice = (name: string) => {
    setVoiceName(name);
    if (status === "playing") speakFrom(index, { voiceName: name });
  };

  useEffect(() => {
    if (status === "playing") sentenceRefs.current[index]?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [index, status]);

  const minutes = audio ? Math.max(1, Math.round(audio.durationSec / rate / 60)) : null;
  const progress = sentences.length ? ((status === "ended" ? sentences.length : index) / sentences.length) * 100 : 0;

  return (
    <section aria-label="Listen to this report" className="rounded-2xl border bg-card p-5 shadow-xs sm:p-6">
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <span className="flex size-9 items-center justify-center rounded-full bg-accent text-accent-foreground">
          <Headphones className="size-4" aria-hidden />
        </span>
        <div className="mr-auto">
          <p className="font-medium leading-tight">Listen instead</p>
          <p className="text-sm text-muted-foreground">
            {audio ? `A ${minutes}-minute spoken explainer` : pending ? "Writing the spoken explainer…" : "Not available for this report"}
          </p>
        </div>
        {audio && supported ? (
          <div className="flex items-center gap-1.5">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Previous sentence"
              onClick={() => speakFrom(Math.max(0, index - 1))}
              disabled={status === "idle" || status === "ended"}
            >
              <SkipBack />
            </Button>
            {status === "playing" ? (
              <Button size="icon" aria-label="Pause" onClick={pause} className="rounded-full">
                <Pause />
              </Button>
            ) : (
              <Button
                size="icon"
                aria-label={status === "paused" ? "Resume" : "Play"}
                onClick={() => speakFrom(status === "paused" ? index : 0)}
                className="rounded-full"
              >
                {status === "ended" ? <RotateCcw /> : <Play className="fill-current" />}
              </Button>
            )}
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Next sentence"
              onClick={() => speakFrom(Math.min(sentences.length - 1, index + 1))}
              disabled={status === "idle" || status === "ended"}
            >
              <SkipForward />
            </Button>
          </div>
        ) : null}
      </div>

      {!audio ? (
        pending ? (
          <div className="space-y-2" aria-busy="true">
            <Skeleton className="h-2 w-full rounded-full" />
            <Skeleton className="h-4 w-5/6" />
          </div>
        ) : null
      ) : (
        <>
          <div className="mb-4 h-1.5 w-full overflow-hidden rounded-full bg-muted" aria-hidden>
            <div className="h-full rounded-full bg-highlight transition-[width] duration-300" style={{ width: `${progress}%` }} />
          </div>

          {supported ? (
            <div className="mb-4 flex flex-wrap items-center gap-2 text-sm">
              <div className="flex rounded-lg border p-0.5" role="group" aria-label="Speed">
                {RATES.map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => changeRate(r)}
                    aria-pressed={rate === r}
                    className={cn(
                      "rounded-md px-2 py-1 text-xs tabular-nums transition-colors",
                      rate === r ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent",
                    )}
                  >
                    {r}×
                  </button>
                ))}
              </div>
              {voices.length > 1 ? (
                <label className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
                  Voice
                  <select
                    value={voiceName}
                    onChange={(e) => changeVoice(e.target.value)}
                    className="max-w-[14rem] truncate rounded-md border bg-background px-2 py-1 text-xs text-foreground"
                  >
                    {voices.map((v) => (
                      <option key={v.name} value={v.name}>
                        {v.name.replace(/^Microsoft |^Google /, "")} ({v.lang})
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
            </div>
          ) : (
            <p className="mb-3 text-sm text-muted-foreground">
              This browser can&apos;t read aloud. Here&apos;s the script to read instead.
            </p>
          )}

          <p className="max-h-56 overflow-y-auto pr-1 text-[0.95rem] leading-relaxed text-muted-foreground">
            {sentences.map((s, i) => (
              <span
                key={i}
                ref={(el) => {
                  sentenceRefs.current[i] = el;
                }}
                onClick={supported ? () => speakFrom(i) : undefined}
                className={cn(
                  "rounded transition-colors",
                  supported && "cursor-pointer hover:text-foreground",
                  (status === "playing" || status === "paused") && i === index && "bg-accent text-accent-foreground",
                )}
              >
                {s}{" "}
              </span>
            ))}
          </p>
        </>
      )}
    </section>
  );
}
