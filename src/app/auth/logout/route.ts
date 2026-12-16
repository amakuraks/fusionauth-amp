import { NextResponse } from "next/server";
import { getConfig } from "@/lib/config";
import { loginCookie, logoutCookie, sessionCookie } from "@/lib/auth";

export async function POST(): Promise<NextResponse> {
  const config = getConfig();
  const logoutUrl = new URL("/oauth2/logout", config.fusionAuthUrl);
  logoutUrl.searchParams.set("client_id", config.clientId);
  logoutUrl.searchParams.set("tenantId", config.operatorTenantId);
  logoutUrl.searchParams.set("post_logout_redirect_uri", new URL("/auth/callback", config.appUrl).toString());
  const response = NextResponse.redirect(logoutUrl, { status: 303 });
  response.cookies.set(sessionCookie, "", { path: "/", maxAge: 0 });
  response.cookies.set(loginCookie, "", { path: "/auth", maxAge: 0 });
  response.cookies.set(logoutCookie, "1", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/auth",
    maxAge: 300,
  });
  return response;
}
