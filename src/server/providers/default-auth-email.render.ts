/**
 * @fileoverview Rendering helpers of the default email provider: HTML escaping, the plain-text
 * to HTML projection and the subject sanitizer. Pure functions, no state.
 */

/**
 * Escapes the five characters that can change the structure of an HTML document.
 *
 * Not optional: some bodies carry values the sender chose — an inviter's display name, a tenant's
 * name, the address an account moved to — and an unescaped `<` turns a message into markup a mail
 * client renders: a fake link, a hidden block, or a rewritten instruction next to a real code.
 *
 * @param value - Text to place inside an element.
 * @returns The same text, safe to interpolate.
 */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/**
 * Renders a plain-text body as the minimal HTML the channel also wants: one escaped paragraph per
 * blank-line-separated block, with a single newline inside a block becoming a `<br>`. Without the
 * `<br>`, HTML's whitespace collapsing would fold a body like the new-session alert — where device,
 * IP and session sit on their own lines — back onto one line, so the HTML would say something the
 * plain-text body did not. Deliberately not a template engine: a product that needs real layout
 * returns `html` from its override instead.
 *
 * @param text - Plain-text body.
 * @returns The body as escaped HTML paragraphs, intra-paragraph newlines preserved as `<br>`.
 */
export function toHtml(text: string): string {
  return text
    .split('\n\n')
    .map((paragraph) => `<p>${escapeHtml(paragraph).replace(/\n/g, '<br>')}</p>`)
    .join('\n')
}

/**
 * Strips CR and LF from a subject line.
 *
 * A subject is a single email header, and a header ends at the first newline. Caller-chosen text
 * reaches the subject — an inviter's name, a tenant's name — so a `\r` or `\n` smuggled into one
 * would otherwise let a channel that builds headers by concatenation read the rest of the value as
 * additional headers (a hidden `Bcc:`), or reject the message outright. Newlines carry no meaning
 * in a subject, so they are removed rather than escaped. The provider applies this to every subject,
 * default or overridden, because the sink is a generic port that makes no such promise itself.
 *
 * @param subject - The rendered subject line.
 * @returns The subject with each run of CR/LF replaced by a single space.
 */
export function sanitizeSubject(subject: string): string {
  return subject.replace(/[\r\n]+/g, ' ')
}
