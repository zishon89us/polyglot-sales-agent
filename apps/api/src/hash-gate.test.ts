// How many hashes run at once, and who waits (the design note for
// signing in, P4; ADR 0008).

import { describe, expect, test } from "vitest";
import { HASH_GATE, HashGate, HashGateBusy } from "./hash-gate.ts";

/** A piece of work the test ends by hand. */
function held() {
  let end: () => void = () => undefined;
  const done = new Promise<void>((resolve) => {
    end = resolve;
  });
  return { work: () => done, end };
}
const tick = () => new Promise((resolve) => setImmediate(resolve));

describe("the gate in front of password hashing", () => {
  test("the figures are the ADR's, with the second line of the design note", () => {
    expect(HASH_GATE).toEqual({
      concurrent: 2,
      waiting: { "sign-in": 8, other: 4 },
      maxWaitMs: 5_000,
    });
  });

  test("two run at once; a third waits for a place and then runs", async () => {
    const gate = new HashGate();
    const [one, two, three] = [held(), held(), held()];
    const order: string[] = [];
    const a = gate.run("sign-in", () => {
      order.push("a");
      return one.work();
    });
    const b = gate.run("other", () => {
      order.push("b");
      return two.work();
    });
    const c = gate.run("sign-in", () => {
      order.push("c");
      return three.work();
    });
    await tick();
    expect(order).toEqual(["a", "b"]);
    one.end();
    await a;
    await tick();
    expect(order).toEqual(["a", "b", "c"]);
    two.end();
    three.end();
    await Promise.all([b, c]);
  });

  test("its result and its failure are the work's own, and a failure frees the place", async () => {
    const gate = new HashGate({ ...HASH_GATE, concurrent: 1 });
    expect(await gate.run("other", async () => 7)).toBe(7);
    await expect(
      gate.run("other", async () => {
        throw new Error("the work's");
      }),
    ).rejects.toThrow("the work's");
    expect(await gate.run("sign-in", async () => "after")).toBe("after");
  });

  test("eight sign-ins wait and the ninth is turned away at once; four of the others wait and the fifth is turned away; neither line fills the other", async () => {
    const gate = new HashGate();
    const running = [held(), held()];
    const all = running.map((one) => gate.run("sign-in", one.work));
    let ran = 0;
    const count = async (): Promise<void> => {
      ran += 1;
    };
    const waiting = [
      ...Array.from({ length: 8 }, () => gate.run("sign-in", count)),
      ...Array.from({ length: 4 }, () => gate.run("other", count)),
    ];
    await expect(gate.run("sign-in", count)).rejects.toBeInstanceOf(HashGateBusy);
    await expect(gate.run("other", count)).rejects.toMatchObject({
      code: "busy",
    });
    expect(ran).toBe(0);
    for (const one of running) {
      one.end();
    }
    await Promise.all([...all, ...waiting]);
    expect(ran).toBe(12);
  });

  test("a freed place goes to the two lines in turn, so neither keeps the other waiting", async () => {
    const gate = new HashGate({ ...HASH_GATE, concurrent: 1 });
    const first = held();
    const order: string[] = [];
    const running = gate.run("sign-in", first.work);
    const waiting = [
      ...["s1", "s2", "s3", "s4"].map((name) =>
        gate.run("sign-in", async () => void order.push(name)),
      ),
      ...["o1", "o2"].map((name) => gate.run("other", async () => void order.push(name))),
    ];
    first.end();
    await Promise.all([running, ...waiting]);
    // The others' line first, then turn about; when it is empty, the sign-ins.
    expect(order).toEqual(["o1", "s1", "o2", "s2", "s3", "s4"]);
  });

  test("with only one line waiting, it is served without a gap", async () => {
    const gate = new HashGate({ ...HASH_GATE, concurrent: 1 });
    const first = held();
    const order: string[] = [];
    const running = gate.run("other", first.work);
    const waiting = ["s1", "s2"].map((name) =>
      gate.run("sign-in", async () => void order.push(name)),
    );
    first.end();
    await Promise.all([running, ...waiting]);
    expect(order).toEqual(["s1", "s2"]);
  });

  test("one that waits too long is turned away without running, and its place in the line is free again", async () => {
    const gate = new HashGate({
      concurrent: 1,
      waiting: { "sign-in": 1, other: 1 },
      maxWaitMs: 20,
    });
    const first = held();
    const running = gate.run("sign-in", first.work);
    let ran = false;
    const late = gate.run("sign-in", async () => {
      ran = true;
    });
    await expect(late).rejects.toBeInstanceOf(HashGateBusy);
    expect(ran).toBe(false);
    // The line has room again, and the place still passes on when the first ends.
    const next = gate.run("sign-in", async () => "ran");
    first.end();
    await running;
    expect(await next).toBe("ran");
    // And after all that the gate counts nothing as running.
    const again = held();
    const one = gate.run("other", again.work);
    let waited = false;
    const two = gate.run("other", async () => {
      waited = true;
    });
    await tick();
    expect(waited).toBe(false);
    again.end();
    await Promise.all([one, two]);
    expect(waited).toBe(true);
  });
});
