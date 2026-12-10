// The sender that speaks SMTP, against a small server this test starts on
// the loopback address (ADR 0015). Nothing leaves the machine. The server
// speaks no TLS: that TLS is required of every other server is tested by
// what the library is given, and by this server being refused when the
// sender is not told it may be spoken to in plain.

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSecureContext, type SecureContext, TLSSocket } from "node:tls";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import type { Email } from "./index.ts";
import { type SmtpSettings, smtpSender, transportOptions } from "./smtp.ts";

const CRLF = String.fromCodePoint(13, 10);
const GOOD: Email = {
  to: "owner@example.com",
  subject: "You are invited",
  text:
    "Open this link to choose a password:" +
    String.fromCodePoint(10) +
    "https://dashboard.example.com/invitation/abc",
};

interface Script {
  /** The reply to RCPT TO. Left out: 250. */
  readonly rcpt?: string;
  /** The reply to the end of the message. Left out: 250. */
  readonly data?: string;
  /** The reply to MAIL FROM. Left out: 250. */
  readonly mail?: string;
  /** Advertise and accept AUTH PLAIN. */
  readonly auth?: boolean;
  /** The reply to AUTH. Left out: 235. */
  readonly authReply?: string;
  /** The first line the server says. Left out: 220. `false`: it says nothing at all. */
  readonly greeting?: string | false;
  /** Offer STARTTLS and upgrade with this certificate. */
  readonly tls?: SecureContext;
}
interface Seen {
  readonly commands: string[];
  readonly messages: string[];
}

let server: Server | undefined;
const sockets = new Set<Socket>();

/** A server that says what `script` tells it to, and keeps what it was sent. */
async function smtpServer(script: Script = {}): Promise<{ port: number; seen: Seen }> {
  const seen: Seen = { commands: [], messages: [] };
  server = createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => undefined);
    let buffer = "";
    let inData = false;
    // After STARTTLS the conversation goes on over the upgraded socket.
    let wire: Socket = socket;
    const say = (line: string) => wire.write(line + CRLF);
    if (script.greeting !== false) {
      say(script.greeting ?? "220 test.invalid ESMTP");
    }
    const onData = (chunk: Buffer) => {
      buffer += chunk.toString("utf8");
      for (;;) {
        if (inData) {
          const end = buffer.indexOf(CRLF + "." + CRLF);
          if (end === -1) {
            return;
          }
          seen.messages.push(buffer.slice(0, end));
          buffer = buffer.slice(end + 5);
          inData = false;
          say(script.data ?? "250 2.0.0 taken");
          continue;
        }
        const at = buffer.indexOf(CRLF);
        if (at === -1) {
          return;
        }
        const line = buffer.slice(0, at);
        buffer = buffer.slice(at + 2);
        seen.commands.push(line);
        const verb = line.split(" ")[0]?.toUpperCase();
        if (verb === "EHLO") {
          const offers = [
            ...(script.tls !== undefined && wire === socket ? ["STARTTLS"] : []),
            ...(script.auth === true ? ["AUTH PLAIN"] : []),
          ];
          say(
            ["test.invalid", ...offers]
              .map((offer, at, all) => `250${at === all.length - 1 ? " " : "-"}${offer}`)
              .join(CRLF),
          );
        } else if (verb === "STARTTLS" && script.tls !== undefined) {
          say("220 2.0.0 go ahead");
          socket.removeListener("data", onData);
          const upgraded = new TLSSocket(socket, { isServer: true, secureContext: script.tls });
          upgraded.on("error", () => undefined);
          upgraded.on("data", onData);
          wire = upgraded;
          return;
        } else if (verb === "AUTH") {
          say(script.authReply ?? "235 2.7.0 welcome");
        } else if (verb === "MAIL") {
          say(script.mail ?? "250 2.1.0 ok");
        } else if (verb === "RCPT") {
          say(script.rcpt ?? "250 2.1.5 ok");
        } else if (verb === "DATA") {
          inData = true;
          say("354 go on");
        } else if (verb === "QUIT") {
          say("221 2.0.0 bye");
          socket.end();
        } else {
          say("502 5.5.1 not here");
        }
      }
    };
    socket.on("data", onData);
  });
  await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  return { port: typeof address === "object" && address !== null ? address.port : 0, seen };
}

afterEach(async () => {
  for (const socket of sockets) {
    socket.destroy();
  }
  await new Promise<void>((resolve) =>
    server === undefined ? resolve() : server.close(() => resolve()),
  );
  server = undefined;
});

const settings = (port: number, more: Partial<SmtpSettings> = {}): SmtpSettings => ({
  host: "127.0.0.1",
  port,
  implicitTls: false,
  from: "no-reply@example.com",
  ...more,
});
const PLAIN = { plainOnLoopback: true, timeoutMs: 5_000 };

// A certificate for 127.0.0.1 that nobody signed but itself, made for this
// run and thrown away after it. Nothing of it is kept in the repository.
let folder: string;
let certificate: string;
let context: SecureContext;
beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), "psa-smtp-test-"));
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "ec",
      "-pkeyopt",
      "ec_paramgen_curve:prime256v1",
      "-nodes",
      "-keyout",
      join(folder, "key.pem"),
      "-out",
      join(folder, "cert.pem"),
      "-days",
      "1",
      "-subj",
      "/CN=127.0.0.1",
      "-addext",
      "subjectAltName=IP:127.0.0.1",
    ],
    { stdio: "ignore" },
  );
  certificate = readFileSync(join(folder, "cert.pem"), "utf8");
  context = createSecureContext({ key: readFileSync(join(folder, "key.pem")), cert: certificate });
});
afterAll(() => {
  rmSync(folder, { recursive: true, force: true });
});

describe("what the library is told", () => {
  test("TLS is required and the certificate verified, whichever way TLS starts", () => {
    const upgraded = transportOptions(settings(587, { host: "smtp.example.com" }));
    expect(upgraded).toMatchObject({ secure: false, requireTLS: true, ignoreTLS: false });
    expect(upgraded.tls).toEqual({ rejectUnauthorized: true, minVersion: "TLSv1.2" });
    const implicit = transportOptions(
      settings(465, { host: "smtp.example.com", implicitTls: true }),
    );
    expect(implicit).toMatchObject({ secure: true, ignoreTLS: false });
    expect(implicit.tls.rejectUnauthorized).toBe(true);
  });

  test("it reads no file and fetches no address for a message, keeps no connection, and logs nothing", () => {
    expect(transportOptions(settings(587, { host: "smtp.example.com" }))).toMatchObject({
      disableFileAccess: true,
      disableUrlAccess: true,
      pool: false,
      logger: false,
      debug: false,
    });
  });

  test("a user without a password, or a password without a user, is a mistake in the settings", () => {
    expect(() => transportOptions(settings(587, { user: "mailer" }))).toThrow(/together/);
    expect(() => transportOptions(settings(587, { password: "local-only-test" }))).toThrow(
      /together/,
    );
  });

  test("the server is greeted with the sending domain, not with this machine's name", () => {
    expect(transportOptions(settings(587)).name).toBe("example.com");
  });

  test("a certificate to trust is added to the check, which stays on", () => {
    const options = transportOptions(settings(587, { host: "smtp.example.com" }), { ca: "PEM" });
    expect(options.tls).toEqual({ rejectUnauthorized: true, minVersion: "TLSv1.2", ca: "PEM" });
  });

  test("a password is given only with a user", () => {
    expect(transportOptions(settings(587))).not.toHaveProperty("auth");
    expect(
      transportOptions(settings(587, { user: "mailer", password: "local-only-test" })).auth,
    ).toEqual({
      user: "mailer",
      pass: "local-only-test",
    });
  });

  test.each(["smtp.example.com", "localhost", "127.0.0.2", "10.0.0.1", "0.0.0.0"])(
    "no TLS is refused for %s: only the loopback address itself",
    (host) => {
      expect(() => transportOptions(settings(25, { host }), { plainOnLoopback: true })).toThrow(
        /loopback/,
      );
      expect(() => smtpSender(settings(25, { host }), { plainOnLoopback: true })).toThrow(
        /loopback/,
      );
    },
  );

  test("the address email is sent from must be an address", () => {
    expect(() => smtpSender(settings(587, { from: "Polyglot <no-reply@example.com>" }))).toThrow(
      /sent from/,
    );
  });
});

describe("against a server", () => {
  test("a message is taken: one recipient, its subject and text, from the address set", async () => {
    const { port, seen } = await smtpServer();
    expect(await smtpSender(settings(port), PLAIN).send(GOOD)).toEqual({ kind: "accepted" });
    expect(seen.commands.filter((line) => /^(MAIL|RCPT)/i.test(line))).toEqual([
      "MAIL FROM:<no-reply@example.com>",
      "RCPT TO:<owner@example.com>",
    ]);
    expect(seen.messages).toHaveLength(1);
    const message = seen.messages[0] as string;
    expect(message).toMatch(/^From: no-reply@example.com$/m);
    expect(message).toMatch(/^To: owner@example.com$/m);
    expect(message).toMatch(/^Subject: You are invited$/m);
    expect(message).toMatch(/^Content-Type: text\/plain/m);
    expect(message).not.toMatch(/text\/html|multipart/i);
    expect(message).toContain("https://dashboard.example.com/invitation/abc");
  });

  test("an address the library writes otherwise than it was given is still accepted when the server took it", async () => {
    const { port, seen } = await smtpServer();
    const to = "Owner.Name+tag@Example.COM";
    expect(await smtpSender(settings(port), PLAIN).send({ ...GOOD, to })).toEqual({
      kind: "accepted",
    });
    expect(seen.commands.filter((line) => /^RCPT/i.test(line))).toHaveLength(1);
    expect(seen.messages).toHaveLength(1);
  });

  test("over TLS: a certificate nobody vouches for ends the attempt before anything is sent", async () => {
    const { port, seen } = await smtpServer({ tls: context, auth: true });
    const sender = smtpSender(settings(port, { user: "mailer", password: "local-only-test" }), {
      timeoutMs: 5_000,
    });
    const result = await sender.send(GOOD);
    expect(result.kind).toBe("failed");
    expect(seen.commands.filter((line) => /^(AUTH|MAIL|RCPT|DATA)/i.test(line))).toEqual([]);
    expect(seen.messages).toEqual([]);
  });

  test("over TLS: with the certificate trusted, the password and the message go after the upgrade", async () => {
    const { port, seen } = await smtpServer({ tls: context, auth: true });
    const sender = smtpSender(settings(port, { user: "mailer", password: "local-only-test" }), {
      timeoutMs: 5_000,
      ca: certificate,
    });
    expect(await sender.send(GOOD)).toEqual({ kind: "accepted" });
    const verbs = seen.commands.map((line) => line.split(" ")[0]?.toUpperCase());
    expect(verbs.indexOf("STARTTLS")).toBeGreaterThan(-1);
    expect(verbs.indexOf("AUTH")).toBeGreaterThan(verbs.indexOf("STARTTLS"));
    expect(verbs.indexOf("MAIL")).toBeGreaterThan(verbs.indexOf("AUTH"));
    expect(seen.messages).toHaveLength(1);
  });

  test("a refusal that is not about the message has failed for now: a sign-in, a greeting", async () => {
    const signIn = await smtpServer({ auth: true, authReply: "535 5.7.8 wrong password" });
    expect(
      await smtpSender(
        settings(signIn.port, { user: "mailer", password: "local-only-test" }),
        PLAIN,
      ).send(GOOD),
    ).toEqual({ kind: "failed", reason: "smtp-535" });
    expect(signIn.seen.messages).toEqual([]);
    for (const socket of sockets) {
      socket.destroy();
    }
    await new Promise<void>((resolve) => server?.close(() => resolve()));
    const closed = await smtpServer({ greeting: "554 5.3.2 not accepting" });
    const result = await smtpSender(settings(closed.port), PLAIN).send(GOOD);
    expect(result.kind).toBe("failed");
  });

  test("503 at the message is the session's state, not a refusal for good", async () => {
    const { port } = await smtpServer({ data: "503 5.5.1 bad sequence" });
    expect(await smtpSender(settings(port), PLAIN).send(GOOD)).toEqual({
      kind: "failed",
      reason: "smtp-503",
    });
  });

  test("a server that says nothing is given up on", async () => {
    const { port } = await smtpServer({ greeting: false });
    const started = Date.now();
    const result = await smtpSender(settings(port), {
      plainOnLoopback: true,
      timeoutMs: 300,
    }).send(GOOD);
    expect(result).toEqual({ kind: "failed", reason: "smtp-etimedout" });
    expect(Date.now() - started).toBeLessThan(3_000);
  });

  test("a server that answers a little at a time for ever is given up on at the deadline", async () => {
    // It greets, then answers EHLO one line every 200 ms without end: no wait ever runs out.
    const trickle = createServer((socket) => {
      sockets.add(socket);
      socket.on("close", () => sockets.delete(socket));
      socket.on("error", () => undefined);
      socket.write(`220 test.invalid ESMTP${CRLF}`);
      socket.once("data", () => {
        const timer = setInterval(() => socket.write(`250-more${CRLF}`), 200);
        socket.on("close", () => clearInterval(timer));
      });
    });
    server = trickle;
    await new Promise<void>((resolve) => trickle.listen(0, "127.0.0.1", resolve));
    const address = trickle.address();
    const port = typeof address === "object" && address !== null ? address.port : 0;
    const started = Date.now();
    const result = await smtpSender(settings(port), {
      plainOnLoopback: true,
      timeoutMs: 400,
    }).send(GOOD);
    expect(result).toEqual({ kind: "failed", reason: "smtp-deadline" });
    expect(Date.now() - started).toBeGreaterThanOrEqual(1_100);
    expect(Date.now() - started).toBeLessThan(4_000);
    // And its connection is closed, not left open behind the answer.
    for (let tries = 0; tries < 100 && sockets.size > 0; tries += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(sockets.size).toBe(0);
  });

  test("the user and password are given to a server that asks", async () => {
    const { port, seen } = await smtpServer({ auth: true });
    const sender = smtpSender(
      settings(port, { user: "mailer", password: "local-only-test" }),
      PLAIN,
    );
    expect(await sender.send(GOOD)).toEqual({ kind: "accepted" });
    const auth = seen.commands.find((line) => line.startsWith("AUTH PLAIN "));
    expect(
      Buffer.from((auth as string).slice(11), "base64")
        .toString("utf8")
        .split(String.fromCodePoint(0)),
    ).toEqual(["", "mailer", "local-only-test"]);
  });

  test("a recipient the server refuses for good is refused, and no message is sent", async () => {
    const { port, seen } = await smtpServer({ rcpt: "550 5.1.1 no such user" });
    expect(await smtpSender(settings(port), PLAIN).send(GOOD)).toEqual({
      kind: "refused",
      reason: "smtp-550",
    });
    expect(seen.messages).toEqual([]);
  });

  test("a server that cannot take it now has failed for now", async () => {
    const busy = await smtpServer({ data: "451 4.3.0 try later" });
    expect(await smtpSender(settings(busy.port), PLAIN).send(GOOD)).toEqual({
      kind: "failed",
      reason: "smtp-451",
    });
  });

  test("a sender the server will not take from is refused for good", async () => {
    const { port } = await smtpServer({ mail: "553 5.7.1 not from here" });
    expect(await smtpSender(settings(port), PLAIN).send(GOOD)).toEqual({
      kind: "refused",
      reason: "smtp-553",
    });
  });

  test("no server there has failed for now, with a reason that holds nothing of the message", async () => {
    const { port } = await smtpServer();
    await new Promise<void>((resolve) => server?.close(() => resolve()));
    server = undefined;
    const result = await smtpSender(settings(port), PLAIN).send(GOOD);
    expect(result.kind).toBe("failed");
    expect(result).toHaveProperty("reason");
    expect((result as { reason: string }).reason).toMatch(/^smtp-[a-z_0-9]+$/);
  });

  test("a server that offers no TLS is given no sender, no recipient and no message", async () => {
    const { port, seen } = await smtpServer({ auth: true });
    const sender = smtpSender(settings(port, { user: "mailer", password: "local-only-test" }), {
      timeoutMs: 5_000,
    });
    const result = await sender.send(GOOD);
    expect(result.kind).not.toBe("accepted");
    expect(seen.commands.filter((line) => /^(AUTH|MAIL|RCPT|DATA)/i.test(line))).toEqual([]);
    expect(seen.messages).toEqual([]);
  });

  test("what is not an email reaches no server", async () => {
    const { port, seen } = await smtpServer();
    const result = await smtpSender(settings(port), PLAIN).send({
      ...GOOD,
      subject: "Hello" + CRLF + "Bcc: other@example.com",
    });
    expect(result).toEqual({ kind: "refused", reason: "not-an-email-subject" });
    expect(seen.commands).toEqual([]);
  });
});
