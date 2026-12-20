"use client";

// Shown when the frame of every page itself fails. The framework makes
// this page at build time, so its scripts carry no nonce and the browser
// refuses them (design note m4-u6, section 4): it is plain markup.

export default function GlobalError() {
  return (
    <html lang="en">
      <body>
        <main>
          <h1>Something went wrong</h1>
          <p>The page could not be shown. Load it again.</p>
        </main>
      </body>
    </html>
  );
}
