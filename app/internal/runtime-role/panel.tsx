"use client";
import { useState } from "react";
type Result = { current_user: string; session_user: string; bypassrls: boolean; privileges: string };
export default function DiagnosticPanel() {
  const [busy, setBusy] = useState(false), [result, setResult] = useState<Result | null>(null), [error, setError] = useState("");
  async function run() {
    if (busy) return;
    setBusy(true); setError(""); setResult(null);
    const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 10000);
    try {
      const response = await fetch("/api/internal/runtime-role", { method: "POST", credentials: "same-origin", cache: "no-store", signal: controller.signal });
      if (!response.ok) throw new Error();
      setResult(await response.json());
    } catch { setError("Controllo non disponibile: verifica sessione e finestra autorizzata. Nessun risultato attestato."); }
    finally { clearTimeout(timer); setBusy(false); }
  }
  return <div><button className="primary-button" disabled={busy} onClick={run}>{busy ? "Verifica in corso…" : "Esegui verifica database"}</button>
    <div aria-live="polite">{error && <p role="alert">{error}</p>}{result && <dl style={{ overflowWrap: "anywhere" }}>
      <dt>current_user</dt><dd>{result.current_user}</dd><dt>session_user</dt><dd>{result.session_user}</dd>
      <dt>BYPASSRLS</dt><dd>{result.bypassrls ? "SÌ" : "NO"}</dd><dt>Privilegi</dt><dd>{result.privileges === "COMPATIBLE_PRE_MIGRATION" ? "Compatibili prima della migrazione; grant delle nuove tabelle ancora da verificare." : result.privileges === "COMPATIBLE_EXISTING_PUSH" ? "Privilegi runtime compatibili; restano da verificare i grant degli altri ruoli." : "BLOCKED: privilegi o ownership da verificare."}</dd>
    </dl>}</div></div>;
}
