// The users page's markup (design note m4-u18b, section 6, "Markup"):
// what an agent and an owner are given before anything is asked of the
// API, and the list as it is drawn from users the test gives. What the
// page does when used is the browser tests'.

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";
import type { User } from "../lib/api.ts";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
}));
const given = vi.hoisted(() => ({
  who: "owner" as "owner" | "agent" | "asking" | "unknown",
  id: "0190c1a0-0000-7000-8000-000000000001" as string | undefined,
}));
vi.mock("./use-session.ts", () => ({
  useSession: () => ({
    who:
      given.who === "asking" || given.who === "unknown"
        ? { state: given.who }
        : {
            state: "in",
            session: {
              ...(given.id === undefined ? {} : { id: given.id }),
              email: "me@example.com",
              role: given.who,
              csrfToken: "t",
            },
          },
    asks: 1,
    ask: async () => undefined,
    ended: () => false,
  }),
}));

const { InviteForm, People, Users } = await import("./users.tsx");

const id = (n: number) => `0190c1a0-0000-7000-8000-00000000000${n}`;
// An address that would be markup, were it put into the page as markup.
const ODD = '"<b>x</b>"@example.com';
const USERS: readonly User[] = [
  { id: id(1), email: "me@example.com", role: "owner", status: "active", displayName: null },
  {
    id: id(2),
    email: "agent@example.com",
    role: "agent",
    status: "active",
    // A name is text, whatever is in it.
    displayName: "<i>Sara</i> Khan",
  },
  {
    id: id(3),
    email: ODD,
    role: "agent",
    status: "invited",
    displayName: null,
    invitationExpiresAt: null,
  },
  {
    id: id(4),
    email: "soon@example.com",
    role: "owner",
    status: "invited",
    displayName: null,
    invitationExpiresAt: "2026-12-30T10:00:00.000Z",
  },
  {
    id: id(5),
    email: "late@example.com",
    role: "agent",
    status: "invited",
    displayName: null,
    invitationExpiresAt: "2026-12-20T10:00:00.000Z",
  },
];
const NOW = Date.parse("2026-12-26T10:00:00.000Z");
const nothing = () => undefined;
const people = (more: Partial<Parameters<typeof People>[0]> = {}) => {
  // Each property is given by name: nothing is spread into an element.
  const given: Parameters<typeof People>[0] = {
    users: USERS,
    ownId: id(1),
    now: NOW,
    ready: true,
    asked: undefined,
    back: undefined,
    onPress: nothing,
    onConfirm: nothing,
    onCancel: nothing,
    ...more,
  };
  return renderToStaticMarkup(
    <People
      users={given.users}
      ownId={given.ownId}
      now={given.now}
      ready={given.ready}
      asked={given.asked}
      back={given.back}
      onPress={given.onPress}
      onConfirm={given.onConfirm}
      onCancel={given.onCancel}
    />,
  );
};
const text = (markup: string) => markup.replace(/<[^>]*>/g, "");
const items = (markup: string) =>
  markup
    .split("<li ")
    .slice(1)
    .map((rest) => `<li ${rest}`);

describe("before anything is asked of the API (W3)", () => {
  test("while who is signed in is asked, and when it could not be told, nothing of the page is drawn", () => {
    given.who = "asking";
    expect(renderToStaticMarkup(<Users />)).toBe('<p data-state="asking">Loading.</p>');
    given.who = "unknown";
    const unknown = renderToStaticMarkup(<Users />);
    expect(unknown).toContain('data-state="unknown"');
    expect(unknown).not.toContain("<form");
  });

  test("an agent is told the page is an owner's, with a way back and no list, no form and no button", () => {
    given.who = "agent";
    const markup = renderToStaticMarkup(<Users />);
    expect(text(markup)).toBe("Only an owner can see and change the users.Back");
    expect(markup).not.toMatch(/<form|<ul|<button|data-region/);
    expect(markup).toContain('href="/"');
  });

  test("an owner's page starts with the list being asked for: no person, and no form to invite with until the list is here (W6)", () => {
    given.who = "owner";
    const markup = renderToStaticMarkup(<Users />);
    expect(markup).toContain('data-region="people" data-state="asking"');
    expect(markup).not.toMatch(/<form|<ul|data-region="invite"/);
    expect(text(markup)).toBe("People who can sign inLoading.Back");
  });

  test("W5: an owner whose session carries no identifier of their own is shown no list at all", () => {
    given.who = "owner";
    given.id = undefined;
    const markup = renderToStaticMarkup(<Users />);
    given.id = id(1);
    expect(markup).toContain('data-state="unknown"');
    expect(markup).not.toContain("data-region");
  });
});

describe("the list (W6, W7, W13, W14)", () => {
  test("each person is a group named by its address, in the order given, with the role; the owner's own row says so and no other does", () => {
    const rows = items(people());
    expect(rows).toHaveLength(5);
    rows.forEach((row, at) => {
      expect(row).toMatch(new RegExp(`^<li aria-labelledby="person-${at + 1}"`));
      expect(row).toContain(`<p id="person-${at + 1}" class="person">`);
    });
    expect(text(rows[0] as string)).toMatch(/^me@example\.com \(you\)Owner/);
    expect(rows.slice(1).join("")).not.toContain("(you)");
    // m4-u11b, N5: the name the person gave comes first, as text, and the address stays.
    expect(text(rows[1] as string)).toMatch(
      /^&lt;i&gt;Sara&lt;\/i&gt; Khan agent@example\.comAgent/,
    );
    expect(rows[1]).not.toContain("<i>");
    expect(rows.filter((row) => row.includes('data-fact="name"'))).toHaveLength(1);
    // Through the component for text nobody here wrote: escaped, and its direction its own.
    expect(rows[1]).toContain(
      '<span data-fact="name"><span class="untrusted-text" dir="auto">&lt;i&gt;Sara&lt;/i&gt; Khan</span></span> <span class="untrusted-text" dir="auto">agent@example.com</span>',
    );
    // Another row is the owner's own when the identifier says so, whatever the addresses are.
    expect(text(items(people({ ownId: id(2) }))[1] as string)).toMatch(
      /agent@example\.com \(you\)Agent/,
    );
  });

  test("an invited person's line by the clock the list was drawn with; with no clock yet, no line", () => {
    const rows = items(people());
    expect(text(rows[2] as string)).toContain(
      "Invited. No link has been emailed so far. If this stays, send a new link.",
    );
    expect(rows[3]).toContain(
      'Invited. The link lasts until <time dateTime="2026-12-30T10:00:00.000Z">',
    );
    expect(text(rows[4] as string)).toContain("Invited. The link has run out. Send a new one.");
    expect(rows[0]).not.toContain("Invited");
    expect(people({ now: undefined })).not.toContain("Invited");
    // A day later than the link lasts: it has run out.
    const later = items(people({ now: Date.parse("2026-12-31T10:00:00.000Z") }));
    expect(text(later[3] as string)).toContain("Invited. The link has run out. Send a new one.");
  });

  test("the buttons by row, each the one submit of its own form and each saying whom it is about", () => {
    const rows = items(people());
    const buttons = (row: string) =>
      [...row.matchAll(/<button type="submit">(.*?)<\/button>/g)].map((found) =>
        text(found[1] as string),
      );
    expect(buttons(rows[0] as string)).toEqual([
      "Make agent me@example.com",
      "Remove me@example.com",
    ]);
    expect(buttons(rows[1] as string)).toEqual([
      "Make owner agent@example.com",
      "Remove agent@example.com",
    ]);
    expect(buttons(rows[3] as string)).toEqual([
      "Make agent soon@example.com",
      "Send a new link soon@example.com",
      "Take back invitation soon@example.com",
    ]);
    const markup = people();
    expect(markup.match(/<form /g)).toHaveLength(markup.match(/<button /g)?.length ?? -1);
    expect(markup.match(/<form /g)).toHaveLength(13);
    expect(markup.match(/<form [^>]*method="post"/g)).toHaveLength(13);
    expect(markup.match(/<form [^>]*noValidate=""/g)).toHaveLength(13);
    expect(markup).not.toMatch(/action=|formaction=/i);
    // Before the script has run no button can be pressed.
    expect(people({ ready: false }).match(/<button type="submit" disabled=""/g)).toHaveLength(13);
  });

  test("W2, W13: no identifier anywhere in the markup, and an address only as text, written as characters", () => {
    const markup = people({
      asked: {
        id: id(3),
        change: "remove",
        status: "active",
        role: "agent",
        question: { text: "Q?", confirm: "Do" },
        turn: 1,
      },
    });
    expect(markup).not.toContain("0190c1a0");
    expect(markup).toContain("&quot;&lt;b&gt;x&lt;/b&gt;&quot;@example.com");
    expect(markup).not.toContain("<b>");
    // Every attribute's value, of every element: none holds an address.
    for (const value of markup.matchAll(/="([^"]*)"/g)) {
      expect(value[1]).not.toContain("@");
    }
  });

  test("a question takes the place of its row's buttons and of no other row's: the address, the question, the confirming button and Cancel", () => {
    const rows = items(
      people({
        asked: {
          id: id(2),
          change: "remove",
          status: "active",
          role: "agent",
          question: { text: "Remove this person?", confirm: "Remove" },
          turn: 1,
        },
      }),
    );
    expect(rows[1]).toContain('data-question="remove"');
    expect(text(rows[1] as string)).toBe(
      "&lt;i&gt;Sara&lt;/i&gt; Khan agent@example.comAgentagent@example.comRemove this person?Remove agent@example.comCancel",
    );
    expect(rows[1]).not.toContain("Make owner");
    expect(rows[0]).toContain("Make agent");
    expect(rows.filter((row) => row.includes("data-question"))).toHaveLength(1);
  });
});

describe("the invitation's form (W8)", () => {
  const form = (refused: Readonly<Record<string, string>> = {}) =>
    renderToStaticMarkup(
      <InviteForm refused={refused} shown={undefined} onInvite={async () => undefined} />,
    );

  test("an address typed as text and left alone by the browser, a role with Agent chosen, one button, and the sentence about inviting again", () => {
    const markup = form();
    const address = /<input[^>]*>/.exec(markup)?.[0] ?? "";
    for (const asked of [
      'id="field-email"',
      'name="email"',
      'type="text"',
      'autoComplete="off"',
      'spellCheck="false"',
      'autoCapitalize="none"',
      'autoCorrect="off"',
      'inputMode="email"',
    ]) {
      expect(address, asked).toContain(asked);
    }
    expect(address).not.toMatch(/required|value=|type="email"/);
    expect(markup).toContain('<label for="field-email">Email address</label>');
    expect(markup).toContain('<label for="field-role">Role</label>');
    expect(markup).toContain(
      '<option value="agent" selected="">Agent</option><option value="owner">Owner</option>',
    );
    expect(markup.match(/<button /g)).toHaveLength(1);
    expect(markup).toContain('<button type="submit" disabled="">Invite</button>');
    expect(markup).toMatch(/<form [^>]*method="post"/);
    expect(markup).toMatch(/<form [^>]*noValidate=""/);
    expect(text(markup)).toContain(
      "Inviting an address again sends a new link, stops the old one, and gives the role chosen here.",
    );
  });

  test("a refused field is marked and tied to its sentence; one that is not refused is not", () => {
    const markup = form({ email: "That does not look like an email address." });
    expect(markup).toContain('aria-invalid="true" aria-describedby="error-email"');
    expect(markup).toContain(
      '<p id="error-email" class="field-error">That does not look like an email address.</p>',
    );
    expect(markup).not.toContain("error-role");
    const both = form({ email: "A.", role: "Choose owner or agent." });
    expect(both.match(/aria-invalid="true"/g)).toHaveLength(2);
    expect(both).toContain('<p id="error-role" class="field-error">Choose owner or agent.</p>');
  });
});
