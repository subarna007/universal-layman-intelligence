"use client";

import { BookA, Headphones, Network, Search } from "lucide-react";
import { useEffect, useState } from "react";
import { NEW_REPORT_EVENT, ReportExperience } from "@/components/report/ReportExperience";
import { UrlInput } from "@/components/url-input";

const FEATURES = [
  { icon: Headphones, title: "Listen instead", body: "A two-minute spoken explainer, read aloud in your browser." },
  { icon: BookA, title: "Jargon decoder", body: "Every buzzword explained in one sentence, with an analogy." },
  { icon: Network, title: "Knowledge graph", body: "See how the key ideas connect, and tap any one to dig in." },
  { icon: Search, title: "Deep-dive search", body: "Click any concept to keep digging, with sources." },
];

const EXAMPLES = [
  "https://en.wikipedia.org/wiki/Transformer_(deep_learning_architecture)",
  "https://arxiv.org/pdf/1706.03762",
];

export function HomeClient() {
  const [submission, setSubmission] = useState<{ url: string; n: number } | null>(null);

  useEffect(() => {
    const reset = () => {
      setSubmission(null);
      if (window.location.pathname !== "/") window.history.replaceState(window.history.state, "", "/");
      window.scrollTo({ top: 0 });
    };
    window.addEventListener(NEW_REPORT_EVENT, reset);
    return () => window.removeEventListener(NEW_REPORT_EVENT, reset);
  }, []);

  if (submission) {
    return <ReportExperience key={submission.n} mode="stream" url={submission.url} />;
  }

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col items-center px-4 pt-[12vh] pb-24 sm:px-6">
      <p className="mb-4 rounded-full border px-3 py-1 text-xs text-muted-foreground">YouTube · articles · papers · docs · threads</p>
      <h1 className="text-center font-serif text-4xl leading-[1.1] tracking-tight text-balance-safe sm:text-6xl">
        Understand anything, <span className="text-highlight">in plain English.</span>
      </h1>
      <p className="mt-5 max-w-xl text-center text-lg leading-relaxed text-muted-foreground">
        Paste a link. Get the 30-second version, a two-minute listen, what it really says, and how the ideas connect.
      </p>
      <div className="mt-10 w-full">
        <UrlInput autoFocus onSubmit={(url) => setSubmission({ url, n: Date.now() })} />
      </div>
      <div className="mt-4 flex flex-wrap justify-center gap-2 text-xs text-muted-foreground">
        <span>Try:</span>
        {EXAMPLES.map((ex) => (
          <button key={ex} type="button" onClick={() => setSubmission({ url: ex, n: Date.now() })} className="max-w-[18rem] truncate underline-offset-4 hover:text-foreground hover:underline">
            {ex.replace(/^https:\/\/(www\.)?/, "")}
          </button>
        ))}
      </div>
      <ul className="mt-20 grid w-full gap-6 sm:grid-cols-2">
        {FEATURES.map((f) => (
          <li key={f.title} className="flex gap-3">
            <f.icon className="mt-0.5 size-5 shrink-0 text-highlight" aria-hidden />
            <div>
              <p className="font-medium">{f.title}</p>
              <p className="text-sm leading-relaxed text-muted-foreground">{f.body}</p>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
