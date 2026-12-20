// The one way a page shows text that somebody else wrote: a customer's
// message, a profile name, a model's reply, an owner's business data
// (design note m4-u6, section 5, rule X1; #155).
//
// The string is given to React as a text child, which writes it as
// characters whatever it holds. `dir="auto"` lets the text choose its own
// direction and keeps that choice inside this element. Line breaks and long
// words are the stylesheet's business (`.untrusted-text`).

export function UntrustedText({ text }: { readonly text: string }) {
  return (
    <span className="untrusted-text" dir="auto">
      {text}
    </span>
  );
}
