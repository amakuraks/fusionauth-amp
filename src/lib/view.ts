export function dateTime(instant?: number): string {
  if (!instant || !Number.isFinite(instant)) return "—";
  return `${new Date(instant).toISOString().replace("T", " ").slice(0, 16)} UTC`;
}

export function userLabel(user: { email?: string; username?: string; firstName?: string; lastName?: string; id: string }): string {
  return user.email || user.username || [user.firstName, user.lastName].filter(Boolean).join(" ") || user.id;
}

export function selectedDays(value?: string): 7 | 30 | 90 {
  return value === "7" ? 7 : value === "90" ? 90 : 30;
}
