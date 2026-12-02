// parseDuration: "1h30m", "45s", "2h5s", "1h2m3s" to milliseconds.
// Units h, m, s, each at most once and in that order, whole numbers only.
// Throws an Error for anything else, including "" and "5".
// parseDuration("1h30m") === 5_400_000
export function parseDuration(text: string): number {
  throw new Error("not implemented");
}
