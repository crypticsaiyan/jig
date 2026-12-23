export type Cell = { x: number; y: number };

const graphemes = new Intl.Segmenter();

export function selectedRows(
  lines: readonly string[],
  anchor: Cell,
  end: Cell,
) {
  const backwards =
    anchor.y > end.y || (anchor.y === end.y && anchor.x > end.x);
  const [first, last] = backwards ? [end, anchor] : [anchor, end];

  return lines.slice(first.y, last.y + 1).map((line, index) => {
    const y = first.y + index;
    const from = y === first.y ? first.x : 0;
    const to = y === last.y ? last.x + 1 : Infinity;
    let column = 0;
    let x = from;
    let text = "";
    for (const { segment } of graphemes.segment(line)) {
      if (column >= to) break;
      const next = column + Bun.stringWidth(segment);
      if (next > from) {
        if (!text) x = column;
        text += segment;
      }
      column = next;
    }
    return { x, y, text };
  });
}
