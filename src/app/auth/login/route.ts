import { createHash, randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { getMetadata, loginCookie, seal } from "@/lib/auth";
import { getConfig } from "@/lib/config";

export const runtime = "nodejs";

export async function GET(): Promise<NextResponse> {
  const config = getConfig();
  const metadata = await getMetadata();
  const state = randomBytes(32).toString("base64url");
  const nonce = randomBytes(32).toString("base64url");
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const authorizationUrl = new URL(metadata.authorization_endpoint);
  authorizationUrl.searchParams.set("client_id", config.clientId);
  authorizationUrl.searchParams.set("redirect_uri", new URL("/auth/callback", config.appUrl).toString());
  authorizationUrl.searchParams.set("response_type", "code");
  authorizationUrl.searchParams.set("scope", "openid email profile");
  authorizationUrl.searchParams.set("state", state);
  authorizationUrl.searchParams.set("nonce", nonce);
  authorizationUrl.searchParams.set("code_challenge", challenge);
  authorizationUrl.searchParams.set("code_challenge_method", "S256");

  const response = NextResponse.redirect(authorizationUrl);
  response.cookies.set(loginCookie, await seal({ state, nonce, verifier }, 300), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/auth",
    maxAge: 300,
  });
  return response;
}
