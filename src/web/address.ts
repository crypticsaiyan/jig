// addresses web_fetch may connect to

import { BlockList, isIP } from "node:net";

const PRIVATE = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16], // cloud metadata
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const)
  PRIVATE.addSubnet(net, bits, "ipv4");
for (const [net, bits] of [
  ["::", 128],
  ["::1", 128],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
  ["64:ff9b::", 96],
] as const)
  PRIVATE.addSubnet(net, bits, "ipv6");

// ::ffff:7f00:1 = 127.0.0.1
function mappedIPv4(ip: string): string | undefined {
  const tail = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(ip);
  if (tail) {
    const hi = parseInt(tail[1]!, 16);
    const lo = parseInt(tail[2]!, 16);
    return `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
  }
  const dotted = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  return dotted?.[1];
}

export function isPublicAddress(ip: string): boolean {
  const v4 = mappedIPv4(ip);
  if (v4) return isPublicAddress(v4);
  const family = isIP(ip);
  if (family === 4) return !PRIVATE.check(ip, "ipv4");
  if (family === 6) return !PRIVATE.check(ip, "ipv6");
  return false;
}
