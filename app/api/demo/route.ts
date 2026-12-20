import { runDemo } from "../../_lib/demo";
import { contextFor } from "../../_lib/erp";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Runs the sample sale and purchase and returns the documents it made. */
export async function POST(request: Request) {
  try {
    return Response.json(await runDemo(contextFor(request)), { headers: { "cache-control": "no-store" } });
  } catch (error) {
    console.error(error);
    return Response.json({ error: error instanceof Error ? error.message : "The demo failed." }, { status: 500 });
  }
}
