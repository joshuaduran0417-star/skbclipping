import { NextResponse } from "next/server";

import { createProxyResponse, fetchBackend } from "@/server/backend-api";
import { getServerSession } from "@/server/session";

const SAFE_PATH_SEGMENT = /^[A-Za-z0-9_-]+(\.[A-Za-z0-9]{1,8})?$/;

async function proxyGamingRequest(
  request: Request,
  { params }: { params: Promise<{ path: string[] }> },
) {
  const session = await getServerSession();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { path } = await params;
  if (!path.length || !path.every((segment) => SAFE_PATH_SEGMENT.test(segment))) {
    return NextResponse.json({ detail: "Not found" }, { status: 404 });
  }

  const incomingUrl = new URL(request.url);
  const targetPath = `/gaming/${path.join("/")}${incomingUrl.search}`;
  const contentType = request.headers.get("content-type");
  const body =
    request.method === "GET" || request.method === "HEAD"
      ? undefined
      : contentType?.startsWith("multipart/form-data")
        ? await request.arrayBuffer()
        : await request.text();
  const upstream = await fetchBackend(targetPath, {
    method: request.method,
    signal: request.signal,
    userId: session.user.id,
    extraHeaders: {
      ...(body && contentType ? { "Content-Type": contentType } : {}),
      ...(request.headers.get("accept")
        ? { Accept: request.headers.get("accept") as string }
        : {}),
      ...(request.headers.get("range")
        ? { Range: request.headers.get("range") as string }
        : {}),
      ...(request.headers.get("if-range")
        ? { "If-Range": request.headers.get("if-range") as string }
        : {}),
    },
    body,
    cache: "no-store",
  });

  const projectMedia =
    request.method === "GET" &&
    path.length === 3 &&
    path[0] === "projects" &&
    path[2] === "media";
  if (projectMedia && upstream.status === 307) {
    const location = upstream.headers.get("location");
    let target: URL;
    try {
      target = new URL(location ?? "");
      if (!["https:", "http:"].includes(target.protocol) || target.username || target.password) {
        throw new Error("Invalid media URL");
      }
    } catch {
      await upstream.body?.cancel();
      return NextResponse.json(
        { error: "Preview storage returned an invalid URL." },
        { status: 502 },
      );
    }

    await upstream.body?.cancel();
    const mediaHeaders: Record<string, string> = {};
    for (const name of ["range", "if-range", "accept"]) {
      const value = request.headers.get(name);
      if (value) mediaHeaders[name] = value;
    }
    const media = await fetch(target.toString(), {
      method: "GET",
      headers: mediaHeaders,
      signal: request.signal,
      cache: "no-store",
      credentials: "omit",
    });
    const response = createProxyResponse(media);
    response.headers.set("cache-control", "private, no-store");
    return response;
  }

  return createProxyResponse(upstream);
}

export async function GET(
  request: Request,
  context: { params: Promise<{ path: string[] }> },
) {
  return proxyGamingRequest(request, context);
}

export async function POST(
  request: Request,
  context: { params: Promise<{ path: string[] }> },
) {
  return proxyGamingRequest(request, context);
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ path: string[] }> },
) {
  return proxyGamingRequest(request, context);
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ path: string[] }> },
) {
  return proxyGamingRequest(request, context);
}
