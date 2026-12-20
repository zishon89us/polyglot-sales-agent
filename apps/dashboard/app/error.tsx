"use client";

// Shown when a page fails. It says nothing of the failure: the error's
// words can hold what a request sent.

export default function PageError() {
  return (
    <main>
      <h1>Something went wrong</h1>
      <p>The page could not be shown. Load it again.</p>
    </main>
  );
}
