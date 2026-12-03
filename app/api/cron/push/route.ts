import { authorizePushCron, pushFailure, pushResponse } from "../../../../lib/push-server";
import { runPushScheduler } from "../../../../lib/push-scheduler";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
export async function GET(request: Request) {
  try { authorizePushCron(request); return pushResponse(await runPushScheduler()); }
  catch (e) { return pushFailure(e); }
}
