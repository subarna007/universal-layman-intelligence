"use client";

import { ArrowRight, Link2, Loader2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function looksLikeUrl(value: string): boolean {
  const v = value.trim();
  if (v.length < 4 || /\s/.test(v)) return false;
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(v) ? v : `https://${v}`);
    return (u.protocol === "http:" || u.protocol === "https:") && u.hostname.includes(".");
  } catch {
    return false;
  }
}

export function UrlInput({ onSubmit, busy = false, autoFocus = false, size = "lg" }: { onSubmit: (url: string) => void; busy?: boolean; autoFocus?: boolean; size?: "lg" | "sm" }) {
  const [value, setValue] = useState("");
  const [touched, setTouched] = useState(false);
  const valid = looksLikeUrl(value);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (valid && !busy) onSubmit(value.trim());
  };

  return (
    <form onSubmit={submit} className="w-full" noValidate>
      <label htmlFor="url-input" className="sr-only">
        Paste a YouTube or web link
      </label>
      <div
        className={cn(
          "flex items-center gap-2 rounded-2xl border bg-card shadow-sm transition-[box-shadow,border-color] focus-within:border-ring focus-within:ring-4 focus-within:ring-ring/15",
          size === "lg" ? "p-2 pl-4" : "p-1.5 pl-3",
          touched && value && !valid && "border-destructive/60",
        )}
      >
        <Link2 className="size-5 shrink-0 text-muted-foreground" aria-hidden />
        <input
          id="url-input"
          type="url"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          autoFocus={autoFocus}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onPaste={(e) => {
            const text = e.clipboardData.getData("text").trim();
            if (looksLikeUrl(text) && !busy) {
              e.preventDefault();
              setValue(text);
              onSubmit(text);
            }
          }}
          placeholder="Paste any YouTube video, article, paper or docs link…"
          aria-invalid={touched && !!value && !valid}
          aria-describedby="url-help"
          className={cn("min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted-foreground", size === "lg" ? "h-11 text-base sm:text-lg" : "h-9 text-sm")}
        />
        <Button type="submit" size={size === "lg" ? "lg" : "sm"} disabled={busy || !value} className="rounded-xl">
          {busy ? <Loader2 className="animate-spin" /> : <ArrowRight />}
          <span className="hidden sm:inline">Explain it</span>
        </Button>
      </div>
      <p id="url-help" className={cn("mt-2 text-sm", touched && value && !valid ? "text-destructive" : "sr-only")}>
        That doesn&apos;t look like a link. Try something like youtube.com/watch?v=… or an article URL.
      </p>
    </form>
  );
}
