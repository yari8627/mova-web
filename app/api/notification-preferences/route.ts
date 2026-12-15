import { randomUUID } from "crypto";
import { NextResponse } from "next/server";
import { currentUser } from "../../../lib/auth";
import { prisma } from "../../../lib/prisma";
import { notificationBooleanKeys, notificationDefaults } from "../../../lib/notification-defaults";

export async function GET() {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Accesso richiesto" }, { status: 401 });
  // Reading settings must not turn a missing preference row into consent.
  return NextResponse.json(await prisma.notificationPreference.findUnique({ where: { userId: user.id } }) ?? notificationDefaults);
}
export async function PATCH(request: Request) {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Accesso richiesto" }, { status: 401 });
  let body;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Preferenze non valide" }, { status: 400 }); }
  if (!body || typeof body !== "object" || Array.isArray(body)) return NextResponse.json({ error: "Preferenze non valide" }, { status: 400 });
  const data: Partial<typeof notificationDefaults> = {};
  for (const key of notificationBooleanKeys) if (key in body) {
    if (typeof body[key] !== "boolean") return NextResponse.json({ error: "Preferenze non valide" }, { status: 400 });
    data[key] = body[key];
  }
  for (const [key, max] of [["reminderDaysBefore", 30], ["activityHoursBefore", 168]] as const) if (key in body) {
    if (!Number.isInteger(body[key]) || body[key] < 1 || body[key] > max) return NextResponse.json({ error: "Preferenze non valide" }, { status: 400 });
    data[key] = body[key];
  }
  return NextResponse.json(await prisma.notificationPreference.upsert({ where: { userId: user.id }, update: data, create: { id: randomUUID(), userId: user.id, ...notificationDefaults, ...data } }));
}
