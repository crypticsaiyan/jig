import { useRef } from "react";
import { Box, useInput, type DOMElement } from "ink";
import type { AskDecision, PermKey, UserDecision } from "../permission/types";
import { MiniMascot, useMascotFits } from "./Mascot";
import { borderStyle, rowStyle, useTheme } from "./theme";
import { TranscriptText as Text } from "./TranscriptText";
import { mouseTarget, parseMouse } from "./mouse";
import { showHidden } from "./summarize";

export type AskRequest = {
  key: PermKey;
  decision: AskDecision;
  resolve: (d: UserDecision) => void;
};

type Option = { label: string; value: UserDecision };

const LABELS: Record<PermKey["kind"], string> = {
  bash: "run: ",
  "bash-unsandboxed": "run outside sandbox: ",
  write: "write: ",
  read: "read: ",
  edit: "edit: ",
  web: "fetch from: ",
  mcp: "use mcp tool: ",
};

// only plain asks can be saved to the allowlist
export function optionsFor(key: PermKey, decision: AskDecision): Option[] {
  if (decision !== "ask") {
    return [
      { label: "allow once", value: "allow-once" },
      { label: "deny", value: "deny" },
    ];
  }
  if (key.kind === "web" || key.kind === "mcp") {
    return [
      { label: "allow once", value: "allow-once" },
      {
        label:
          key.kind === "web"
            ? "always allow this site"
            : "always allow this tool",
        value: "allow-always-exact",
      },
      { label: "deny", value: "deny" },
    ];
  }
  // a prefix rule makes no sense for a file path
  if (key.kind === "edit") {
    return [
      { label: "allow once", value: "allow-once" },
      { label: "always allow edits to this file", value: "allow-always-exact" },
      { label: "deny", value: "deny" },
    ];
  }
  return [
    { label: "allow once", value: "allow-once" },
    { label: "always allow this exact command", value: "allow-always-exact" },
    { label: "always allow this command prefix", value: "allow-always-prefix" },
    { label: "deny", value: "deny" },
  ];
}

export function PermissionPrompt({
  request,
  selected,
  waiting,
  width,
  onSelect,
}: {
  request: AskRequest;
  selected: number;
  waiting: number;
  width: number;
  onSelect?: (index: number) => void;
}) {
  const theme = useTheme();
  const fits = useMascotFits(width);
  const risky = request.decision !== "ask";
  const options = optionsFor(request.key, request.decision);
  const color = risky ? theme.failure : theme.warning;
  const rows = useRef(new Map<UserDecision, DOMElement>());
  useInput(
    (char) => {
      const mouse = parseMouse(char);
      if (!mouse || mouse.action !== "press" || mouse.button !== 0) return;
      const index = options.findIndex(({ value }) =>
        mouseTarget(rows.current.get(value), mouse),
      );
      if (index >= 0) onSelect?.(index);
    },
    { isActive: Boolean(onSelect) },
  );
  return (
    <Box
      flexDirection="column"
      borderStyle="round"
      {...borderStyle(theme)}
      paddingX={2}
      paddingY={1}
      marginTop={1}
    >
      <Box gap={2}>
        {fits && <MiniMascot mood="alert" color={color} />}
        <Box flexDirection="column" flexGrow={1} minWidth={0}>
          <Text bold color={color}>
            {risky ? "Approval required every time" : "Permission required"}
            {waiting > 0 && ` · ${waiting} queued`}
          </Text>
          <Text>
            <Text bold>{LABELS[request.key.kind]}</Text>
            {showHidden(request.key.value)}
          </Text>
        </Box>
      </Box>
      <Box flexDirection="column" marginTop={1}>
        {options.map((o, i) => (
          <Box
            key={o.value}
            {...rowStyle(theme, i === selected)}
            ref={(row) => {
              if (row) rows.current.set(o.value, row);
              else rows.current.delete(o.value);
            }}
          >
            <Text bold={i === selected}>
              <Text color={color}>{i === selected ? "› " : "  "}</Text>
              <Text inverse={!theme.paint && i === selected}>{o.label}</Text>
            </Text>
          </Box>
        ))}
      </Box>
      <Text dimColor>↑↓ select · Enter confirm · Esc deny</Text>
    </Box>
  );
}
