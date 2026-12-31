// SPIKE (#451, step 0, iii): not for merging. Asks the API as soon as the
// document is read, before the app's code has loaded.
import { headers } from "next/headers";

export async function Early({ paths }: { readonly paths: readonly string[] }) {
  const policy = (await headers()).get("content-security-policy") ?? "";
  const nonce = /'nonce-([^']+)'/.exec(policy)?.[1];
  const code = `window.__psaEarly={};for(const p of ${JSON.stringify(paths)}){window.__psaEarly[p]=fetch(p,{headers:{accept:"application/json"},cache:"no-store"});}`;
  // biome-ignore lint/security/noDangerouslySetInnerHtml: spike only
  return <script nonce={nonce} dangerouslySetInnerHTML={{ __html: code }} />;
}
