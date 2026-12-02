// Whether a JSON text gives a key twice in one object. `JSON.parse` keeps
// the last of two and says nothing, so a file a person edits could hold
// two prices, or two texts, under one name and be read as if it held one.
// Used by the readers of a profile file, of a fixed-texts file and of the
// model's price list.
// Which key is not known: only that the text writes more keys than the
// parsed value holds.

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

const isObject = (value: Json): value is { [key: string]: Json } =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** How many keys the parsed value holds, in all its objects. */
function keysIn(value: Json): number {
  if (Array.isArray(value)) {
    return value.reduce<number>((sum, item) => sum + keysIn(item), 0);
  }
  if (isObject(value)) {
    return Object.values(value).reduce<number>((sum, item) => sum + 1 + keysIn(item), 0);
  }
  return 0;
}

/** How many keys the text writes: strings that a colon follows. */
function keysWritten(text: string): number {
  let count = 0;
  for (const token of text.matchAll(/"(?:[^"\\]|\\.)*"/gu)) {
    const after = text.slice(token.index + token[0].length).match(/^\s*(.)/u);
    if (after?.[1] === ":") {
      count += 1;
    }
  }
  return count;
}

/** `parsed` is what `JSON.parse(text)` gave. */
export function keyGivenTwice(text: string, parsed: unknown): boolean {
  return keysWritten(text) !== keysIn(parsed as Json);
}
