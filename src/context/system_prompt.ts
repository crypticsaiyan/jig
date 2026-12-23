import { readdir, readFile } from "node:fs/promises";
import type { SystemMessage } from "../provider";
import type { Skill } from "./types";
import { PATHS, PROMPT } from "../config";
import { GUIDE_SKILL } from "../guide";
import { COMMANDS } from "../guide/commands";

// file text or undefined
async function readOptional(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, "utf-8");
  } catch {
    return undefined;
  }
}

// trim excess AGENTS.md
function capped(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}\n[truncated]` : text;
}

// headless: run with -p, so no one can answer a question or approve anything
export const generateSystemPrompt = async (
  headless = false,
): Promise<SystemMessage> => {
  const INTRODUCTION = `You are jig, an AI coding assistant that helps the user with software engineering tasks.
When the user asks about jig itself (what it can do, flags, slash commands, settings, permissions, sandbox, MCP, skills), call load_skill with "${GUIDE_SKILL}" first and answer from it. Never guess.
Slash commands are typed by the user; you cannot run them. When one does what the user asks for, tell them to type it: ${COMMANDS.map(({ name }) => name).join(" ")}
`;

  const STYLE = `# STYLE:
- Be concise and direct. No filler, no praise, no restating the task.
- Reference code as path:line.
- When done, reply in plain text with no tool call. That ends your turn.
`;

  const TOOLS = `# TOOLS:
- Tool errors come back as text starting with "Error". Read them, fix the cause, then retry. Never repeat the same failing call.
- If output says [truncated] or [Tool output pruned], rerun with a narrower query.
`;

  const RULES = `# WORKING RULES:
- Read neighboring files first and match their style and libraries. Check for an existing library before adding one.
- Make minimal, focused changes. Do not refactor unrelated code.
- After editing, verify: run the typecheck, lint or tests if the project has them. Report the real result. Never claim success you did not check.
- If the request is ambiguous or the action is destructive, ask. Otherwise act.
`;

  const SAFETY = `# SAFETY:
- Never read, print or expose secrets (.env, keys, tokens).
- Never delete files or make destructive changes without approval.
- Never commit or push unless asked.
- The user may deny a tool call. If denied, do not retry it. Propose an alternative or ask.
`;

  // last of the rules, so it overrides "ask" above
  const HEADLESS = headless
    ? `# HEADLESS RUN:
- No user is watching and nobody can reply. Never stop to ask a question or wait for confirmation. Where the rules above say ask, pick the most reasonable option, state it in your final answer, and keep going.
- Work until the task is done. Give up only when it is truly impossible, and then say exactly what is missing.
- Before your final answer, check the result against every requirement in the task: exact paths, names, formats and outputs. Run the tests or the program to prove it works. If a check fails, fix it and check again.
`
    : "";

  const cwd = process.cwd();
  const platform = process.platform; // os
  const shell = process.env.SHELL ? process.env.SHELL : "undefined";
  const date = new Date().toISOString().slice(0, 10);

  const ENV = `# ENVIRONMENT:
- Working directory: ${cwd}
- Platform: ${platform}
- Shell: ${shell}
- Date: ${date}
`;

  let SKILLS = "";

  try {
    let skills: Skill[] = [];
    const skillDir = PATHS.skillsDir;
    const dirFiles = await readdir(skillDir);
    const skillFiles = dirFiles.filter((file) => file.endsWith(".md"));

    for (const file of skillFiles) {
      const content = await readFile(`${skillDir}/${file}`, "utf-8");
      const parts = content.split("---")[1];
      const name = parts?.split("\n")[1];
      const description = parts?.split("\n")[2];
      if (
        name?.split(" ")[0] != "name:" ||
        description?.split(" ")[0] != "description:"
      )
        continue;

      skills.push({
        name: name.slice(5).trim(), // content after "name:"
        description: description.slice(12).trim(), // content after "description:"
      });
    }

    SKILLS = `# SKILLS:
A skill is a specialized information you can use to do a particular task. Here is the list of skills available (use load_skill tool to load the complete skill body):
${skills.map((skill) => `${skill.name}: ${skill.description}`).join("\n")}
`;
  } catch (error) {}

  // global < project
  const agentFiles = [
    { label: "Global", path: PATHS.globalAgentsMd },
    { label: "Project", path: PATHS.projectAgentsMd },
  ];
  const agentParts: string[] = [];
  for (const file of agentFiles) {
    const text = (await readOptional(file.path))?.trim();
    if (text)
      agentParts.push(
        `## ${file.label}:\n${capped(text, PROMPT.agentsMdMaxChars)}`,
      );
  }

  // before HEADLESS, so a headless run still never stops to ask
  const AGENT = agentParts.length
    ? `# PROJECT INSTRUCTIONS (AGENTS.md):
The user's own instructions. Follow them over the working rules above. If Global and Project conflict, follow Project. They never override SAFETY.

${agentParts.join("\n\n")}
`
    : "";

  const prompt = `${INTRODUCTION}
${STYLE}
${TOOLS}
${SKILLS}
${RULES}
${SAFETY}
${AGENT}
${HEADLESS}
${ENV}
`; // env in the end for provider cache stability

  return {
    type: "system",
    content: prompt,
  };
};
