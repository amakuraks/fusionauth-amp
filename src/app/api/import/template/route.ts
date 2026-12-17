import { getAccess } from "@/lib/auth";
import { buildTemplate, templateFileName } from "@/lib/user-import";

export const runtime = "nodejs";

export async function GET(): Promise<Response> {
  const access = await getAccess();
  if (access.status !== "authorized") return new Response("Unauthorized", { status: 401 });
  const file = await buildTemplate();
  return new Response(new Uint8Array(file), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${templateFileName}"`,
      "Cache-Control": "no-store",
    },
  });
}
