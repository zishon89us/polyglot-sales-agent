// The frame of every page. Each page is rendered for its request, never
// ahead of time: the content security policy's nonce is new for each
// answer (design note m4-u6, section 4), and `connection()` is how the
// framework is told.

import type { Metadata, Viewport } from "next";
import { connection } from "next/server";
import type { ReactNode } from "react";
import "./global.css";

export const metadata: Metadata = {
  title: "Polyglot Sales Agent",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = { width: "device-width", initialScale: 1 };

export default async function RootLayout({ children }: { readonly children: ReactNode }) {
  await connection();
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
