"use client";

import { Pause, Play, RotateCcw, SkipBack, SkipForward } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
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

  const minutes = audio ? Math.max(1, Math.round(audio.durationSec / rate / 60)) : null;
  const progress = sentences.length ? ((status === "ended" ? sentences.length : index) / sentences.length) * 100 : 0;

  if (!audio && !pending) return null;
  const active = status === "playing" || status === "paused";

  return (
    <section aria-label="Listen to this report" className="rounded-xl bg-muted p-4 sm:p-5">
      <div className="flex items-center gap-4">
        <Button
          size="icon"
          className="size-12 rounded-full [&_svg]:size-5!"
          disabled={!audio || !supported}
          aria-label={status === "playing" ? "Pause" : status === "paused" ? "Resume" : "Play the spoken version"}
          onClick={() => (status === "playing" ? pause() : speakFrom(status === "paused" ? index : 0))}
        >
          {status === "playing" ? <Pause className="fill-current" /> : status === "ended" ? <RotateCcw /> : <Play className="fill-current" />}
        </Button>
        <div className="min-w-0 flex-1">
          <p className="font-medium">
            {audio ? `Listen: ${minutes} min` : "Writing the spoken version…"}
          </p>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-border" aria-hidden>
            <div className="h-full bg-foreground transition-[width] duration-300" style={{ width: `${progress}%` }} />
          </div>
        </div>
        {audio && supported ? (
          <div className="flex items-center">
            <Button variant="ghost" size="icon-sm" aria-label="Previous sentence" disabled={!active} onClick={() => speakFrom(Math.max(0, index - 1))}>
              <SkipBack />
            </Button>
            <Button variant="ghost" size="icon-sm" aria-label="Next sentence" disabled={!active} onClick={() => speakFrom(Math.min(sentences.length - 1, index + 1))}>
              <SkipForward />
            </Button>
          </div>
        ) : null}
      </div>

      {audio && active ? (
        <p className="mt-4 text-lg leading-snug" aria-live="off">
          {sentences[index]}
        </p>
      ) : null}

      {audio ? (
        <details className="group mt-3 text-sm">
          <summary className="cursor-pointer text-muted-foreground select-none hover:text-foreground">
            {supported ? "Speed, voice and transcript" : "This browser can't read aloud. Open the transcript"}
          </summary>
          {supported ? (
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <div className="flex rounded-lg border bg-background p-0.5" role="group" aria-label="Speed">
                {RATES.map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => changeRate(r)}
                    aria-pressed={rate === r}
                    className={cn(
                      "rounded-md px-2.5 py-1.5 text-xs tabular-nums",
                      rate === r ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent",
                    )}
                  >
                    {r}×
                  </button>
                ))}
              </div>
              {voices.length > 1 ? (
                <select
                  aria-label="Voice"
                  value={voiceName}
                  onChange={(e) => changeVoice(e.target.value)}
                  className="max-w-[15rem] truncate rounded-lg border bg-background px-2 py-1.5 text-xs"
                >
                  {voices.map((v) => (
                    <option key={v.name} value={v.name}>
                      {v.name.replace(/^Microsoft |^Google /, "")} ({v.lang})
                    </option>
                  ))}
                </select>
              ) : null}
            </div>
          ) : null}
          <p className="mt-3 max-h-64 overflow-y-auto text-[0.95rem] leading-relaxed text-muted-foreground">
            {sentences.map((s, i) => (
              <span
                key={i}
                onClick={supported ? () => speakFrom(i) : undefined}
                className={cn(supported && "cursor-pointer hover:text-foreground", active && i === index && "marked")}
              >
                {s}{" "}
              </span>
            ))}
          </p>
        </details>
      ) : null}
    </section>
  );
}
