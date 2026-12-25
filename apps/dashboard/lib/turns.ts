// Whose answer counts when a thing is asked for more than once (design
// note m4-u18a, rule P4a): the last asked decides, not the last to
// answer. Each question takes a turn; an answer is used only if no turn
// was taken since.

export interface Turns {
  /** Takes a turn, for a question that is about to be asked or a value that takes the place of any answer. */
  readonly take: () => number;
  /** Whether a turn is still the newest. */
  readonly newest: (turn: number) => boolean;
}

export function turns(): Turns {
  let latest = 0;
  return {
    take: () => {
      latest += 1;
      return latest;
    },
    newest: (turn) => turn === latest,
  };
}
