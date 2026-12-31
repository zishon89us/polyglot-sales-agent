// The setup page (design note m4-u18a): whether the assistant answers
// customers, the business's settings and its WhatsApp number. Anybody not
// signed in is sent to the sign-in page by the component, once the API
// has said so; nothing of a tenant is in what the server sends (P2).

import type { Metadata } from "next";
import { Early } from "../../components/early.tsx";
import { Heading } from "../../components/heading.tsx";
import { Setup } from "../../components/setup.tsx";
import { NO_SCRIPT } from "../../lib/messages.ts";

export const metadata: Metadata = { title: "Set up your business" };

export default function Page() {
  return (
    <main>
      <Early paths={["/api/v1/session", "/api/v1/tenant", "/api/v1/tenant/channel"]} />
      <Heading>Set up your business</Heading>
      <noscript>
        <p className="notice notice-refused">{NO_SCRIPT}</p>
      </noscript>
      <Setup />
    </main>
  );
}
