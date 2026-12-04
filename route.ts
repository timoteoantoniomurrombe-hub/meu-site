import type { NextRequest } from "next/server";
import { dispatch } from "@/server/router";
import { ensureReady } from "@/server/bootstrap";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type RouteContext = { params: Promise<{ slug: string[] }> };

async function handle(req: NextRequest, context: RouteContext): Promise<Response> {
  try {
    await ensureReady();
  } catch {
    // A inicialização falhou (por exemplo, esquema por aplicar). O despacho devolve um erro explícito.
  }
  const { slug } = await context.params;
  return dispatch(req, slug);
}

export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const PATCH = handle;
export const DELETE = handle;
