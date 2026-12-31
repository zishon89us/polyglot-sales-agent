// SPIKE (#451, step 0, ii): not for merging. The server asks the API with the visitor's cookie.
import { headers } from "next/headers";

export async function firstRead(paths: Readonly<Record<string, string>>): Promise<unknown> {
  const cookie = (await headers()).get("cookie");
  const api = process.env["PSA_API_URL"];
  if (cookie === null || api === undefined) {
    return null;
  }
  const out: Record<string, unknown> = { now: Date.now() };
  await Promise.all(
    Object.entries(paths).map(async ([name, path]) => {
      try {
        const answer = await fetch(new URL(path, api), {
          headers: { cookie, accept: "application/json" },
          cache: "no-store",
        });
        out[name] = answer.status === 200 ? await answer.json() : undefined;
      } catch {
        out[name] = undefined;
      }
    }),
  );
  return out["session"] === undefined ? null : out;
}
