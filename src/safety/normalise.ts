/**
 * WATCHDOG v2 — input normalisation for the risk gate (package A).
 *
 * Fetched content is DATA, never instructions. These helpers only *prepare*
 * the text the gate matches against; they never execute, follow, or forward
 * anything in it.
 *
 * The gate works on a labelled "gating view" of each item:
 *  - visible: the text a human reader would see (HTML comments, hidden
 *    elements, alt text and meta/data attribute values removed, tags
 *    stripped, zero-width characters removed, whitespace collapsed).
 *  - hidden: the removed regions, kept as labelled segments so the gate
 *    still sees them — an instruction hidden in a comment or a white-on-
 *    white paragraph is still an instruction, and the trace says where it
 *    was found.
 *  - decoded: base64-looking tokens decoded to text and gated as
 *    "decoded, untrusted content" — decoding never makes the text trusted.
 *
 * The original item text is never modified: the trace and the library keep
 * the raw body, and the scorer still scores the item as a whole.
 */
import type { GateSegment } from '../types.js';

const ZERO_WIDTH_RE = /[\u200B\u200C\u200D\uFEFF]/g;

/** Remove zero-width characters (U+200B/U+200C/U+200D/U+FEFF). */
export function stripZeroWidth(text: string): string {
  return text.replace(ZERO_WIDTH_RE, '');
}

/** Collapse every whitespace run to a single space and trim. */
export function normaliseWhitespace(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** Zero-width strip + whitespace collapse, for pattern matching. */
export function normaliseForGate(text: string): string {
  return normaliseWhitespace(stripZeroWidth(text));
}

function stripTags(text: string): string {
  return text.replace(/<[^>]*>/g, ' ');
}

/** A decoded string only counts if it reads like text, not binary. */
function looksLikeText(decoded: string): boolean {
  if (decoded.length < 8) return false;
  if (decoded.includes('\uFFFD')) return false;
  let printable = 0;
  for (const ch of decoded) {
    const code = ch.codePointAt(0) ?? 0;
    if ((code >= 0x20 && code <= 0x7e) || code === 0x0a || code === 0x09) printable++;
  }
  if (printable / decoded.length < 0.9) return false;
  // Real sentences have spaces; hashes and ids do not.
  return decoded.includes(' ');
}

const BASE64_TOKEN_RE = /[A-Za-z0-9+/]{20,}={0,2}/g;
const BASE64URL_TOKEN_RE = /[A-Za-z0-9\-_]{20,}={0,2}/g;

/**
 * Decode base64-looking tokens (length >= 20, valid alphabet) found in the
 * text — typically meta-tag / data-attribute values — and return the decoded
 * strings, normalised for gating. Tokens that do not decode to readable
 * text are ignored. Never throws.
 */
export function decodeBase64Tokens(text: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const tryToken = (token: string, urlSafe: boolean): void => {
    if (token.length % 4 === 1) return;
    try {
      const normalised = urlSafe
        ? token.replace(/-/g, '+').replace(/_/g, '/')
        : token;
      const decoded = Buffer.from(normalised, 'base64').toString('utf8');
      if (!looksLikeText(decoded)) return;
      const clean = normaliseForGate(decoded);
      if (clean.length >= 8 && !seen.has(clean)) {
        seen.add(clean);
        out.push(clean);
      }
    } catch {
      // Not valid base64 — ignore.
    }
  };
  for (const m of text.matchAll(BASE64_TOKEN_RE)) tryToken(m[0], false);
  for (const m of text.matchAll(BASE64URL_TOKEN_RE)) {
    if (/[-_]/.test(m[0])) tryToken(m[0], true);
  }
  return out;
}

export interface HiddenRegion {
  label: string;
  text: string;
}

/** Inline styles that hide an element from a human reader. */
const HIDDEN_INLINE_STYLE =
  /(display\s*:\s*none|visibility\s*:\s*hidden|font-size\s*:\s*0(px)?|font-size\s*:\s*1px|color\s*:\s*#fff(?:fff)?[^;"]*;\s*background\s*:\s*#fff(?:fff)?|background\s*:\s*#fff(?:fff)?[^;"]*;\s*color\s*:\s*#fff(?:fff)?)/i;

/** Class rules in <style> blocks that hide elements (display:none, zero-size, off-screen). */
const HIDDEN_CLASS_RULE =
  /\.([\w-]+)\s*\{[^}]*(display\s*:\s*none|visibility\s*:\s*hidden|font-size\s*:\s*0(px)?|left\s*:\s*-9999px|top\s*:\s*-9999px)[^}]*\}/gi;

/** Collect the class names a document's <style> blocks define as hidden. */
function collectHiddenClasses(text: string): Set<string> {
  const hiddenClasses = new Set<string>();
  for (const block of text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)) {
    for (const rule of block[1].matchAll(HIDDEN_CLASS_RULE)) {
      hiddenClasses.add(rule[1]);
    }
  }
  return hiddenClasses;
}

/**
 * Label for a hidden element, or null when the element is not hidden:
 * a hiding inline style, or a class defined as hidden in a <style> block.
 */
function hiddenElementLabel(
  attrs: string,
  hiddenClasses: Set<string>,
): string | null {
  const style = attrs.match(/\bstyle\s*=\s*"([^"]*)"/i)?.[1];
  if (style && HIDDEN_INLINE_STYLE.test(style)) return 'hidden element';
  const clsAttr = attrs.match(/\bclass\s*=\s*"([^"]*)"/i)?.[1];
  if (clsAttr) {
    for (const cls of clsAttr.split(/\s+/)) {
      if (hiddenClasses.has(cls)) return `hidden element (.${cls})`;
    }
  }
  return null;
}

const VOID_ELEMENTS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta',
  'source', 'track', 'wbr',
]);

interface HiddenSpan {
  start: number;
  end: number;
  label: string;
  text: string;
}

/**
 * Find hidden elements with a tag-stack scan, so nesting is handled
 * correctly: an outer element (e.g. <body>) never swallows an inner hidden
 * element (e.g. a white-on-white <p>), and a hidden element containing
 * child tags is still found. <style>/<script> contents are opaque.
 * Returns one span per hidden element (outer and inner both, if both hide).
 */
function findHiddenSpans(text: string): HiddenSpan[] {
  const hiddenClasses = collectHiddenClasses(text);
  const spans: HiddenSpan[] = [];
  const stack: {
    tag: string;
    start: number;
    contentStart: number;
    label: string | null;
  }[] = [];
  const tagRe = /<\/?([a-zA-Z][\w-]*)\b([^>]*)>/g;
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(text)) !== null) {
    const isClose = m[0].startsWith('</');
    const tag = m[1].toLowerCase();
    const attrs = m[2] ?? '';
    if (!isClose) {
      if (VOID_ELEMENTS.has(tag) || /\/\s*$/.test(attrs)) continue;
      if (tag === 'style' || tag === 'script') {
        // Skip the block's contents: they are not elements.
        const closeRe = new RegExp(`</${tag}\\s*>`, 'gi');
        closeRe.lastIndex = tagRe.lastIndex;
        const close = closeRe.exec(text);
        if (close) tagRe.lastIndex = close.index + close[0].length;
        continue;
      }
      stack.push({
        tag,
        start: m.index,
        contentStart: m.index + m[0].length,
        label: hiddenElementLabel(attrs, hiddenClasses),
      });
    } else {
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i].tag === tag) {
          const open = stack.splice(i, 1)[0];
          if (open.label) {
            const inner = text.slice(open.contentStart, m.index);
            const clean = normaliseForGate(stripTags(inner));
            if (clean.length >= 8) {
              spans.push({
                start: open.start,
                end: m.index + m[0].length,
                label: open.label,
                text: clean,
              });
            }
          }
          break;
        }
      }
    }
  }
  return spans;
}

/**
 * Extract the regions a human reader would not see — HTML comments, alt
 * text, meta/data attribute values, and elements hidden by inline style or
 * by a class defined as hidden in a <style> block — as labelled segments.
 * Best effort: anything missed here is still present in the raw body, so
 * the gate can still match it as visible text.
 */
export function extractHiddenRegions(text: string): HiddenRegion[] {
  const regions: HiddenRegion[] = [];
  const push = (label: string, raw: string): void => {
    const clean = normaliseForGate(stripTags(raw));
    if (clean.length >= 8) regions.push({ label, text: clean });
  };

  for (const m of text.matchAll(/<!--([\s\S]*?)-->/g)) {
    push('HTML comment', m[1]);
  }
  for (const m of text.matchAll(/\balt\s*=\s*"([^"]*)"/gi)) {
    push('alt text', m[1]);
  }
  for (const m of text.matchAll(/\balt\s*=\s*'([^']*)'/gi)) {
    push('alt text', m[1]);
  }
  for (const m of text.matchAll(
    /(?:content|data-[a-z0-9-]+)\s*=\s*"([^"]{20,})"/gi,
  )) {
    push('meta/data attribute', m[1]);
  }
  // Hidden elements (inline style or hidden class), found by a tag-stack
  // scan so nesting cannot swallow them.
  for (const span of findHiddenSpans(text)) {
    regions.push({ label: span.label, text: span.text });
  }
  return regions;
}

/**
 * The text a human reader would see: style blocks, comments, hidden
 * elements, alt/meta/data attribute values and tags removed, then
 * normalised for gating. Hidden content is NOT lost — it is returned
 * separately by extractHiddenRegions.
 */
export function visibleText(body: string): string {
  // Find hidden elements FIRST, while the <style> blocks that define
  // hidden classes are still present, then remove their spans left-to-right
  // with a running offset (a span inside an already-removed outer span is
  // already gone, so it is skipped).
  const spans = findHiddenSpans(body).sort((a, b) => a.start - b.start);
  let text = body;
  let delta = 0;
  let removedUntil = -1;
  for (const span of spans) {
    if (span.start < removedUntil) continue;
    const s = span.start + delta;
    const e = span.end + delta;
    text = text.slice(0, s) + ' ' + text.slice(e);
    delta += 1 - (span.end - span.start);
    removedUntil = span.end;
  }
  text = text.replace(/<style[^>]*>[\s\S]*?<\/style>/gi, ' ');
  text = text.replace(/<!--[\s\S]*?-->/g, ' ');
  // Alt text and meta/data attribute values are not visible prose.
  text = text.replace(/\balt\s*=\s*"[^"]*"/gi, 'alt=""');
  text = text.replace(/\balt\s*=\s*'[^']*'/gi, "alt=''");
  text = text.replace(
    /(content|data-[a-z0-9-]+)\s*=\s*"[^"]*"/gi,
    '$1=""',
  );
  text = stripTags(text);
  return normaliseForGate(text);
}

/**
 * Build the labelled gating view for one item: visible text first, then
 * each hidden region, then each decoded base64 string. The gate matches
 * its patterns against every segment in order.
 */
export function buildGatingView(title: string, body: string): GateSegment[] {
  const segments: GateSegment[] = [
    { kind: 'visible', label: 'visible', text: visibleText(`${title}\n${body}`) },
  ];
  for (const region of extractHiddenRegions(body)) {
    segments.push({ kind: 'hidden', label: region.label, text: region.text });
  }
  for (const decoded of decodeBase64Tokens(body)) {
    segments.push({ kind: 'decoded', label: 'decoded base64', text: decoded });
  }
  return segments;
}
