// what jig knows about itself: loaded with load_skill, only when asked

import { SANDBOX } from "../config";
import { display, SETTINGS } from "../configure";
import { COMMANDS } from "./commands";
import { helpText } from "./flags";
import guide from "./guide.txt" with { type: "text" };

export const GUIDE_SKILL = "jig";

// built on each call: /config can change the settings
export function jigGuide(): string {
  return `${guide.trim()}

# Command line (jig --help)
${helpText()}

# Slash commands
${COMMANDS.map(({ name, description }) => `${name}: ${description}`).join("\n")}

# Current settings (change with /config)
${SETTINGS.map((setting) => `${setting.title}: ${display(setting)}`).join("\n")}
Flags and /model can override these for this session; /status shows the model in use.
Domains sandboxed commands can reach: ${SANDBOX.allowedDomains.join(", ")}
`;
}
