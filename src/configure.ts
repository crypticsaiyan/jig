// what /config can change: values from settings.json laid over the defaults in config.ts

import { CONFIG, TOOLS } from "./config";
import type { Settings } from "./settings";

type NumberSetting = {
  kind: "number";
  id: NumberId;
  title: string;
  unit: string;
  scale: number; // stored value = shown value * scale
  min: number; // as shown
  max: number;
};
type ModelSetting = { kind: "model"; id: ModelId; title: string };
export type Setting = NumberSetting | ModelSetting;

type ModelId = "loopModel" | "compactionModel" | "reviewModel";
type NumberId =
  | "maxIterations"
  | "maxTokens"
  | "pruneRatio"
  | "pruneMinGainRatio"
  | "maxPruneAllowanceRatio"
  | "compactionRatio"
  | "maxOutputChars"
  | "bashTimeoutMs";
export type ConfigValues = Partial<
  Record<ModelId, string | undefined> & Record<NumberId, number | undefined>
>;

const number = (
  id: NumberId,
  title: string,
  unit: string,
  min: number,
  max: number,
  scale = 1,
): NumberSetting => ({ kind: "number", id, title, unit, min, max, scale });

export const SETTINGS: Setting[] = [
  { kind: "model", id: "loopModel", title: "Default model" },
  { kind: "model", id: "compactionModel", title: "Summary model" },
  { kind: "model", id: "reviewModel", title: "Auto mode checker" },
  number("maxIterations", "Model calls per turn", "", 1, 1000),
  number("maxTokens", "Tokens per turn", "", 10_000, 100_000_000),
  number("bashTimeoutMs", "Command timeout", "s", 5, 3600, 1000),
  number("maxOutputChars", "Tool output limit", " chars", 1000, 200_000),
  number("pruneRatio", "Clear old output at", "% context", 10, 95, 0.01),
  number("pruneMinGainRatio", "Clear only if it frees", "%", 0, 90, 0.01),
  number("maxPruneAllowanceRatio", "Output kept", "% context", 1, 50, 0.01),
  number("compactionRatio", "Summarize at", "% context", 30, 95, 0.01),
];

const MODEL_ID = /^[\w@.-]+\/[\w@.+:-]+$/;

const targets: Record<string, any> = {};
for (const { id } of SETTINGS) targets[id] = id in CONFIG ? CONFIG : TOOLS;
const defaults = Object.fromEntries(
  SETTINGS.map(({ id }) => [id, targets[id][id]]),
);

const shown = (setting: NumberSetting, value: number) =>
  Math.round((value / setting.scale) * 100) / 100;

export function display(setting: Setting): string {
  const value = targets[setting.id][setting.id];
  if (setting.kind === "model") return value;
  return shown(setting, value).toLocaleString("en-US") + setting.unit;
}

export const isDefault = ({ id }: Setting) => targets[id][id] === defaults[id];

function isValid(setting: Setting, value: unknown): boolean {
  if (setting.kind === "model")
    return typeof value === "string" && MODEL_ID.test(value);
  if (typeof value !== "number" || !Number.isFinite(value)) return false;
  const n = shown(setting, value);
  return n >= setting.min && n <= setting.max;
}

export const rangeOf = ({ min, max, unit }: NumberSetting) =>
  `${min.toLocaleString("en-US")} to ${max.toLocaleString("en-US")}${unit}`;

// "3m", "200k", "1,000,000" and "50%" all work; undefined: not a valid value
export function parseNumber(
  setting: NumberSetting,
  text: string,
): number | undefined {
  const match = /^(\d+(?:\.\d+)?)([km])?[%s]?$/i.exec(text.replace(/,/g, ""));
  if (!match) return undefined;
  const suffix = { k: 1000, m: 1_000_000 }[match[2]?.toLowerCase() ?? ""] ?? 1;
  const entered = Number(match[1]) * suffix;
  if (!Number.isInteger(entered)) return undefined;
  const value =
    setting.scale < 1 ? entered / (1 / setting.scale) : entered * setting.scale;
  return isValid(setting, value) ? value : undefined;
}

// undefined puts the default back
export function applySetting(setting: Setting, value: unknown): void {
  targets[setting.id][setting.id] = value ?? defaults[setting.id];
}

// returns the names of values it had to ignore
export function applySettings(settings: Settings): string[] {
  const ignored: string[] = [];
  for (const setting of SETTINGS) {
    const value = settings[setting.id];
    if (value === undefined) continue;
    if (isValid(setting, value)) applySetting(setting, value);
    else ignored.push(setting.id);
  }
  return ignored;
}
