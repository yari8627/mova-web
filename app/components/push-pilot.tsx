"use client";
import { useEffect, useRef, useState } from "react";
import { browserPushState } from "../../lib/push-pilot-policy";

export default function PushPilot() {
  const [key, setKey] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [availability, setAvailability] = useState("Verifica disponibilità della prova Push…");
  const lock = useRef(false);
  const until = useRef(0);
  useEffect(() => {
    let alive = true;
    fetch("/api/push-pilot", { cache: "no-store" }).then(async r => {
      if (!r.ok) { if (alive) setAvailability(r.status === 403 ? "La prova Push è riservata all’account pilota. Verifica di aver effettuato l’accesso con l’account autorizzato." : r.status === 429 ? "Attendi un minuto, poi riapri Notifiche per riprovare." : "Prova Push temporaneamente non disponibile. Riapri Notifiche tra poco."); return; }
      const v = await r.json();
      if (!alive) return;
      if (!v?.publicKey) { setAvailability("Prova Push temporaneamente non disponibile."); return; }
      setKey(v.publicKey); setAvailability("");
      try { capability(); } catch (e) { setMessage(e instanceof Error ? e.message : "Notifiche non disponibili su questo dispositivo."); }
    }).catch(() => { if (alive) setAvailability("Connessione non disponibile. Riapri Notifiche quando sei online."); });
    return () => { alive = false; };
  }, []);
  function capability() {
    const state = browserPushState({ secure: window.isSecureContext, serviceWorker: "serviceWorker" in navigator, push: "PushManager" in window, notifications: "Notification" in window, ios: /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1), standalone: matchMedia("(display-mode: standalone)").matches || !!(navigator as Navigator & { standalone?: boolean }).standalone, permission: "Notification" in window ? Notification.permission : "default" });
    if (state === "install") throw new Error("Apri NAMI dalla Home dell’iPhone (iOS 16.4 o successivo). Usa Condividi → Aggiungi alla schermata Home.");
    if (state === "unsupported") throw new Error("Le notifiche Push non sono disponibili in questo browser.");
    if (state === "denied") throw new Error("Permesso negato. Abilita le notifiche di NAMI nelle Impostazioni del dispositivo.");
  }
  async function subscription() {
    const registration = await navigator.serviceWorker.register("/sw.js");
    await registration.update();
    await navigator.serviceWorker.ready;
    // A cached older worker must not silently consume the first test push.
    await new Promise<void>((resolve, reject) => {
      const channel = new MessageChannel();
      const timer = setTimeout(() => { channel.port1.close(); reject(new Error("Aggiornamento NAMI in corso. Riapri le Impostazioni e riprova.")); }, 4000);
      channel.port1.onmessage = event => { if (event.data === "NAMI_PUSH_PILOT_READY") { clearTimeout(timer); channel.port1.close(); resolve(); } };
      registration.active?.postMessage("NAMI_PUSH_PILOT_READY", [channel.port2]);
    });
    const bytes = Uint8Array.from(atob(key.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
    const existing = await registration.pushManager.getSubscription();
    if (existing) {
      const previous = existing.options.applicationServerKey;
      if (!previous || new Uint8Array(previous).some((v, i) => v !== bytes[i]) || previous.byteLength !== bytes.length) throw new Error("Questo dispositivo usa una chiave diversa. Disattiva la prova su questo dispositivo e riattivala.");
      return existing;
    }
    return registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes });
  }
  async function activate() {
    if (lock.current) return; lock.current = true; setBusy(true);
    try {
      capability();
      // Call directly from the click, before any network or service-worker await.
      const permission = Notification.permission === "granted" ? "granted" : await Notification.requestPermission();
      if (permission !== "granted") throw new Error("Permesso notifiche non concesso.");
      await subscription(); setReady(true); setMessage("Dispositivo pronto. Il prossimo pulsante invia una notifica reale solo qui.");
    } catch (e) { setMessage(e instanceof Error ? e.message : "Attivazione non riuscita."); }
    finally { lock.current = false; setBusy(false); }
  }
  async function send() {
    if (lock.current) return; lock.current = true; setBusy(true);
    try {
      if (Date.now() < until.current) throw new Error("Attendi un minuto prima di riprovare.");
      capability();
      const sub = await subscription();
      const configResponse = await fetch("/api/push-pilot", { cache: "no-store" });
      const config = await configResponse.json();
      if (!configResponse.ok) throw new Error(config.error || "Prova non disponibile.");
      if (config.publicKey !== key) throw new Error("Configurazione aggiornata. Riapri le Impostazioni.");
      until.current = Date.now() + 60000;
      const response = await fetch("/api/push-pilot", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ticket: config.ticket, subscription: sub.toJSON() }) });
      const result = await response.json();
      if (response.status !== 202 || !result.queued) throw new Error(result.error || "Invio non acquisito.");
      setMessage("Richiesta acquisita. Chiudi NAMI ora: invio previsto tra circa 12 secondi. Verifica la ricezione sul dispositivo.");
    } catch (e) { setMessage(e instanceof Error ? e.message : "Esito incerto. Nessun nuovo tentativo automatico: verifica prima le notifiche del dispositivo."); }
    finally { lock.current = false; setBusy(false); }
  }
  async function disable() {
    if (lock.current) return; lock.current = true; setBusy(true);
    try { const registration = await navigator.serviceWorker.getRegistration("/"); const sub = await registration?.pushManager.getSubscription(); if (sub && !await sub.unsubscribe()) throw new Error(); setReady(false); setMessage("Prova disattivata su questo dispositivo."); }
    catch { setMessage("Impossibile disattivare la prova. Riprova."); }
    finally { lock.current = false; setBusy(false); }
  }
  if (!key) return <section aria-label="Prova Push pilota" style={{ padding: "16px 0", minWidth: 0 }}><h2>Notifiche Push</h2><p role="status" aria-live="polite" style={{ overflowWrap: "anywhere" }}>{availability}</p></section>;
  return <section aria-label="Prova Push pilota" style={{ padding: "16px 0", minWidth: 0 }}><h2>Prova notifiche su questo dispositivo</h2><p>Prova temporanea: non attiva promemoria automatici.</p><div style={{ display: "flex", flexWrap: "wrap", gap: 12 }}><button type="button" className="primary-button" disabled={busy} onClick={ready ? send : activate}>{ready ? "Invia notifica di prova" : "Attiva notifiche"}</button><button type="button" disabled={busy} onClick={disable}>Disattiva prova su questo dispositivo</button></div><p role="status" aria-live="polite" style={{ overflowWrap: "anywhere" }}>{message}</p></section>;
}
