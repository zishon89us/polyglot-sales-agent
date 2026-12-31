"use client";
// SPIKE (#451, step 0, ii): not for merging. Puts what the server read into a
// global while rendering, on the server and at hydration, so that the hooks start from it.
import { type First, firstOf } from "../lib/api.ts";

export const first = (): First | undefined => (globalThis as { __psaFirst?: First }).__psaFirst;

export function FirstContent({ raw }: { readonly raw: unknown }) {
  (globalThis as { __psaFirst?: First | undefined }).__psaFirst =
    raw === null ? undefined : firstOf(raw);
  return null;
}
