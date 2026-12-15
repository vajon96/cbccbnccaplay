const ALLOWED_TAGS = new Set([
  "p",
  "br",
  "div",
  "span",
  "strong",
  "b",
  "em",
  "i",
  "u",
  "s",
  "strike",
  "del",
  "h1",
  "h2",
  "h3",
  "h4",
  "ul",
  "ol",
  "li",
  "blockquote",
  "hr",
  "table",
  "thead",
  "tbody",
  "tr",
  "th",
  "td",
  "img",
  "a",
]);

const ALLOWED_STYLE_PROPS = new Set([
  "color",
  "background-color",
  "font-family",
  "font-size",
  "font-weight",
  "font-style",
  "text-decoration",
  "text-align",
  "line-height",
  "margin",
  "margin-top",
  "margin-bottom",
  "margin-left",
  "margin-right",
  "padding",
  "padding-left",
  "border",
  "border-collapse",
  "width",
]);

const UNSAFE_CSS_RE =
  /(expression|javascript:|vbscript:|url\s*\(|@import|behavior\s*:|-moz-binding)/i;

function sanitizeStyleValue(rawStyle: string): string {
  if (!rawStyle || UNSAFE_CSS_RE.test(rawStyle)) return "";
  const safeParts: string[] = [];
  for (const decl of rawStyle.split(";")) {
    const idx = decl.indexOf(":");
    if (idx <= 0) continue;
    const prop = decl.slice(0, idx).trim().toLowerCase();
    const val = decl.slice(idx + 1).trim();
    if (!ALLOWED_STYLE_PROPS.has(prop)) continue;
    if (!val || val.length > 120 || UNSAFE_CSS_RE.test(val)) continue;
    if (!/^[a-zA-Z0-9#(),.%_\-\s'"]+$/.test(val)) continue;
    safeParts.push(`${prop}: ${val}`);
  }
  return safeParts.join("; ");
}

function sanitizeHref(raw: string): string {
  const val = String(raw || "").trim();
  if (!val) return "";
  if (/^(https?:\/\/|mailto:|\/)/i.test(val) && !/^(javascript|vbscript|data):/i.test(val)) {
    return val;
  }
  return "";
}

function sanitizeImageSrc(raw: string): string {
  const val = String(raw || "").trim();
  if (!val || val.length > 1500000) return "";
  if (
    val.startsWith("data:image/png;base64,") ||
    val.startsWith("data:image/jpeg;base64,") ||
    val.startsWith("data:image/jpg;base64,") ||
    val.startsWith("data:image/webp;base64,") ||
    val.startsWith("/assets/") ||
    val.startsWith("/api/media/") ||
    val.startsWith("/api/notices/files/") ||
    /^https?:\/\//i.test(val)
  ) {
    return val;
  }
  return "";
}

/**
 * Dual-environment (DOM in browser, strict regex stripping on Node) HTML sanitizer.
 */
export function sanitizeNoticeHtml(rawHtml: unknown): string {
  const input = String(rawHtml ?? "").slice(0, 120000);
  if (!input.trim()) return "";

  if (typeof window !== "undefined" && typeof DOMParser !== "undefined") {
    try {
      const parser = new DOMParser();
      const parsed = parser.parseFromString(`<div>${input}</div>`, "text/html");
      const root = parsed.body.firstElementChild;
      if (!root) return "";

      const walkAndClean = (node: Element) => {
        const children = Array.from(node.children);
        for (const child of children) {
          const tag = child.tagName.toLowerCase();
          if (
            tag === "script" ||
            tag === "style" ||
            tag === "iframe" ||
            tag === "object" ||
            tag === "embed" ||
            tag === "svg" ||
            tag === "math" ||
            tag === "link" ||
            tag === "meta"
          ) {
            child.remove();
            continue;
          }
          if (!ALLOWED_TAGS.has(tag)) {
            const textNode = parsed.createTextNode(child.textContent || "");
            child.replaceWith(textNode);
            continue;
          }
          const attrs = Array.from(child.attributes);
          for (const attr of attrs) {
            const name = attr.name.toLowerCase();
            if (name.startsWith("on") || name === "srcdoc" || name === "formaction") {
              child.removeAttribute(attr.name);
              continue;
            }
            if (name === "style") {
              const cleanedStyle = sanitizeStyleValue(attr.value);
              if (cleanedStyle) child.setAttribute("style", cleanedStyle);
              else child.removeAttribute("style");
              continue;
            }
            if (tag === "a" && name === "href") {
              const safeUrl = sanitizeHref(attr.value);
              if (safeUrl) {
                child.setAttribute("href", safeUrl);
                child.setAttribute("rel", "noopener noreferrer");
                child.setAttribute("target", "_blank");
              } else {
                child.removeAttribute("href");
              }
              continue;
            }
            if (tag === "img" && (name === "src" || name === "alt")) {
              if (name === "src") {
                const safeSrc = sanitizeImageSrc(attr.value);
                if (safeSrc) child.setAttribute("src", safeSrc);
                else child.remove();
              } else {
                child.setAttribute("alt", attr.value.slice(0, 200));
              }
              continue;
            }
            if ((tag === "td" || tag === "th") && (name === "colspan" || name === "rowspan")) {
              const num = Math.max(1, Math.min(20, parseInt(attr.value, 10) || 1));
              child.setAttribute(name, String(num));
              continue;
            }
            if (name === "class" && /^notice-[a-z0-9-\s]+$/i.test(attr.value)) {
              continue;
            }
            if (name === "data-page-break" || name === "data-block-type") {
              continue;
            }
            child.removeAttribute(attr.name);
          }
          walkAndClean(child);
        }
      };

      walkAndClean(root);
      return root.innerHTML;
    } catch {
      // Fall back to server-safe strip below
    }
  }

  // Server-safe deterministic strip
  return input
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?>[\s\S]*?<\/style>/gi, "")
    .replace(/<(iframe|object|embed|svg|math|link|meta|form|input|button)[^>]*>[\s\S]*?<\/\1>/gi, "")
    .replace(/<(iframe|object|embed|svg|math|link|meta|form|input|button)[^>]*\/?>/gi, "")
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/(href|src)\s*=\s*(["'])\s*(javascript:|vbscript:|data:text\/html)[\s\S]*?\2/gi, '$1="#"');
}

export function extractPlainTextFromHtml(html: string): string {
  return String(html || "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h1|h2|h3|h4|tr)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
