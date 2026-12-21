// The page a reset link opens (design note m4-u7, section 5).

import type { Metadata } from "next";
import { Heading } from "../../components/heading.tsx";
import { LinkForm } from "../../components/link-form.tsx";
import { NO_SCRIPT } from "../../lib/messages.ts";

export const metadata: Metadata = { title: "Set a new password" };

export default function Page() {
  return (
    <main>
      <Heading>Set a new password</Heading>
      <noscript>
        <p className="notice notice-refused">{NO_SCRIPT}</p>
      </noscript>
      <LinkForm kind="reset" />
    </main>
  );
}
