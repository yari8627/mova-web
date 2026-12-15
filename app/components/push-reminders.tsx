"use client";
import { useEffect, useRef, useState } from "react";
import { browserPushState } from "../../lib/push-policy";

export default function PushReminders() {
  const [config, setConfig] = useState<{ready:boolean;publicKey:string|null;registered:boolean}|null>(null);
  const [message,setMessage]=useState("Verifica disponibilità promemoria…");
  const [busy,setBusy]=useState(false),pending=useRef(false);
  useEffect(()=>{let alive=true;fetch('/api/push',{cache:'no-store'}).then(async r=>{if(!r.ok)throw Error();const v=await r.json();if(alive){setConfig(v);setMessage(v.registered?'Promemoria attivi su questo dispositivo.':v.ready?'Attiva i promemoria automatici su questo dispositivo.':'Promemoria non ancora disponibili. La prova Push resta indipendente.');}}).catch(()=>{if(alive)setMessage('Promemoria non disponibili. Riprova tra poco.');});return()=>{alive=false;};},[]);
  async function act(enable:boolean){
    if(pending.current)return;pending.current=true;setBusy(true);
    try{
      if(enable){
        const ios=/iPhone|iPad|iPod/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
        const state=browserPushState({secure:window.isSecureContext,serviceWorker:'serviceWorker'in navigator,push:'PushManager'in window,notifications:'Notification'in window,ios,standalone:matchMedia('(display-mode: standalone)').matches||!!(navigator as Navigator&{standalone?:boolean}).standalone,permission:'Notification'in window?Notification.permission:'default'});
        if(state==='install')throw Error('Apri NAMI dalla Home dell’iPhone per attivare i promemoria.');
        if(state==='unsupported')throw Error('Web Push non supportato su questo dispositivo.');
        if(state==='denied')throw Error('Abilita le notifiche NAMI nelle Impostazioni del dispositivo.');
        if(!config?.ready||!config.publicKey)throw Error('Promemoria non configurati.');
        const permission=Notification.permission==='granted'?'granted':await Notification.requestPermission();
        if(permission!=='granted')throw Error('Permesso non concesso.');
        const reg=await navigator.serviceWorker.register('/sw.js');await reg.update();await navigator.serviceWorker.ready;
        const key=Uint8Array.from(atob(config.publicKey.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
        let sub=await reg.pushManager.getSubscription();
        if(sub){const prior=sub.options.applicationServerKey;if(!prior||prior.byteLength!==key.length||new Uint8Array(prior).some((b,i)=>b!==key[i]))throw Error('La subscription usa una chiave diversa. Non è stata modificata.');}
        else sub=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key});
        const response=await fetch('/api/push',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(sub.toJSON())});
        if(!response.ok)throw Error('Registrazione promemoria non completata. Riprova.');
        setConfig({...config,registered:true});setMessage('Promemoria attivi su questo dispositivo. Riceverai le categorie abilitate, quando disponibili.');
      }else{
        const response=await fetch('/api/push',{method:'DELETE'});if(!response.ok)throw Error('Disattivazione non confermata. Riprova.');
        // Keep the browser subscription: the independent pilot can still use it.
        if(config)setConfig({...config,registered:false});setMessage('Promemoria disattivati su questo dispositivo.');
      }
    }catch(e){setMessage(e instanceof Error?e.message:'Operazione non completata.');}
    finally{pending.current=false;setBusy(false);}
  }
  return <section aria-label="Promemoria automatici" style={{padding:'16px 0',minWidth:0}}><h2>Promemoria automatici</h2><p role="status" aria-live="polite" style={{overflowWrap:'anywhere'}}>{message}</p><p>Partenza e attività il giorno prima, secondo il fuso della destinazione quando identificabile. Prenotazioni circa 3 ore prima, quando il servizio è abilitato: gli avvisi possono arrivare più tardi e vengono saltati se troppo in ritardo. Le attività sono disattivate per impostazione iniziale. Le tre preferenze qui sotto valgono per tutti i tuoi dispositivi registrati. La disconnessione dall’account revoca i promemoria di quella sessione.</p>{config?.ready&&<button type="button" className="primary-button" disabled={busy} onClick={()=>act(!config.registered)}>{config.registered?'Disattiva promemoria su questo dispositivo':'Attiva promemoria su questo dispositivo'}</button>}</section>;
}
