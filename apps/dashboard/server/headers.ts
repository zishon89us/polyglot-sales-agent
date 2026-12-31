// What a browser is told on every answer this process makes (design note
// m4-u6, section 4, rules H1 to H10).

import { randomBytes } from "node:crypto";
import type { Environment } from "@polyglot-sales-agent/core";

/** H1: a nonce for one answer. */
export const nonce = (): string => randomBytes(16).toString("base64");

/** H1: the policy of an answer the framework makes. No inline script without this answer's nonce, no other origin, no inline style. */
export const pagePolicy = (value: string): string =>
  [
    "default-src 'self'",
    // 'self' is for a browser that does not know 'strict-dynamic'; one that does ignores it.
    `script-src 'self' 'nonce-${value}' 'strict-dynamic'`,
    "style-src 'self'",
    "img-src 'self'",
    "font-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");

/** H2: the policy of every other answer, which is never a page. */
export const OTHER_POLICY = "default-src 'none'; frame-ancestors 'none'";

/**
 * The headers of one answer, as name and value pairs. `page` is the nonce
 * of an answer the framework makes; without it the answer is a forwarded
 * one or the process's own.
 */
export function securityHeaders(
  environment: Environment,
  page?: string,
): readonly (readonly [string, string])[] {
  return [
    ["content-security-policy", page === undefined ? OTHER_POLICY : pagePolicy(page)],
    ["x-content-type-options", "nosniff"],
    // Not `no-referrer` on a page: by the Fetch standard that makes the
    // page's own POST carry `Origin: null`, which the API refuses.
    ["referrer-policy", page === undefined ? "no-referrer" : "same-origin"],
    ["x-frame-options", "DENY"],
    ["cross-origin-opener-policy", "same-origin"],
    ["cross-origin-resource-policy", "same-origin"],
    ["permissions-policy", "camera=(), microphone=(), geolocation=(), payment=()"],
    ...(environment === "production"
      ? ([["strict-transport-security", "max-age=31536000"]] as const)
      : []),
  ];
}

/** The names `securityHeaders` sets: an answer passed on carries none of its own under them. */
export const SECURITY_HEADER_NAMES: ReadonlySet<string> = new Set([
  ...securityHeaders("production").map(([name]) => name),
]);
