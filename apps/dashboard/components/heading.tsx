"use client";

// A page's one heading. When a page of the dashboard has just moved the
// person here, focus goes to it, so that a screen reader says where they
// are and a keyboard starts from the top (design note m4-u7, section 6).

import { type ReactNode, useEffect, useRef } from "react";
import { memory } from "../lib/memory.ts";

export function Heading({ children }: { readonly children: ReactNode }) {
  const ref = useRef<HTMLHeadingElement | null>(null);
  useEffect(() => {
    if (memory.takeMoved()) {
      ref.current?.focus();
    }
  }, []);
  return (
    <h1 ref={ref} tabIndex={-1}>
      {children}
    </h1>
  );
}
