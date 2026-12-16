import type { User } from "./fusionauth";
import { userLabel } from "./view";

export type BulkUserRow = {
  id: string;
  label: string;
  email: string | null;
  active: boolean;
  registered: boolean;
  roles: string[];
  lastLoginInstant?: number;
};

export type BulkUserPage = { rows: BulkUserRow[]; total: number; nextResults?: string };

export function bulkUserRow(user: User, applicationId: string): BulkUserRow {
  const registration = user.registrations?.find((entry) => entry.applicationId === applicationId);
  return {
    id: user.id,
    label: userLabel(user),
    email: user.email ?? null,
    active: user.active !== false,
    registered: Boolean(registration),
    roles: registration?.roles ?? [],
    lastLoginInstant: registration?.lastLoginInstant,
  };
}
