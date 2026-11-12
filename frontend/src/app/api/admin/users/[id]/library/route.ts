import { NextResponse } from "next/server";

import { createProxyResponse, fetchBackend } from "@/server/backend-api";
import { getServerSession } from "@/server/session";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getServerSession();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!(session.user as { is_admin?: boolean }).is_admin) {
    return NextResponse.json({ error: "Admin access required" }, { status: 403 });
  }

  const { id } = await params;
  const upstream = await fetchBackend(
    `/admin/users/${encodeURIComponent(id)}/library`,
    {
      method: "GET",
      userId: session.user.id,
      cache: "no-store",
    },
  );
  const response = createProxyResponse(upstream);
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}
