import { createHash } from "node:crypto";
import { cookies } from "next/headers";
import { createRemoteJWKSet, EncryptJWT, jwtDecrypt, jwtVerify, type JWTPayload } from "jose";
import { getConfig } from "./config";
import { getUser } from "./fusionauth";

export const sessionCookie = "famp_session";
export const loginCookie = "famp_login";
export const logoutCookie = "famp_logout";

type OidcMetadata = {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
};

let metadataPromise: Promise<OidcMetadata> | undefined;

export function getMetadata(): Promise<OidcMetadata> {
  if (!metadataPromise) {
    const config = getConfig();
    const url = new URL(`/.well-known/openid-configuration/${config.operatorTenantId}`, config.fusionAuthUrl);
    metadataPromise = fetch(url, { cache: "no-store" }).then(async (response) => {
      if (!response.ok) throw new Error(`OIDC discovery failed: ${response.status}`);
      const data = (await response.json()) as OidcMetadata;
      if (!data.issuer || !data.authorization_endpoint || !data.token_endpoint || !data.jwks_uri) {
        throw new Error("OIDC discovery response is incomplete");
      }
      return data;
    }).catch((error) => {
      metadataPromise = undefined;
      throw error;
    });
  }
  return metadataPromise;
}

function encryptionKey(): Uint8Array {
  return createHash("sha256").update(getConfig().sessionSecret).digest();
}

export async function seal(data: JWTPayload, seconds: number): Promise<string> {
  return new EncryptJWT(data)
    .setProtectedHeader({ alg: "dir", enc: "A256GCM" })
    .setIssuedAt()
    .setExpirationTime(`${seconds}s`)
    .encrypt(encryptionKey());
}

export async function unseal(token: string): Promise<JWTPayload> {
  const { payload } = await jwtDecrypt(token, encryptionKey());
  return payload;
}

export async function verifyIdToken(idToken: string, nonce?: string): Promise<JWTPayload> {
  const metadata = await getMetadata();
  const { payload } = await jwtVerify(idToken, createRemoteJWKSet(new URL(metadata.jwks_uri)), {
    issuer: metadata.issuer,
    audience: getConfig().clientId,
  });
  if (nonce && payload.nonce !== nonce) throw new Error("OIDC nonce mismatch");
  if (typeof payload.sub !== "string") throw new Error("OIDC subject missing");
  return payload;
}

export type Access =
  | { status: "unauthenticated" }
  | { status: "forbidden" }
  | { status: "authorized"; operator: { id: string; email: string } };

export async function getAccess(): Promise<Access> {
  const cookie = (await cookies()).get(sessionCookie)?.value;
  if (!cookie) return { status: "unauthenticated" };
  try {
    const session = await unseal(cookie);
    if (typeof session.idToken !== "string") return { status: "unauthenticated" };
    const claims = await verifyIdToken(session.idToken);
    const user = await getUser(claims.sub!);
    if (!user || user.active === false) return { status: "forbidden" };
    const config = getConfig();
    const authorized = user.registrations?.some((registration) => registration.applicationId === config.clientId);
    if (!authorized) return { status: "forbidden" };
    return { status: "authorized", operator: { id: user.id, email: user.email ?? "Operator" } };
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("FusionAuth request failed")) throw error;
    return { status: "unauthenticated" };
  }
}
