# NAMI-CR-024 — Promemoria automatici Release 1

Baseline: Production `25c5f0c`; precedente implementazione recuperata selettivamente da `3b260b2`. Solo sviluppo locale: nessun deploy, push, invio o SQL Production eseguito. Il pilota e la sua coppia VAPID restano indipendenti; la ricezione del saluto su iPhone è stata confermata dall'utente, quella di un promemoria automatico è ancora da collaudare.

## Comportamento implementato

- Partenza: giorno precedente la data civile di inizio viaggio; non occorre più un volo/treno confermato per generare il promemoria.
- Prenotazioni: solo confermate, con data/ora affidabili ricostruibili dagli istanti originali persistiti o dalla voce iniziale dell'itinerario con coordinate. Non legge Gmail. Esclude valori legacy incompleti. I limiti di check-in espliciti forniscono il giorno del soggiorno per il promemoria, senza presentarli come appuntamenti esatti.
- Attività: data entro il viaggio, ora valida, coordinate risolvibili in un unico fuso, titolo non vuoto, non completata e non duplicata da una prenotazione.
- Il confronto riguarda **domani nel fuso dell'evento**, non una sottrazione di 24 ore. DST non valido o ambiguo viene scartato. Non effettua recuperi tardivi nello stesso giorno dell'evento.
- Fuso viaggio: un solo fuso identificato dalle coordinate dei luoghi del primo giorno. Se manca o è ambiguo, non inventa un fuso dal server o dal nome del Paese. Questi viaggi non producono il promemoria di partenza fino al completamento della destinazione. Gli altri eventi possono utilizzare le proprie coordinate.
- Tre preferenze riutilizzano i campi esistenti: `tripReminders`, `bookingUpdates`, `activityReminders`. Le altre preferenze persistite vengono preservate. La UI non promette più anticipi variabili che questa release giornaliera non esegue.

## Dispositivi, sicurezza e trasporto

`/api/push` registra, controlla o revoca **solo il dispositivo della sessione corrente**, con cookie HttpOnly separato e verifica origine. Si riutilizza la subscription del pilota se compatibile con la stessa chiave pubblica; nessuna rigenerazione o sostituzione silenziosa. Una nuova registrazione richiede sempre un gesto esplicito, con richiesta del permesso prima degli await su iOS.

Subscription cifrate AES-256-GCM con AAD associata a utente/dispositivo/versione. FK composita sessione-utente e cancellazione in cascata; logout o revoca della sessione interrompono i promemoria. Disattivare i promemoria dal pannello elimina la registrazione server ma conserva la subscription browser per il pilota. Il pulsante di disattivazione della prova può invece annullare la subscription browser: l'invio automatico successivo riceverà scadenza e pulirà il record.

Il trasporto non contiene `topic`, e la richiesta effettiva costruita dalla libreria è testata senza header `Topic`. Le chiavi VAPID, il payload pilota e il suo endpoint sono invariati. TTL 300 secondi, timeout provider 5 secondi. Nessun provider aggiuntivo.

Il worker mantiene registrazione, caching, handshake pilota e click con focus/openWindow; l'estensione indispensabile legge il testo del payload e consente esclusivamente destinazioni NAMI ammesse. Il saluto apre ancora `/`; un viaggio apre overview, una prenotazione apre il dettaglio esistente e un'attività scorre al suo elemento nell'itinerario. Nessun URL esterno/API consentito. Payload malformati hanno un messaggio visibile sicuro.

## Esecuzione giornaliera e limiti

`vercel.json`: Cron allegati preesistente `0 4 * * *` preservato; nuovo `/api/cron/push` con `0 8 * * *` UTC. Non è stato cambiato alcun Cron nella dashboard Production.

[Vercel Hobby](https://vercel.com/docs/schedules/cron-jobs/usage-and-pricing) consente Cron giornalieri e precisione nell'ora, non invii al minuto. Nessun nuovo servizio o piano a pagamento. L'endpoint richiede `CRON_SECRET` valido e due gate espliciti.

Lease DB condiviso contro invocazioni simultanee; scansione fino a 50 utenti, massimo 10 dispositivi per utente, massimo 20 tentativi logici per invocazione e budget 40 secondi prima del prossimo tentativo. Una singola richiesta può consumare fino a 10 secondi se ritentata, entro il massimo funzione 60 secondi. Cursore utenti persistente; una run limitata riprende il medesimo utente usando il ledger per saltare tentativi già effettuati. Con carico superiore ai limiti o Cron saltato possono mancare promemoria; il riepilogo segnala `limited`, non promette consegna universale.

Claim univoco dispositivo/evento/data prima dell'invio, anche con concorrenza e ri-registrazione. Eventi modificati nella stessa data non generano una seconda notifica. Il registro conserva 90 giorni; gli eventi passati non sono più eleggibili. L'esito incerto non viene ritentato per evitare duplicati: at-most-once tentativo, non exactly-once consegna. Retry una sola volta esclusivamente per rifiuto esplicito HTTP 429 con `Retry-After: 0`; nessun retry su timeout/rete/5xx. HTTP 404/410 elimina il dispositivo. Logging solo conteggi aggregati e stati, senza subscription o contenuti.

## Database e passaggi Production indispensabili

Prisma aggiunge solo `PushDevice`, `PushDelivery`, `PushJobState`, relazioni utenti/sessioni e indice composito AuthSession. Riutilizza **immutato** `docs/proposals/push-completion.sql`, già collaudato nel precedente lavoro PostgreSQL; non ripete gli audit. È una proposta SQL additiva transazionale, non un comando da applicare tramite lo storico SQLite di Prisma. Non usare `db push` o `migrate deploy` indiscriminatamente su questo repository.

Lo SQL richiede l'owner applicativo esistente, revoca ACL ai ruoli PostgREST, abilita RLS e non trasferisce ownership né crea ruoli. Runtime e operatore compatibili devono essere verificati prima dell'applicazione. **Il ruolo runtime Production non è attestato:** le precedenti diagnostiche sono state rimosse e non vengono reintrodotte. Non è dimostrato un conflitto, ma non si dichiara la migrazione pronta per essere applicata ciecamente.

Sequenza dopo autorizzazione separata:

1. Verificare destinazione MOVA e ruolo/ownership compatibile usando un accesso autorizzato; non sostituire l'admin al runtime.
2. Preservare la coppia VAPID e il subject già funzionanti. Aggiungere solo `NAMI_PUSH_ENABLED=false`, `NAMI_PUSH_SEND_ENABLED=false`, `NAMI_PUSH_ORIGIN=https://mova-web-flax.vercel.app`, `NAMI_PUSH_DATA_KEYS` (key-ring JSON AES-256-GCM), `NAMI_PUSH_DATA_KEY_VERSION=1`, `CRON_SECRET` forte se mancante. Non sovrascrivere un Cron Secret esistente: è condiviso col Cron allegati. Generare AES in un flusso riservato, mai stamparlo o salvarlo nel repository.
3. Applicare separatamente il solo SQL proposto dopo verifica dello schema reale, quindi controllare permessi effettivi. Nessun backup obbligatorio introdotto; strategia fix forward.
4. Deploy con gate OFF; verifica Ready, routes, worker e pilota. Abilitare registrazione con `NAMI_PUSH_ENABLED=true`, mantenendo invio OFF; l'utente apre NAMI dalla Home e registra il dispositivo dal nuovo pannello. La subscription pilota non diventa persistente senza questa azione.
5. Controllare le tre preferenze. Abilitare `NAMI_PUSH_SEND_ENABLED=true` tramite deployment autorizzato. Al prossimo Cron giornaliero deve esistere un evento completo per il giorno seguente nel fuso corretto.
6. Attendere la ricezione reale di almeno un promemoria sull'iPhone ad app chiusa e verificare il click. Il completamento non è attestato dai soli test locali o da HTTP 201.

Spegnimento: gate invio OFF tramite nuovo deploy e disattivazione del Cron se necessario. I deployment precedenti non cambiano retroattivamente: proteggerli/rimuoverli prima di dichiarare spento tutto. Il rollback applicativo non annulla lo SQL; lasciare gli oggetti additivi e procedere fix forward, senza eliminare dati.

## Validazione locale

Test mirati su reminder viaggio/prenotazione/attività, calendario locale/DST, preferenze, claim concorrenti, isolamento utenti, scadenze, retry, lease/cursore/limiti Cron, crittografia e assenza Topic, click e regressione pilota. Nessuna email reale, invio o dato Production nei test. 69/69 test PASS; typecheck e build Next PASS. Nessuna dichiarazione DONE fino alla ricezione di un promemoria automatico reale.

## Stato release Production — 4 dicembre 2026

Questa sezione sostituisce le precedenti note di mancata attestazione/applicazione. Il ruolo runtime è stato attestato personalmente dall’utente: postgres/postgres, BYPASSRLS=true. Dopo autorizzazione, lo SQL additivo invariato è stato applicato via SQL Editor sul progetto MOVA bmytbywbrhamzaxghevw, branch main PRODUCTION, con operatore postgres (17.6). Preflight: owner User/AuthSession, CREATE schema, tipi FK e assenza oggetti parziali PASS. Transazione SQL completata con successo. Postflight 9/9 PASS: tre tabelle, owner postgres, RLS non forzata, runtime CRUD, revoche PUBLIC/PostgREST, nove indici validi, due FK cascade e FK composita sessione-utente. Nessun dato preesistente cancellato.

AES e Cron generati una sola volta riservatamente e salvati come Secret solo Vercel Production, insieme a versione 1, origine canonica e NAMI_PUSH_ENABLED=false / NAMI_PUSH_SEND_ENABLED=false. Nessun Secret esistente sovrascritto; VAPID preservate. Nessun nuovo endpoint diagnostico. Il candidato integra selettivamente 8ac550c sulla baseline pulita a396eaa; codice Gmail/auth/pilota invariato. Validazione ripetuta sull’integrazione: 69/69 PASS, typecheck PASS, build PASS. L’invio automatico e l’attivazione dispositivo restano non autorizzati fino a nuovo consenso; nessuna notifica reale inviata in questa release.
