import { NextRequest, NextResponse } from "next/server";
import { getMetadata, loginCookie, logoutCookie, seal, sessionCookie, unseal, verifyIdToken } from "@/lib/auth";
import { getConfig } from "@/lib/config";

export const runtime = "nodejs";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const config = getConfig();
  const redirectUri = new URL("/auth/callback", config.appUrl).toString();
  const transaction = request.cookies.get(loginCookie)?.value;
  const state = request.nextUrl.searchParams.get("state");
  const code = request.nextUrl.searchParams.get("code");
  if (request.cookies.get(logoutCookie)?.value === "1" && !state && !code && !request.nextUrl.searchParams.has("error")) {
    const response = NextResponse.redirect(new URL("/signed-out", config.appUrl));
    response.cookies.set(logoutCookie, "", { path: "/auth", maxAge: 0 });
    return response;
  }
  if (!transaction || !state || !code || request.nextUrl.searchParams.has("error")) {
    return NextResponse.json({ error: "Login could not be completed" }, { status: 400 });
  }

  try {
    const saved = await unseal(transaction);
    if (saved.state !== state || typeof saved.nonce !== "string" || typeof saved.verifier !== "string") {
      throw new Error("OIDC state mismatch");
    }
    const metadata = await getMetadata();
    const tokenResponse = await fetch(metadata.token_endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectUri,
        client_id: config.clientId,
        client_secret: config.clientSecret,
        code_verifier: saved.verifier,
      }),
      cache: "no-store",
    });
    if (!tokenResponse.ok) throw new Error(`OIDC token exchange failed: ${tokenResponse.status}`);
    const tokens = (await tokenResponse.json()) as { id_token?: string };
    if (!tokens.id_token) throw new Error("OIDC ID token missing");
    const claims = await verifyIdToken(tokens.id_token, saved.nonce);
    const remaining = (claims.exp ?? 0) - Math.floor(Date.now() / 1000);
    if (remaining <= 0) throw new Error("OIDC ID token expired");
    const maxAge = Math.min(3600, remaining);
    const response = NextResponse.redirect(config.appUrl);
    response.cookies.set(loginCookie, "", { path: "/auth", maxAge: 0 });
    response.cookies.set(logoutCookie, "", { path: "/auth", maxAge: 0 });
    response.cookies.set(sessionCookie, await seal({ idToken: tokens.id_token }, maxAge), {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge,
    });
    return response;
  } catch {
    const response = NextResponse.json({ error: "Login could not be completed" }, { status: 400 });
    response.cookies.set(loginCookie, "", { path: "/auth", maxAge: 0 });
    return response;
  }
}
