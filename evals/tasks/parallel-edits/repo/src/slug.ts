// slugify: lowercase, accents removed ("é" -> "e"), every run of characters
// other than a-z and 0-9 becomes one "-", no "-" at the start or end.
// slugify("  Héllo, World!! ") === "hello-world"
export function slugify(text: string): string {
  throw new Error("not implemented");
}
