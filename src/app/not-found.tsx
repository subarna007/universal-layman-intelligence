import Link from "next/link";
import { Button } from "@/components/ui/button";

export default function NotFound() {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center px-4 pt-[20vh] text-center">
      <p className="font-mono text-sm text-muted-foreground">404</p>
      <h1 className="mt-2 font-display text-2xl font-bold">This report doesn&apos;t exist</h1>
      <p className="mt-2 text-muted-foreground">The link may be mistyped, or the report was removed.</p>
      <Button asChild className="mt-6">
        <Link href="/">Analyze a new link</Link>
      </Button>
    </div>
  );
}
