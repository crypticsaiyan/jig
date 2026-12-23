import { Box } from "ink";
import { lexer, type MarkedToken, type Token, type Tokens } from "marked";
import { borderStyle, useTheme } from "./theme";
import { TranscriptText as Text } from "./TranscriptText";

// inline tokens (inside a paragraph, heading, list item) become nested <Text>
function Inline({ tokens }: { tokens: Token[] }) {
  return (
    <>
      {tokens.map((t, i) => (
        <InlineToken key={i} token={t as MarkedToken} />
      ))}
    </>
  );
}

function InlineToken({ token }: { token: MarkedToken }) {
  const { accent, code } = useTheme();
  switch (token.type) {
    case "strong":
      return (
        <Text bold>
          <Inline tokens={token.tokens} />
        </Text>
      );
    case "em":
      return (
        <Text italic>
          <Inline tokens={token.tokens} />
        </Text>
      );
    case "del":
      return (
        <Text strikethrough>
          <Inline tokens={token.tokens} />
        </Text>
      );
    case "codespan":
      return <Text color={code}>{token.text}</Text>;
    case "link":
      return (
        <Text>
          <Text color={accent} underline>
            <Inline tokens={token.tokens} />
          </Text>
          {token.href !== token.text ? (
            <Text dimColor> ({token.href})</Text>
          ) : null}
        </Text>
      );
    case "image":
      return <Text dimColor>[image: {token.text}]</Text>;
    case "br":
      return <Text>{"\n"}</Text>;
    case "text":
      return token.tokens ? (
        <Inline tokens={token.tokens} />
      ) : (
        <Text>{token.text}</Text>
      );
    case "checkbox":
      return null; // the list marker already shows [ ] or [x]
    case "escape":
    case "html":
      return <Text>{token.text}</Text>;
    default:
      return <Text>{token.raw}</Text>;
  }
}

function List({ token, width }: { token: Tokens.List; width: number }) {
  const start = typeof token.start === "number" ? token.start : 1;
  return (
    <Box flexDirection="column">
      {token.items.map((item, i) => {
        const marker = item.task
          ? item.checked
            ? "[x]"
            : "[ ]"
          : token.ordered
            ? `${start + i}.`
            : "•";
        return (
          <Box key={i}>
            <Box flexShrink={0} marginRight={1}>
              <Text>{marker}</Text>
            </Box>
            <Box flexDirection="column" flexGrow={1} minWidth={0}>
              <Blocks
                tokens={item.tokens}
                width={Math.max(1, width - marker.length - 1)}
              />
            </Box>
          </Box>
        );
      })}
    </Box>
  );
}

// visible text of inline tokens (no markdown markers), used to measure columns
function plainText(tokens: Token[]): string {
  return tokens
    .map((t) => {
      const token = t as MarkedToken;
      if (token.type === "link") {
        const label = plainText(token.tokens);
        return token.href === token.text ? label : `${label} (${token.href})`;
      }
      if (token.type === "image") return `[image: ${token.text}]`;
      if ("tokens" in token && token.tokens) return plainText(token.tokens);
      return "text" in token ? token.text : "";
    })
    .join("");
}

// spaces around a cell so it fills its column, honoring :--, :-:, --: alignment
function pad(
  width: number,
  used: number,
  align: "center" | "left" | "right" | null,
): [string, string] {
  const free = Math.max(0, width - used);
  if (align === "right") return [" ".repeat(free), ""];
  if (align === "center") {
    const left = Math.floor(free / 2);
    return [" ".repeat(left), " ".repeat(free - left)];
  }
  return ["", " ".repeat(free)];
}

// box-drawn grid
function Table({ token, width }: { token: Tokens.Table; width: number }) {
  const { paint } = useTheme();
  const grid = paint ? { color: paint.border } : {};
  const rows = [token.header, ...token.rows];
  const widths = token.header.map((_, col) =>
    Math.max(
      3,
      ...rows.map((r) => Bun.stringWidth(plainText(r[col]?.tokens ?? []))),
    ),
  );

  if (widths.reduce((total, cell) => total + cell + 3, 1) > width) {
    if (!token.rows.length)
      return (
        <Text bold>
          {token.header.map((cell) => plainText(cell.tokens)).join(" · ")}
        </Text>
      );
    return (
      <Box flexDirection="column" gap={1}>
        {token.rows.map((row, index) => (
          <Box key={index} flexDirection="column">
            {token.header.map((cell, col) => (
              <Text key={col}>
                <Text bold>
                  <Inline tokens={cell.tokens} />
                </Text>
                {" · "}
                <Inline tokens={row[col]?.tokens ?? []} />
              </Text>
            ))}
          </Box>
        ))}
      </Box>
    );
  }

  // ┌───┬───┐ style lines; each column is its width plus one space on each side
  const rule = (left: string, mid: string, right: string) =>
    left + widths.map((w) => "─".repeat(w + 2)).join(mid) + right;

  const line = (row: Tokens.TableCell[], header: boolean) => (
    <Text>
      <Text {...grid}>│</Text>
      {row.map((cell, c) => {
        const align = header ? "center" : (token.align[c] ?? null);
        const [before, after] = pad(
          widths[c] ?? 3,
          Bun.stringWidth(plainText(cell.tokens)),
          align,
        );
        return (
          <Text key={c}>
            {" " + before}
            <Inline tokens={cell.tokens} />
            {after + " "}
            <Text {...grid}>│</Text>
          </Text>
        );
      })}
    </Text>
  );

  return (
    <Box flexDirection="column">
      <Text {...grid}>{rule("┌", "┬", "┐")}</Text>
      {rows.map((row, r) => (
        <Box key={r} flexDirection="column">
          {line(row, r === 0)}
          <Text {...grid}>
            {r === rows.length - 1 ? rule("└", "┴", "┘") : rule("├", "┼", "┤")}
          </Text>
        </Box>
      ))}
    </Box>
  );
}

function Block({ token, width }: { token: MarkedToken; width: number }) {
  const theme = useTheme();
  switch (token.type) {
    case "heading":
      return (
        <Text bold color={theme.accent} underline={token.depth === 1}>
          <Inline tokens={token.tokens} />
        </Text>
      );
    case "paragraph":
      return (
        <Text>
          <Inline tokens={token.tokens} />
        </Text>
      );
    case "text": // tight list items hold a block-level text token
      return token.tokens ? (
        <Text>
          <Inline tokens={token.tokens} />
        </Text>
      ) : (
        <Text>{token.text}</Text>
      );
    case "list":
      return <List token={token} width={width} />;
    case "code":
      return (
        <Box
          flexDirection="column"
          borderStyle="round"
          {...borderStyle(theme)}
          paddingX={1}
        >
          {token.lang ? <Text dimColor>{token.lang}</Text> : null}
          <Text>{token.text.replaceAll("\t", "    ")}</Text>
        </Box>
      );
    case "blockquote":
      return (
        <Box
          flexDirection="column"
          borderStyle="single"
          {...borderStyle(theme)}
          borderTop={false}
          borderRight={false}
          borderBottom={false}
          paddingLeft={1}
        >
          <Blocks tokens={token.tokens} width={Math.max(1, width - 2)} />
        </Box>
      );
    case "table":
      return <Table token={token} width={width} />;
    case "hr":
      return <Text dimColor>{"─".repeat(Math.min(width, 40))}</Text>;
    case "html":
      return <Text>{token.text}</Text>;
    case "space":
    case "checkbox":
    case "def":
      return null;
    default:
      return <Text>{token.raw}</Text>;
  }
}

function Blocks({
  tokens,
  width,
  gap = 0,
}: {
  tokens: Token[];
  width: number;
  gap?: number;
}) {
  return (
    <Box flexDirection="column" gap={gap}>
      {tokens
        .filter((t) => t.type !== "space")
        .map((t, i) => (
          <Block key={i} token={t as MarkedToken} width={width} />
        ))}
    </Box>
  );
}

// renders a finished markdown string as Ink components
export function Markdown({ text, width }: { text: string; width: number }) {
  return <Blocks tokens={lexer(text)} width={width} gap={1} />;
}
