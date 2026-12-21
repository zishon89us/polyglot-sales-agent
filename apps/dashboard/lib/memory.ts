// What the pages remember between one another (design note m4-u7, rule
// R6): who is signed in, the forgery token, and why somebody was sent to
// the sign-in page. It lives in this module's variables in the browser and
// nowhere else: not in storage, not in an address.
//
// These are assigned only from an event handler or an effect, never while
// a page is rendered: on the server one module serves every visitor.

import type { Session } from "./api.ts";

let session: Session | undefined;
let signedOut = false;
let moved = false;

export const memory = {
  session: (): Session | undefined => session,
  keep(next: Session): void {
    session = next;
  },
  /** Empties who is signed in. `because`: the session ended without the person asking. */
  forget(because?: "ended"): void {
    session = undefined;
    signedOut = because === "ended";
  },
  /** Whether the sign-in page should say the person was signed out; asking takes the answer away. */
  takeSignedOut(): boolean {
    const was = signedOut;
    signedOut = false;
    return was;
  },
  /** Said just before a page moves the person to another, so that the next one puts focus on its heading. */
  moving(): void {
    moved = true;
  },
  takeMoved(): boolean {
    const was = moved;
    moved = false;
    return was;
  },
};
