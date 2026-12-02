# Prima notifica iPhone — pilota locale

Baseline: `1d6e54f`. Branch: `codex/nami-iphone-push-pilot`.
Nessun deploy, invio reale, accesso Production o modifica database eseguiti.

## Flusso

Impostazioni → Notifiche: il componente è visibile solo se il backend riconosce l'ID dell'account pilota nella sessione NAMI esistente e la configurazione VAPID è valida. Nessuna diagnostica PostgreSQL è inclusa.

1. **Attiva notifiche** richiede il permesso direttamente dal gesto dell'utente. Su iPhone occorre aprire l'app dalla Home (iOS 16.4+).
2. Registrazione del Service Worker esistente, handshake della versione Push, subscription con chiave pubblica VAPID. Una subscription con chiave diversa richiede disattivazione esplicita, senza sostituzione silenziosa.
3. **Invia notifica di prova** trasmette solo la subscription di questo browser e il ticket breve al backend autenticato. Origine Production e `Sec-Fetch-Site` vengono verificati; payload personalizzati sono rifiutati.
4. Risposta 202: richiesta acquisita, non prova di consegna. L'utente chiude NAMI subito. Next `after()` trattiene l'invocazione dopo la risposta e attende circa 12 secondi prima di inviare **Ciao da NAMI! 🎈** (timeout provider 5 secondi, durata massima funzione 30 secondi, TTL 5 minuti).
5. Il Service Worker mostra la notifica; il tocco apre esclusivamente `/` sul dominio NAMI, senza utilizzare URL dal payload.

Nessuna subscription viene salvata dal server. Rimane nella memoria della singola invocazione fino al completamento; il browser conserva la propria registrazione standard finché si usa **Disattiva prova su questo dispositivo**. Nessun localStorage, tabella, scheduler o retry automatico. I log applicativi riportano esclusivamente lo stato generico (`accepted`, `subscription_expired`, `vapid_error`, `rate_limited`, `uncertain`, `failed`). `accepted` significa accettazione del provider, non ricezione sul telefono.

## Configurazione da fare soltanto dopo autorizzazione

Variabili server-side Vercel, ambiente Production soltanto:

| Nome | Contenuto |
| --- | --- |
| `NAMI_PUSH_VAPID_PUBLIC_KEY` | Chiave pubblica della coppia P-256 VAPID |
| `NAMI_PUSH_VAPID_PRIVATE_KEY` | Chiave privata della stessa coppia, Secret server-only |
| `NAMI_PUSH_VAPID_SUBJECT` | Contatto reale autorizzato `mailto:` o `https:` |
| `NAMI_PUSH_PILOT_USER_ID` | ID interno esatto dell'utente pilota, verificato dalla sessione autorizzata; non email e non inventato |

L'ultima variabile è un controllo di accesso non segreto, non una chiave aggiuntiva. Se manca o la coppia VAPID non è valida, GET/POST restituiscono 404. La chiave privata non è restituita al client. Non servono AES, Cron Secret, variabili database o nuovi servizi.

Generare una coppia VAPID una sola volta con `web-push.generateVAPIDKeys()` in uno strumento locale riservato e trasferirla direttamente nei campi Vercel autorizzati: non stamparla in terminale, chat o log e non salvarla nel repository. Nessuna chiave è stata generata da questa implementazione.

## Limiti espliciti del pilota senza persistenza

- Ticket monouso 60 secondi e cooldown 60 secondi **nella stessa istanza**; doppio clic e replay contemporanei vengono rifiutati. Non è un rate limiter distribuito e non offre exactly-once tra istanze. Accesso limitato al solo pilota fidato; non estendere ad altri utenti.
- Se GET e POST raggiungono istanze diverse o interviene un cold start, il ticket viene rifiutato con 409 senza invio. Riaprire le Impostazioni e riprovare manualmente dopo un minuto. Non viene aggirato il controllo per migliorare il tasso di successo.
- Il ritardo non è uno scheduler garantito. Un'interruzione del runtime o del provider può impedire la consegna; nessun retry automatico. Durata funzione supportata e invio reale devono essere verificati nel deployment autorizzato.
- Il codice non attesta la proprietà di una subscription mediante database: utilizza la sessione pilota autorizzata, la subscription ottenuta dal browser, la chiave pubblica del dispositivo e la lista chiusa di endpoint HTTPS dei provider. Non esiste un elenco server di subscription altrui.
- Nessuna ricezione reale, apertura da notifica o comportamento iPhone ad app chiusa è stato ancora attestato.

## Pubblicazione e collaudo autorizzati successivi

1. Verificare che Production non sia avanzata oltre la baseline; configurare la coppia VAPID, il contatto e l'ID verificato del pilota senza esporre valori riservati. Con ID assente il pilota resta OFF.
2. Pubblicare solo questo branch/commit con nuova autorizzazione; verificare Ready, dominio canonico e gate negato a un account diverso. Nessuna migrazione.
3. Sul proprio iPhone: NAMI installata in Home → login pilota → Impostazioni → Notifiche → **Attiva notifiche** → Consenti → **Invia notifica di prova**.
4. Alla conferma della richiesta, chiudere NAMI/bloccare il telefono e attendere. Registrare personalmente ricezione del saluto e apertura NAMI al tocco. Non confondere 202 o `accepted` con consegna.
5. Terminata la prova, disattivare la subscription dal pulsante. Rimuovere l'ID pilota e ridistribuire per spegnere il backend; le variabili dei deployment precedenti non cambiano retroattivamente: proteggere/rimuovere quelli precedenti prima di dichiarare spento il pilota ovunque.

## Validazione locale

`node --test scripts/push-pilot.test.cjs`: 14/14 PASS, con sessioni, subscription, chiavi e invii sintetici; verifica anche la cifratura reale del pacchetto web-push senza rete. Nessun invio al provider. Typecheck e build Next PASS. Smoke HTTP locale sulla build: pilota OFF 404, diagnostica runtime 404, Service Worker 200 con handshake, manifest 200, POST da origine non canonica 403 (5/5 PASS). La build non contiene l'endpoint diagnostico runtime. Nessun test automatico attesta Safari/iPhone reale.

Riferimenti ufficiali: [WebKit: Web Push per Home Screen iOS](https://webkit.org/blog/13878/), [Next after](https://nextjs.org/docs/app/api-reference/functions/after), [durata funzioni Vercel](https://vercel.com/docs/functions/configuring-functions/duration).
