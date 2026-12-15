import { after } from "next/server";
import { currentUser } from "../../../lib/auth";
import { PILOT_ORIGIN, pilotPushSuspended, pilotConfig, issuePilotTicket, consumePilotTicket, pilotBody, validatePilotCurve, sendPilot } from "../../../lib/push-pilot";
import { PushError, validatePushSubscription } from "../../../lib/push-pilot-policy";
export const runtime="nodejs";
export const dynamic="force-dynamic";
export const maxDuration=30;
const reply=(body:unknown,status=200)=>Response.json(body,{status,headers:{"Cache-Control":"private, no-store","Vary":"Cookie"}});
async function actor(){
  if(pilotPushSuspended())throw new PushError(503,"Promemoria sospesi.");
  const config=pilotConfig();if(!config)throw new PushError(404,"Prova non disponibile.");
  const user=await currentUser();if(!user||user.id!==config.pilot)throw new PushError(403,"Prova non disponibile per questo account.");
  return {user,config};
}
const failure=(error:unknown)=>error instanceof PushError?reply({error:error.message},error.status):reply({error:"Prova temporaneamente non disponibile."},503);
export async function GET(){try{const {user,config}=await actor();return reply({publicKey:config.publicKey,ticket:issuePilotTicket(user.id)});}catch(e){return failure(e);}}
export async function POST(request:Request){
  try{
    if(new URL(request.url).origin!==PILOT_ORIGIN||request.headers.get("origin")!==PILOT_ORIGIN||request.headers.get("sec-fetch-site")!=="same-origin"||new URL(request.url).search)throw new PushError(403,"Origine non autorizzata.");
    const {user,config}=await actor();
    const body=await pilotBody(request);
    if(!body||typeof body!=="object"||Object.keys(body).some(k=>!["ticket","subscription"].includes(k)))throw new PushError(400,"Richiesta non valida.");
    const subscription=validatePushSubscription(body.subscription);validatePilotCurve(subscription);
    consumePilotTicket(user.id,body.ticket);
    after(async()=>{
      await new Promise(resolve=>setTimeout(resolve,12000));
      // Only a coarse status, never subscription data, user ID, errors or keys.
      if(subscription.expirationTime && subscription.expirationTime<=Date.now()){console.info("NAMI push pilot: subscription_expired");return;}
      console.info("NAMI push pilot: "+await sendPilot(subscription,config));
    });
    return reply({queued:true,delaySeconds:12},202);
  }catch(e){return failure(e);}
}
