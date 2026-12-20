"use client";

// Says, once the app's own script has run in the browser, that it has.
// The browser test reads it: under the content security policy a page can
// arrive whole and its script still be refused.

import { useEffect, useState } from "react";

export function Ready() {
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  return <p data-ready={ready ? "yes" : "no"}>{ready ? "Ready." : "Loading."}</p>;
}
