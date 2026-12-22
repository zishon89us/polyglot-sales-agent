"use client";

// A page's one heading. When the person has come here from another page
// of the dashboard, by a link or by a page's own move, focus goes to it,
// so that a screen reader says where they are and a keyboard starts from
// the top (design note m4-u7, section 6). Not on the page a load opens.

import { type ReactNode, useEffect, useRef } from "react";
import { memory } from "../lib/memory.ts";

export function Heading({ children }: { readonly children: ReactNode }) {
  const ref = useRef<HTMLHeadingElement | null>(null);
  useEffect(() => {
    if (memory.arrived()) {
      ref.current?.focus();
    }
  }, []);
  return (
    <h1 ref={ref} tabIndex={-1}>
      {children}
    </h1>
  );
}
