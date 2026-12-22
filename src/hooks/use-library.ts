"use client";

import { useSyncExternalStore } from "react";
import { readLibrary, readLibraryOnServer, subscribeLibrary } from "@/lib/library";

export function useLibrary() {
  return useSyncExternalStore(subscribeLibrary, readLibrary, readLibraryOnServer);
}
