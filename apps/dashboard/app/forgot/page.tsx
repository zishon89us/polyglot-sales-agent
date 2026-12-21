// Asking for a reset link (design note m4-u7).

import type { Metadata } from "next";
import Link from "next/link";
import { ForgotForm } from "../../components/forgot-form.tsx";
import { Heading } from "../../components/heading.tsx";
import { NO_SCRIPT } from "../../lib/messages.ts";

export const metadata: Metadata = { title: "Reset your password" };

export default function Page() {
  return (
    <main>
      <Heading>Reset your password</Heading>
      <noscript>
        <p className="notice notice-refused">{NO_SCRIPT}</p>
      </noscript>
      <p>Enter the email address of your account. If there is one, a link is sent to it.</p>
      <ForgotForm />
      <p>
        <Link href="/sign-in">Back to signing in</Link>
      </p>
    </main>
  );
}
