export type User = { name: string; role: string };

export function isAdmin(user: User): boolean {
  return user.role === "admin";
}
