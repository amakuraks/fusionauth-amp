import { createHash } from "node:crypto";
import { jwtVerify, SignJWT } from "jose";
import { getConfig } from "./config";

type SearchScope = { tenantId: string; applicationId?: string; role?: string; identity?: string; registrationStatus?: "all" | "registered" | "unregistered" };

function key(): Uint8Array {
  return createHash("sha256").update(getConfig().sessionSecret).digest();
}

export async function wrapSearchCursor(cursor: string, scope: SearchScope): Promise<string> {
  return new SignJWT({ cursor, scope })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("1h")
    .sign(key());
}

export async function unwrapSearchCursor(token: string, scope: SearchScope): Promise<string | null> {
  if (token.length > 4096) return null;
  try {
    const { payload } = await jwtVerify(token, key(), { algorithms: ["HS256"] });
    if (typeof payload.cursor !== "string" || JSON.stringify(payload.scope) !== JSON.stringify(scope)) return null;
    return payload.cursor;
  } catch {
    return null;
  }
}
