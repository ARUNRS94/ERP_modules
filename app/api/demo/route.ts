import { runDemo } from "../../_lib/demo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Runs the sample sale and purchase and returns the documents it made. */
export async function POST() {
  try {
    return Response.json(await runDemo(), { headers: { "cache-control": "no-store" } });
  } catch (error) {
    console.error(error);
    return Response.json({ error: error instanceof Error ? error.message : "The demo failed." }, { status: 500 });
  }
}
