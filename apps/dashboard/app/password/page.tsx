// Changing a password (design note m4-u7).

import type { Metadata } from "next";
import { Heading } from "../../components/heading.tsx";
import { PasswordForm } from "../../components/password-form.tsx";
import { NO_SCRIPT } from "../../lib/messages.ts";

export const metadata: Metadata = { title: "Change your password" };

export default function Page() {
  return (
    <main>
      <Heading>Change your password</Heading>
      <noscript>
        <p className="notice notice-refused">{NO_SCRIPT}</p>
      </noscript>
      <PasswordForm />
    </main>
  );
}
