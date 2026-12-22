"use client";

import { AlertTriangle, RefreshCw } from "lucide-react";
import { useEffect } from "react";
import { Button } from "@/components/ui/button";

export default function ErrorBoundary({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <div className="mx-auto flex max-w-md flex-col items-center px-4 pt-[20vh] text-center">
      <AlertTriangle className="mb-4 size-8 text-destructive" aria-hidden />
      <h1 className="font-display text-2xl font-bold">Something went wrong</h1>
      <p className="mt-2 text-muted-foreground">An unexpected error stopped this page from loading.{error.digest ? ` (ref ${error.digest})` : ""}</p>
      <Button className="mt-6" onClick={reset}>
        <RefreshCw /> Try again
      </Button>
    </div>
  );
}
