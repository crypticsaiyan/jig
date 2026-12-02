export function parseDuration(text: string): number {
  const match = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(text);
  if (!text || !match) throw new Error(`bad duration: ${text}`);
  const [h = 0, m = 0, s = 0] = match.slice(1).map((x) => Number(x ?? 0));
  return ((h * 60 + m) * 60 + s) * 1000;
}
