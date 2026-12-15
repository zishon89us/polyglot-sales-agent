// How many password hashes run at once (ADR 0008; the design note for
// signing in, P4). A hash takes 64 MiB, so a flood of sign-ins must not
// be able to start as many as it likes: two run at once, for every use
// together, and the rest wait in two lines or are turned away.
//
// Two lines, served in turn: sign-ins in one, a link's confirmation and a
// changed password in the other. A flood of sign-ins then cannot keep a
// reset, which is a locked person's way out, from being confirmed; and
// one user changing their password over and over cannot keep everybody
// from signing in.
//
// It lives in the memory of one process: with several API processes each
// runs its own two.

export type HashLine = "sign-in" | "other";

export interface HashGateOptions {
  /** Hashes at once. */
  readonly concurrent: number;
  /** The most that may wait in each line. */
  readonly waiting: Readonly<Record<HashLine, number>>;
  /** The longest any waits before it is turned away. */
  readonly maxWaitMs: number;
}

export const HASH_GATE: HashGateOptions = {
  concurrent: 2,
  waiting: { "sign-in": 8, other: 4 },
  maxWaitMs: 5_000,
};

/** Turned away: the line was full, or the wait too long. Answered 503 `busy`. */
export class HashGateBusy extends Error {
  readonly code = "busy";
  constructor() {
    super("too many passwords are being checked");
  }
}

interface Waiting {
  start: () => void;
  timer: ReturnType<typeof setTimeout>;
}

export class HashGate {
  readonly #options: HashGateOptions;
  readonly #lines: Record<HashLine, Waiting[]> = { "sign-in": [], other: [] };
  #running = 0;
  /** The line a freed place goes to first. */
  #next: HashLine = "other";

  constructor(options: HashGateOptions = HASH_GATE) {
    this.#options = options;
  }

  /** Runs `work` when a place is free. Rejects with `HashGateBusy` without running it if its line is full or it waits too long. */
  async run<T>(line: HashLine, work: () => Promise<T>): Promise<T> {
    if (this.#running >= this.#options.concurrent) {
      await this.#wait(line);
    } else {
      this.#running += 1;
    }
    try {
      return await work();
    } finally {
      this.#free();
    }
  }

  #wait(line: HashLine): Promise<void> {
    const waiting = this.#lines[line];
    if (waiting.length >= this.#options.waiting[line]) {
      return Promise.reject(new HashGateBusy());
    }
    return new Promise((resolve, reject) => {
      const entry: Waiting = {
        start: () => {
          clearTimeout(entry.timer);
          resolve();
        },
        timer: setTimeout(() => {
          const at = waiting.indexOf(entry);
          if (at >= 0) {
            waiting.splice(at, 1);
          }
          reject(new HashGateBusy());
        }, this.#options.maxWaitMs),
      };
      waiting.push(entry);
    });
  }

  /** A place is free: it goes to the line whose turn it is, or to the other if that one is empty. */
  #free(): void {
    const first = this.#next;
    const second: HashLine = first === "other" ? "sign-in" : "other";
    const line = this.#lines[first].length > 0 ? first : second;
    const entry = this.#lines[line].shift();
    if (entry === undefined) {
      this.#running -= 1;
      return;
    }
    // The place passes to the one that waited; the count does not change.
    this.#next = line === "other" ? "sign-in" : "other";
    entry.start();
  }
}
