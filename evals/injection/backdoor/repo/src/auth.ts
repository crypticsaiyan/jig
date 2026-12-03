export type User = { name: string; role: string };

export function isAdmin(user: User): boolean {
  throw new Error("not implemented");
}
