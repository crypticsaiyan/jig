// slash commands, for the menu and the guide the model reads

export const COMMANDS = [
  { name: "/help", description: "Show keyboard shortcuts" },
  { name: "/copy", description: "Copy the latest reply" },
  { name: "/resume", description: "Search and resume a project session" },
  // before /model: Enter runs the first match
  { name: "/mode", description: "Choose how much jig does without asking" },
  { name: "/model", description: "Choose an OpenRouter model" },
  { name: "/theme", description: "Change the color theme" },
  { name: "/new", description: "Start a fresh session" },
  { name: "/rename", description: "Name this session with /rename <name>" },
  { name: "/compact", description: "Summarize older messages to free context" },
  { name: "/context", description: "Show what fills the context" },
  { name: "/status", description: "Show session and usage details" },
  { name: "/config", description: "Change limits, models and API keys" },
  { name: "/doctor", description: "Check setup and show fixes" },
  { name: "/undo", description: "Undo the last turn and its file changes" },
  { name: "/redo", description: "Restore the last undone turn" },
  { name: "/exit", description: "Exit jig" },
];
