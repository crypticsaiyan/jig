// html to plain text, no parser library

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

function decodeEntities(text: string): string {
  return text.replace(
    /&(#x[0-9a-f]+|#\d+|[a-z]+);/gi,
    (whole, name: string) => {
      if (name[0] === "#") {
        const code =
          name[1] === "x" || name[1] === "X"
            ? parseInt(name.slice(2), 16)
            : parseInt(name.slice(1), 10);
        return Number.isFinite(code) && code <= 0x10ffff
          ? String.fromCodePoint(code)
          : whole;
      }
      return ENTITIES[name.toLowerCase()] ?? whole;
    },
  );
}

// drops comments and elements that are never shown, in one pass: a hostile page with
// thousands of unclosed tags would make a single regex search to its end each time
function dropHidden(html: string): string {
  const open = /<!--|<(script|style|noscript|svg|template)\b/gi;
  const unclosed = new Set<string>();
  let kept = "";
  let from = 0;
  for (let match = open.exec(html); match; match = open.exec(html)) {
    const name = match[1]?.toLowerCase() ?? "--";
    if (unclosed.has(name)) continue;
    const close = name === "--" ? /-->/g : new RegExp(`</${name}>`, "gi");
    close.lastIndex = open.lastIndex;
    if (!close.exec(html)) {
      unclosed.add(name);
      continue;
    }
    kept += html.slice(from, match.index);
    from = open.lastIndex = close.lastIndex;
  }
  return kept + html.slice(from);
}

export function htmlToText(html: string): string {
  // [^<>], not [^>]: each search stops at the next tag
  const text = dropHidden(html)
    .replace(/<(br|hr)\b[^<>]*>/gi, "\n")
    .replace(
      /<\/(p|div|li|tr|h[1-6]|pre|section|article|header|footer|table)>/gi,
      "\n",
    )
    .replace(/<li\b[^<>]*>/gi, "- ")
    .replace(/<[^<>]+>/g, "");
  return decodeEntities(text)
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter((line, i, lines) => line || lines[i - 1]) // max one blank line in a row
    .join("\n")
    .trim();
}
