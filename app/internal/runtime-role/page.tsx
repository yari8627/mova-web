import { notFound } from "next/navigation";
import { pilotCanOpenPage } from "../../../lib/runtime-attestation";
import DiagnosticPanel from "./panel";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export default async function RuntimeRolePage() {
  if (!await pilotCanOpenPage()) notFound();
  return <main className="preference-shell"><section className="preference-card">
    <h1>Verifica temporanea database</h1>
    <p>Il controllo legge soltanto ruoli e permessi. Nessun dato viene modificato.</p>
    <DiagnosticPanel />
  </section></main>;
}
