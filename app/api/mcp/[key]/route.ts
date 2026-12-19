import { NextResponse } from "next/server";
import { handleRpc, keyIsValid } from "@/lib/mcp";

// Claude connector endpoint: https://<your-site>/api/mcp/<MCP_SECRET>
// The secret in the address is the password, so keep the full link private.

export const dynamic = "force-dynamic";
export const maxDuration = 60;

type Ctx = { params: Promise<{ key: string }> };

const deny = () => NextResponse.json({ error: "Not found" }, { status: 404 });

export async function POST(req: Request, { params }: Ctx) {
  const { key } = await params;
  if (!keyIsValid(decodeURIComponent(key))) return deny();

  let payload: unknown;
  try {
    payload = await req.json();
  } catch {
    return NextResponse.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, { status: 400 });
  }

  if (Array.isArray(payload)) {
    const replies = (await Promise.all(payload.map((m) => handleRpc(m)))).filter(Boolean);
    return replies.length ? NextResponse.json(replies) : new Response(null, { status: 202 });
  }
  const reply = await handleRpc(payload as Parameters<typeof handleRpc>[0]);
  return reply ? NextResponse.json(reply) : new Response(null, { status: 202 });
}

// This server only answers POST requests (no event stream, no sessions).
export async function GET(_req: Request, { params }: Ctx) {
  const { key } = await params;
  if (!keyIsValid(decodeURIComponent(key))) return deny();
  return new Response("Method not allowed", { status: 405, headers: { Allow: "POST" } });
}

export async function DELETE(_req: Request, { params }: Ctx) {
  const { key } = await params;
  if (!keyIsValid(decodeURIComponent(key))) return deny();
  return new Response(null, { status: 405, headers: { Allow: "POST" } });
}
