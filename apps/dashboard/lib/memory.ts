// What the pages remember between one another (design note m4-u7, rule
// R6): who is signed in, the forgery token, and why somebody was sent to
// the sign-in page. It lives in this module's variables in the browser and
// nowhere else: not in storage, not in an address.
//
// These are assigned only from an event handler or an effect, never while
// a page is rendered: on the server one module serves every visitor.

import type { Session } from "./api.ts";
import { dropEarly } from "./early.ts";

let session: Session | undefined;
let signedOut = false;
let headings = 0;

export const memory = {
  session: (): Session | undefined => session,
  keep(next: Session): void {
    session = next;
  },
  /** Empties who is signed in. `because`: the session ended without the person asking. */
  forget(because?: "ended"): void {
    session = undefined;
    signedOut = because === "ended";
    // m4-u18d, Q7: an answer asked for under that session is nobody's now.
    dropEarly();
  },
  /** Whether the sign-in page should say the person was signed out; asking takes the answer away. */
  takeSignedOut(): boolean {
    const was = signedOut;
    signedOut = false;
    return was;
  },
  /**
   * Said by a page's heading when it is first shown: whether the person
   * came to this page from another page of the dashboard without the
   * browser loading anything, by a link or by the page's own move. True
   * for every heading after the first one of a load.
   */
  arrived(): boolean {
    headings += 1;
    return headings > 1;
  },
};
