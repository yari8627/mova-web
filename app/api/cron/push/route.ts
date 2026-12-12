import { authorizePushCron, pushConfig, pushFailure, pushResponse } from "../../../../lib/push-server";
import { PushError } from "../../../../lib/push-policy";
import { runPushScheduler } from "../../../../lib/push-scheduler";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
export async function GET(request: Request) {
  try { authorizePushCron(request); const params = new URL(request.url).searchParams;
    if ([...params.keys()].some(k => k !== "dryRun") || (params.has("dryRun") && params.get("dryRun") !== "true")) return pushResponse({ error: "Richiesta non valida." }, 400);
    return pushResponse(await runPushScheduler(new Date(), params.get("dryRun") === "true")); }
  catch (e) {
    const response = pushFailure(e);
    if (response.status === 503) {
      // Temporary, allowlisted diagnostics only; never log the error or request.
      let classification = "OTHER_503";
      if (e instanceof PushError && e.status === 503) {
        if (e.message === "Collaudo automatico pilota non abilitato.") classification = "PILOT_GATE_BLOCKED";
        else if (e.message === "Invio push non abilitato." &&
          new URL(request.url).searchParams.get("dryRun") !== "true" &&
          process.env.NAMI_PUSH_SEND_ENABLED !== "true" && pushConfig()) classification = "SEND_DISABLED";
      }
      console.info(classification);
    }
    return response;
  }
}
