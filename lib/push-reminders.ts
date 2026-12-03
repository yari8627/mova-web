import type { Activity, Booking, NotificationPreference, Trip } from "@prisma/client";
import { placeTimezone } from "./place-timezone";
import { inLodgingZone, mailInstant, splitMailInstant } from "./gmail-dates";
import { pushHash } from "./push-crypto";
import type { PushPayload } from "./push-transport";

type ReminderTrip = Trip & { activities: Activity[]; bookings: Booking[] };
export type DuePush = { key: string; eventAt: number; dueAt: number; payload: PushPayload };
// Reuse the existing civil-time resolver. It rejects DST gaps and folds.
export function activityInstant(trip: Pick<Trip, "startDate" | "endDate">, activity: Pick<Activity, "day" | "time" | "latitude" | "longitude">) {
  if (!Number.isInteger(activity.day) || activity.day < 1 || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(activity.time)) return null;
  const start = Date.parse(trip.startDate.toISOString().slice(0, 10) + "T00:00:00Z");
  const epoch = start + (activity.day - 1) * 86400000;
  if (!Number.isFinite(epoch) || epoch > Date.parse(trip.endDate.toISOString().slice(0, 10) + "T00:00:00Z")) return null;
  const zone = placeTimezone(activity.latitude, activity.longitude); if (!zone) return null;
  const instant = mailInstant(inLodgingZone({ date: new Date(epoch).toISOString().slice(0, 10), time: activity.time, offset: "", raw: "" }, zone));
  if (!instant) return null;
  const resolved = Date.parse(instant);
  // The shared resolver checks one/two-hour folds. Also reject half-hour folds
  // (Australia/Lord_Howe), without changing the existing booking/Gmail behavior.
  const fmt = new Intl.DateTimeFormat("en-GB", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  if ([-1800000, 1800000].some(delta => fmt.format(resolved + delta) === fmt.format(resolved))) return null;
  return resolved;
}
export function bookingInstant(trip: ReminderTrip, booking: Booking) {
  if (booking.status !== "confirmed" || !booking.title.trim()) return null;
  // Saved, confirmed imported bookings may retain an explicit original offset.
  // No Gmail access: read only the already persisted booking. Broad check-in
  // bounds have a different label and are deliberately not appointments.
  if (booking.source === "email") {
    const original = booking.notes?.match(/^Orari origine Gmail:\s*(\S+)/m)?.[1];
    if (!original) return null;
    const exact = mailInstant(splitMailInstant(original));
    return exact && Date.parse(exact) === booking.startDate.getTime() ? Date.parse(exact) : null;
  }
  if (booking.source !== "manual") return null;
  // A matching saved itinerary start with coordinates supplies a reliable local zone.
  const start = trip.activities.find(a => a.bookingId === booking.id && a.bookingEvent === "start");
  if (!start || start.done || start.time === "00:00") return null; // Legacy date-only values are indistinguishable from midnight.
  const stored = booking.startDate.toISOString();
  const day = new Date(Date.parse(trip.startDate.toISOString().slice(0, 10) + "T00:00:00Z") + (start.day - 1) * 86400000).toISOString().slice(0, 10);
  if (stored.slice(0, 10) !== day || stored.slice(11, 16) !== start.time) return null;
  return activityInstant(trip, start);
}
// Daily civil-calendar comparison; never send a late same-day reminder.
export function civilDay(at:number,zone:string){
 const parts=new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(at);
 return ['year','month','day'].map(k=>parts.find(p=>p.type===k)!.value).join('-');
}
function tomorrow(now:number,zone:string){return new Date(Date.parse(civilDay(now,zone)+'T12:00Z')+86400000).toISOString().slice(0,10);}
export function tripZone(trip:ReminderTrip){
 const zones=[...new Set(trip.activities.filter(a=>a.day===1).map(a=>placeTimezone(a.latitude,a.longitude)).filter(Boolean))];
 return zones.length===1?zones[0]:'';
}
export function duePushReminders(trip:ReminderTrip,preferences:NotificationPreference|null,now:number):DuePush[]{
 if(trip.archivedAt)return [];
 const pref=preferences||{tripReminders:true,bookingUpdates:true,activityReminders:true};
 const result:DuePush[]=[],path='/trips/'+encodeURIComponent(trip.id);
 function add(kind:string,id:string,date:string,zone:string,at:number|null,body:string,url:string){
  if(!zone||date!==tomorrow(now,zone)||(at!==null&&at<=now))return;
  const key=kind+':'+id+':'+date,tag=pushHash(key).slice(0,32);
  result.push({key,eventAt:at??Date.parse(date+'T12:00Z'),dueAt:now,payload:{title:'NAMI Travel',body,url,tag}});
 }
 const zone=tripZone(trip);
 if(pref.tripReminders)add('trip',trip.id,trip.startDate.toISOString().slice(0,10),zone,null,'✈️ Si parte domani! Il tuo viaggio '+trip.name.slice(0,80)+' sta per iniziare.',path+'/overview');
 if(pref.bookingUpdates)for(const b of trip.bookings){
  let at=bookingInstant(trip,b);
  // Stay bounds identify a reliable civil day even though they are not appointments.
  if(at===null&&b.source==="email"&&b.status==="confirmed"&&b.title.trim()){
    const original=b.notes?.match(/^Limiti orari origine Gmail \(non appuntamenti\):\s*(\S+)/m)?.[1];
    const instant=original&&mailInstant(splitMailInstant(original));
    if(instant&&Date.parse(instant)===b.startDate.getTime())at=Date.parse(instant);
  }
  if(at===null)continue;
  const linked=trip.activities.find(a=>a.bookingId===b.id&&a.bookingEvent==='start');
  const localZone=linked?placeTimezone(linked.latitude,linked.longitude):zone;if(!localZone)continue;
  add('booking',b.id,civilDay(at,localZone),localZone,at,'🎫 Hai una prenotazione domani. Controlla tutti i dettagli su NAMI.',path+'/bookings?booking='+encodeURIComponent(b.id));
 }
 if(pref.activityReminders)for(const a of trip.activities){
  if(a.done||a.bookingId||!a.title.trim())continue;
  const at=activityInstant(trip,a),localZone=placeTimezone(a.latitude,a.longitude);if(at===null||!localZone)continue;
  add('activity',a.id,civilDay(at,localZone),localZone,at,"🗓️ Domani hai un'attività in programma. Apri il tuo itinerario.",path+'#activity-'+encodeURIComponent(a.id));
 }
 return result.sort((a,b)=>a.eventAt-b.eventAt);
}