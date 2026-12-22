"use client";

import { useEffect, useState } from "react";
import { LibraryList } from "@/components/library-list";
import { NEW_REPORT_EVENT, ReportExperience } from "@/components/report/ReportExperience";
import { UrlInput } from "@/components/url-input";

/** Real sentences of the kind people get stuck on, and what they mean. */
const TRANSLATIONS = [
  {
    hard: "Mitochondria generate ATP through oxidative phosphorylation.",
    plain: "Your cells burn food with oxygen to make their own batteries.",
  },
  {
    hard: "The central bank is pursuing quantitative tightening.",
    plain: "The bank is taking money out of circulation to slow prices.",
  },
  {
    hard: "The transformer attends over all tokens in parallel.",
    plain: "The AI reads the whole sentence at once, not word by word.",
  },
];

const EXAMPLES = [
  { label: "What is a neural network?", url: "https://www.youtube.com/watch?v=aircAruvnKk" },
  { label: "Photosynthesis", url: "https://en.wikipedia.org/wiki/Photosynthesis" },
  { label: "Attention Is All You Need", url: "https://arxiv.org/pdf/1706.03762" },
];

export function HomeClient() {
  const [submission, setSubmission] = useState<{ url: string; n: number } | null>(null);
  const submit = (url: string) => setSubmission({ url, n: Date.now() });

  useEffect(() => {
    const reset = () => {
      setSubmission(null);
      if (window.location.pathname !== "/") window.history.replaceState(window.history.state, "", "/");
      window.scrollTo({ top: 0 });
    };
    window.addEventListener(NEW_REPORT_EVENT, reset);
    return () => window.removeEventListener(NEW_REPORT_EVENT, reset);
  }, []);

  if (submission) return <ReportExperience key={submission.n} mode="stream" url={submission.url} />;

  return (
    <div className="mx-auto w-full max-w-6xl px-4 pb-16 sm:px-6">
      <div className="max-w-4xl pt-12 pb-16 sm:pt-20">
        <h1 className="sr-only">Any video, article or paper, in plain English</h1>
        <Translator />
        <div className="mt-10 max-w-2xl">
          <UrlInput autoFocus onSubmit={submit} />
          <p className="mt-4 flex flex-wrap gap-x-4 gap-y-2 text-sm text-muted-foreground">
            <span>Or try</span>
            {EXAMPLES.map((ex) => (
              <button key={ex.url} type="button" onClick={() => submit(ex.url)} className="text-foreground underline decoration-input underline-offset-4 hover:decoration-foreground">
                {ex.label}
              </button>
            ))}
          </p>
        </div>
      </div>
      <LibraryList />
    </div>
  );
}

function Translator() {
  const [i, setI] = useState(0);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const id = setInterval(() => setI((n) => (n + 1) % TRANSLATIONS.length), 6500);
    return () => clearInterval(id);
  }, []);
  return (
    // Every pair occupies the same cell, so the input below never moves.
    <div className="grid">
      {TRANSLATIONS.map((t, n) => (
        <div key={t.hard} aria-hidden={n !== i} className={`col-start-1 row-start-1 ${n === i ? "" : "invisible"}`}>
          <p className="text-lg text-muted-foreground sm:text-xl">{t.hard}</p>
          <p className="mt-3 font-display text-4xl leading-[1.15] font-bold tracking-tight sm:text-6xl">
            <span className={`marked ${n === i ? "marked-draw" : ""}`}>{t.plain}</span>
          </p>
        </div>
      ))}
    </div>
  );
}
