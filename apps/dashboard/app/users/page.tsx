// The users page (design note m4-u18b): who can sign in to a tenant's
// dashboard, for an owner to see and change. Anybody not signed in is
// sent to the sign-in page by the component, once the API has said so;
// nothing of a tenant's users is in what the server sends (W3).

import type { Metadata } from "next";
import { FirstContent } from "../../components/first.tsx";
import { firstRead } from "../../components/first-read.ts";
import { Heading } from "../../components/heading.tsx";
import { Users } from "../../components/users.tsx";
import { NO_SCRIPT } from "../../lib/messages.ts";
import { USERS_WORDS } from "../../lib/users-messages.ts";

export const metadata: Metadata = { title: "Users" };

export default async function Page() {
  const raw = await firstRead({ session: "/api/v1/session", users: "/api/v1/users" });
  return (
    <main>
      <FirstContent raw={raw} />
      <Heading>{USERS_WORDS.page}</Heading>
      <noscript>
        <p className="notice notice-refused">{NO_SCRIPT}</p>
      </noscript>
      <Users />
    </main>
  );
}
