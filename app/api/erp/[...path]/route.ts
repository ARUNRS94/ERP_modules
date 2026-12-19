import { erp, serial } from "../../../_lib/erp";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Every module's API, on the demo's in-memory database. */
async function handle(request: Request) {
  return serial(async () => (await erp()).handler(request));
}

export { handle as GET, handle as POST, handle as PUT, handle as PATCH, handle as DELETE };
