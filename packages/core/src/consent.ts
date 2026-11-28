// The stop and start keywords (order of checks, step 5; machine 6; design
// note docs/design/notes/m3-u10b-opt-out.md, section 2). A customer's
// message that is, whole, one of these is acted on by code: the model is
// not asked.
//
// WRITTEN BY THE AGENT. No speaker of Arabic, Urdu, Hindi, Bengali or
// Tagalog has read these lists (decisions, row 54). A word for stopping
// that is not here is not a keyword.
//
// Kept off, and held off by a test: the words for cancelling (a customer
// says those about other things), for no, for enough and for wait.

import { emergencyFolded } from "./emergency.ts";

export type ConsentKeyword = "stop" | "start";

/** The lists, by the language they were written for. `latin` is Hindi and Urdu as typed in Latin letters. */
export const CONSENT_KEYWORDS: Readonly<
  Record<string, Readonly<Record<ConsentKeyword, readonly string[]>>>
> = {
  en: {
    stop: [
      "stop",
      "stop messages",
      "stop messaging me",
      "stop please",
      "please stop",
      "unsubscribe",
      "opt out",
      "optout",
    ],
    start: ["start", "start messages", "subscribe", "opt in", "unstop"],
  },
  ar: {
    stop: ["توقف", "إيقاف", "أوقف الرسائل"],
    start: ["ابدأ", "بدء", "أرسل الرسائل"],
  },
  ur: {
    stop: ["بند کریں", "بند کرو", "پیغامات بند کریں", "سٹاپ"],
    start: ["شروع کریں", "شروع کرو", "سٹارٹ"],
  },
  hi: {
    stop: ["बंद करो", "बंद करें", "बन्द करो", "बन्द करें", "संदेश बंद करो", "स्टॉप"],
    start: ["शुरू करो", "शुरू करें", "स्टार्ट"],
  },
  bn: {
    stop: ["বন্ধ করুন", "বন্ধ করো", "বার্তা বন্ধ করুন", "স্টপ"],
    start: ["শুরু করুন", "শুরু করো", "স্টার্ট"],
  },
  tl: {
    stop: ["itigil", "ihinto", "huminto", "itigil ang mga mensahe"],
    start: ["simulan", "ituloy", "magsimula"],
  },
  latin: {
    stop: ["band karo", "band karein", "band kar do", "messages band karo"],
    start: ["shuru karo", "shuru karein", "shuru kar do"],
  },
};

const FOLDED: ReadonlyMap<string, ConsentKeyword> = new Map(
  Object.values(CONSENT_KEYWORDS).flatMap((lists) =>
    (["stop", "start"] as const).flatMap((kind) =>
      lists[kind].map((entry) => [emergencyFolded(entry), kind] as const),
    ),
  ),
);

/** No keyword is longer than this, folded: a longer message is not folded at all. */
const LONGEST = Math.max(...[...FOLDED.keys()].map((entry) => entry.length));

/**
 * Whether a message is, whole, a stop or a start keyword: folded as the
 * emergency phrases are (case, apostrophes, letter forms, and everything
 * that is not a letter, a mark or a digit made one space), it equals an
 * entry of a list. "Stop." is; "can you stop" is not.
 */
export function consentKeyword(text: string): ConsentKeyword | undefined {
  // Punctuation and marks may be many; a message far longer than any keyword is none.
  const trimmed = text.trim();
  if (trimmed.length > LONGEST * 8) {
    return undefined;
  }
  return FOLDED.get(emergencyFolded(trimmed));
}
