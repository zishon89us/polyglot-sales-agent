// The page an invitation link opens (design note m4-u7, section 5).

import type { Metadata } from "next";
import Link from "next/link";
import { Heading } from "../../components/heading.tsx";
import { LinkForm } from "../../components/link-form.tsx";
import { NO_SCRIPT } from "../../lib/messages.ts";

export const metadata: Metadata = { title: "Accept your invitation" };

export default function Page() {
  return (
    <main>
      <Heading>Accept your invitation</Heading>
      <noscript>
        <p className="notice notice-refused">{NO_SCRIPT}</p>
      </noscript>
      <LinkForm kind="invitation" />
      <p>
        <Link href="/sign-in">Already have a password? Sign in</Link>
      </p>
    </main>
  );
}
