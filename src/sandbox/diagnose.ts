// why bubblewrap is installed but can't start: checks what the kernel allows, not the distro

import { existsSync, readFileSync } from "node:fs";

export type Diagnosis = { cause: string; fix: string };

const PROFILE = "/etc/apparmor.d/bwrap-userns-restrict"; // shipped by some distros

function read(path: string): string | undefined {
  try {
    return readFileSync(path, "utf-8").trim();
  } catch {
    return undefined;
  }
}

const sysctl = (setting: string) =>
  `echo '${setting}' | sudo tee /etc/sysctl.d/60-jig-userns.conf && sudo sysctl --system`;

// undefined: none of the known causes
export function diagnose(
  bwrap = "/usr/bin/bwrap",
  { readSetting = read, exists = (path: string) => existsSync(path) } = {},
): Diagnosis | undefined {
  // first: a container shows the host's settings, but can't change them
  if (exists("/.dockerenv") || exists("/run/.containerenv"))
    return {
      cause: "jig is inside a container, which blocks nested sandboxes",
      fix: "run jig on the host, or let the container create user namespaces",
    };
  if (readSetting("/proc/sys/user/max_user_namespaces") === "0")
    return {
      cause: "user namespaces are turned off",
      fix: sysctl("user.max_user_namespaces = 15000"),
    };
  if (readSetting("/proc/sys/kernel/unprivileged_userns_clone") === "0")
    return {
      cause: "user namespaces are limited to root",
      fix: sysctl("kernel.unprivileged_userns_clone = 1"),
    };
  if (
    readSetting("/proc/sys/kernel/apparmor_restrict_unprivileged_userns") ===
    "1"
  )
    return {
      cause: "AppArmor blocks user namespaces for bubblewrap",
      fix: exists(PROFILE)
        ? `sudo apparmor_parser -r ${PROFILE}`
        : `echo 'abi <abi/4.0>, profile bwrap ${bwrap} flags=(unconfined) { userns, }' | sudo tee /etc/apparmor.d/bwrap && sudo apparmor_parser -r /etc/apparmor.d/bwrap`,
    };
  return undefined;
}
