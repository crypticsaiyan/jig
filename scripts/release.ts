// makes the npm packages in dist/npm: one per system with the binary, and the
// main one that picks between them
// usage: bun run release <system>=<binary>...

import { chmodSync, cpSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import manifest from "../package.json";

const root = join(import.meta.dir, "..");
const out = join(root, "dist/npm");
const LIMITS: Record<string, object> = {
  "linux-x64": { os: ["linux"], cpu: ["x64"], libc: ["glibc"] },
  "darwin-arm64": { os: ["darwin"], cpu: ["arm64"] },
};

const binaries = Object.fromEntries(
  process.argv.slice(2).map((arg) => arg.split("=") as [string, string]),
);
const missing = Object.keys(LIMITS).filter((system) => !binaries[system]);
if (missing.length > 0) {
  console.error(`missing binaries: ${missing.join(", ")}`);
  process.exit(1);
}

const { name, version, description, license, author, homepage, repository } =
  manifest;
const shared = {
  version,
  license,
  author,
  homepage,
  repository,
  publishConfig: { access: "public" },
};

async function writePackage(folder: string, contents: object) {
  mkdirSync(join(out, folder), { recursive: true });
  await Bun.write(
    join(out, folder, "package.json"),
    JSON.stringify(contents, null, 2) + "\n",
  );
  cpSync(join(root, "LICENSE"), join(out, folder, "LICENSE"));
}

rmSync(out, { recursive: true, force: true });
for (const [system, limits] of Object.entries(LIMITS)) {
  await writePackage(system, {
    name: `${name}-${system}`,
    description: `jig's binary for ${system}; install ${name} instead`,
    ...shared,
    ...limits,
    files: ["jig"],
  });
  const binary = join(out, system, "jig");
  cpSync(binaries[system]!, binary);
  chmodSync(binary, 0o755); // CI artifacts lose it
}

await writePackage("main", {
  name,
  description,
  ...shared,
  type: "module",
  bin: { jig: "jig.js" },
  files: ["jig.js"],
  engines: { node: ">=18" },
  optionalDependencies: Object.fromEntries(
    Object.keys(LIMITS).map((system) => [`${name}-${system}`, version]),
  ),
});
cpSync(join(root, "npm/jig.js"), join(out, "main/jig.js"));
cpSync(join(root, "README.md"), join(out, "main/README.md"));
console.log(`made ${name} ${version} in dist/npm`);
