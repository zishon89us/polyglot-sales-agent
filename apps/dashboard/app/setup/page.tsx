// The setup page (design note m4-u18a): whether the assistant answers
// customers, the business's settings and its WhatsApp number. Anybody not
// signed in is sent to the sign-in page by the component, once the API
// has said so; nothing of a tenant is in what the server sends (P2).

import type { Metadata } from "next";
import { FirstContent } from "../../components/first.tsx";
import { firstRead } from "../../components/first-read.ts";
import { Heading } from "../../components/heading.tsx";
import { Setup } from "../../components/setup.tsx";
import { NO_SCRIPT } from "../../lib/messages.ts";

export const metadata: Metadata = { title: "Set up your business" };

export default async function Page() {
  const raw = await firstRead({
    session: "/api/v1/session",
    tenant: "/api/v1/tenant",
    channel: "/api/v1/tenant/channel",
  });
  return (
    <main>
      <FirstContent raw={raw} />
      <Heading>Set up your business</Heading>
      <noscript>
        <p className="notice notice-refused">{NO_SCRIPT}</p>
      </noscript>
      <Setup />
    </main>
  );
}
