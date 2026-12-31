// The script that asks the API as soon as a signed-in page's document is
// read (design note m4-u18d, Q1 and Q2). Rendered on the server only. Its
// text is a constant of `lib/early.ts`; it carries the nonce the
// dashboard's server put in the policy on this request (m4-u6, H1). With
// no nonce there is no script, and the page asks when its code has run.

import { headers } from "next/headers";
import { type EarlyPage, earlyScript, nonceOf } from "../lib/early.ts";

export async function Early({ page }: { readonly page: EarlyPage }) {
  const nonce = nonceOf((await headers()).get("content-security-policy"));
  if (nonce === undefined) {
    return null;
  }
  // The browser hides a nonce once it has read it: that difference is not one to report.
  return (
    <script nonce={nonce} suppressHydrationWarning>
      {earlyScript(page)}
    </script>
  );
}
