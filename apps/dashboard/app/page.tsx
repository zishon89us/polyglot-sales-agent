// The page somebody lands on once signed in (design note m4-u7). Anybody
// not signed in is sent to the sign-in page by the component, once the
// API has said so.

import type { Metadata } from "next";
import { FirstContent } from "../components/first.tsx";
import { firstRead } from "../components/first-read.ts";
import { Heading } from "../components/heading.tsx";
import { Home } from "../components/home.tsx";
import { NO_SCRIPT } from "../lib/messages.ts";

export const metadata: Metadata = { title: "Polyglot Sales Agent" };

export default async function Page() {
  const raw = await firstRead({ session: "/api/v1/session" });
  return (
    <main>
      <FirstContent raw={raw} />
      <Heading>Polyglot Sales Agent</Heading>
      <noscript>
        <p className="notice notice-refused">{NO_SCRIPT}</p>
      </noscript>
      <Home />
    </main>
  );
}
