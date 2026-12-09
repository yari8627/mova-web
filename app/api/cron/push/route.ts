import { authorizePushCron, pushFailure, pushResponse } from "../../../../lib/push-server";
import { runPushScheduler } from "../../../../lib/push-scheduler";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
export async function GET(request: Request) {
  try { authorizePushCron(request); const params = new URL(request.url).searchParams;
    if ([...params.keys()].some(k => k !== "dryRun") || (params.has("dryRun") && params.get("dryRun") !== "true")) return pushResponse({ error: "Richiesta non valida." }, 400);
    return pushResponse(await runPushScheduler(new Date(), params.get("dryRun") === "true")); }
  catch (e) { return pushFailure(e); }
}
