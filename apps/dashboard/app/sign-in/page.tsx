// The sign-in page (design note m4-u7).

import type { Metadata } from "next";
import Link from "next/link";
import { Heading } from "../../components/heading.tsx";
import { SignInForm } from "../../components/sign-in-form.tsx";
import { NO_SCRIPT } from "../../lib/messages.ts";

export const metadata: Metadata = { title: "Sign in" };

export default function Page() {
  return (
    <main>
      <Heading>Sign in</Heading>
      <noscript>
        <p className="notice notice-refused">{NO_SCRIPT}</p>
      </noscript>
      <SignInForm />
      <p>
        <Link href="/forgot">Forgot your password?</Link>
      </p>
    </main>
  );
}
