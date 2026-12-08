export function checksum(s: string): number {
  let sum = 0;
  for (const ch of s) sum += ch.charCodeAt(0);
  return sum % 65536;
}
