// The page somebody lands on once signed in (design note m4-u7). Anybody
// not signed in is sent to the sign-in page by the component, once the
// API has said so.

import type { Metadata } from "next";
import { Early } from "../components/early.tsx";
import { Heading } from "../components/heading.tsx";
import { Home } from "../components/home.tsx";
import { NO_SCRIPT } from "../lib/messages.ts";

export const metadata: Metadata = { title: "Polyglot Sales Agent" };

export default function Page() {
  return (
    <main>
      <Early paths={["/api/v1/session"]} />
      <Heading>Polyglot Sales Agent</Heading>
      <noscript>
        <p className="notice notice-refused">{NO_SCRIPT}</p>
      </noscript>
      <Home />
    </main>
  );
}
