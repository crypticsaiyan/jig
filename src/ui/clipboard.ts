type ClipboardTarget = "system" | "tmux" | "terminal";

async function writeClipboardCommand(
  command: string[],
  text: Buffer,
): Promise<boolean> {
  const executable = Bun.which(command[0]!);
  if (!executable) return false;

  try {
    const child = Bun.spawn([executable, ...command.slice(1)], {
      stdin: text,
      stdout: "ignore",
      stderr: "ignore",
      timeout: 2000,
    });
    return (await child.exited) === 0;
  } catch {
    return false;
  }
}

export async function copyText(
  text: string,
  stdout: NodeJS.WriteStream,
): Promise<ClipboardTarget> {
  const bytes = Buffer.from(text, "utf8");
  const commands: string[][] = [];
  if (process.platform === "darwin") commands.push(["pbcopy"]);
  if (process.env.WAYLAND_DISPLAY) commands.push(["wl-copy"]);
  if (process.env.DISPLAY)
    commands.push(
      ["xclip", "-selection", "clipboard"],
      ["xsel", "--clipboard", "--input"],
    );

  for (const command of commands) {
    if (await writeClipboardCommand(command, bytes)) return "system";
  }

  if (
    process.env.TMUX &&
    (await writeClipboardCommand(["tmux", "load-buffer", "-w", "-"], bytes))
  )
    return "tmux";
  if (!stdout.isTTY) throw new Error("No clipboard available in this terminal");

  await new Promise<void>((resolve, reject) => {
    stdout.write(`\x1b]52;c;${bytes.toString("base64")}\x07`, (error) => {
      if (error) reject(error);
      else resolve();
    });
  });
  return "terminal";
}
