// The app's own page for an address with no page. The framework's default
// one carries inline styles, which the content security policy refuses.

export default function NotFound() {
  return (
    <main>
      <h1>Page not found</h1>
      <p>There is no page at this address.</p>
    </main>
  );
}
