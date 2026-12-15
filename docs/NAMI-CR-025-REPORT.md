# NAMI-CR-025 — Release candidate locale

Aggiornamento: 16/12/2026. **Primo deploy con invii OFF: GO tecnico, subordinato alla configurazione Production autorizzata prima del build. Pilota: NO-GO operativo. Generale: NOT READY per il picco di 500 reminder simultanei con sender lento.**

Checkout: `C:\Users\Administrator\.codex\worktrees\nami-gmail-bookings\MOVA-PROGETTO-COMPLETO`; branch `codex/nami-automatic-reminders-release`; baseline `5140ab125bd7ac207a769f5efd382d4a7f731a37`. La release candidata comprende modifiche locali non ancora committate/distribuite. Nessun commit, push, deploy, modifica Vercel, Schedule o Web Push reale eseguito nella preparazione.

## Stato della migrazione

La migrazione `docs/proposals/push-global.sql` è stata applicata e verificata su Supabase Production, come confermato dal responsabile del progetto. Questa preparazione non ha eseguito né ripetuto SQL Production. Il file è conservato come registrazione storica: **non riapplicarlo** e non eseguire indiscriminatamente `db push` o migrazioni pregresse.

Prisma locale rappresenta le stesse modifiche: `PushJobState.checkpoint TEXT NOT NULL DEFAULT ''`, `PushJobState.bookingStartedAt TIMESTAMP(3) NULL`, default `NotificationPreference.activityReminders=false`. Nessun backfill delle preferenze, nessuna modifica al ledger, grants, RLS o ownership. Throughput e safety hardening non richiedono altre migrazioni. Istruzioni SQL originali invariate; aggiornati soltanto i commenti.

## Manifest definitivo — 21 file CR-025 più vercel.json (22 file)

I percorsi seguenti sono relativi al checkout; includere anche i file non tracciati. Non usare staging indiscriminato.

```text
app/api/notification-preferences/route.ts
app/api/push-pilot/route.ts
app/components/push-reminders.tsx
app/settings/notifications/page.tsx
lib/push-delivery.ts
lib/push-pilot-scope.ts
lib/push-pilot.ts
lib/push-reminders.ts
lib/push-scheduler.ts
lib/push-transport.ts
lib/reminders.ts
lib/notification-defaults.ts
lib/push-audience.ts
lib/push-window.ts
prisma/schema.prisma
scripts/push-api.test.cjs
scripts/push-completion.test.cjs
scripts/push-pilot.test.cjs
scripts/push-global.test.cjs
docs/NAMI-CR-025-REPORT.md
docs/proposals/push-global.sql
vercel.json
```

Conservare inoltre tutti i file invariati già nella baseline, incluse route Cron/autenticazione, `scripts/push-cron-logging.test.cjs`, `scripts/place-timezone.test.cjs`, `scripts/profile-ui.test.cjs`, dipendenze e lockfile. Escludere dal changeset `.gitignore` preesistente, `docs/NAMI-GMAIL-PRODUCTION-PLAN.md`, `docs/NAMI-PDF-ENCRYPTED-BLOCKER.md`, senza eliminarli dal workspace. Non includere file di ambiente, `.vercel`, `.tools`, database locali, `node_modules` o output di build. Il template già tracciato non è una credenziale di rilascio.

## Comportamento vigente

- Partenza: giorno civile precedente nella destinazione attendibile, ON per default; titolo `NAMI Travel`, testo `La tua prossima avventura inizia domani! 🎈 Tutto pronto per [Nome viaggio]?`.
- Prenotazioni: ON per default utente; gate operativo distinto, OFF se assente. Solo istanti attendibili: niente date senza ora certa, check-in generici o tempi DST ambigui/inesistenti. Testo `Un appuntamento da non perdere! 🎫 Tra 3 ore ti aspetta [Nome prenotazione].`.
- Soglia prenotazione = evento meno 3 ore. Ogni giro usa un intervallo persistente `from`/`through`; selezione tollerante fino a 35 minuti dalla soglia, dispatch fino a 45 minuti, sempre prima dell'evento. Può quindi iniziare circa 2h15 prima; nessuna precisione al minuto o consegna dispositivo garantita.
- Prima attivazione, cambio deployment/scope/gate, clock arretrato o gap osservato oltre 35 minuti: barriera monotona avanzata, senza recuperare soglie precedenti. Un'indisponibilità prolungata può perdere reminder intenzionalmente. Identità Production tramite `VERCEL_DEPLOYMENT_ID` o `VERCEL_URL`; prenotazioni bloccate se entrambi assenti.
- Attività: giorno precedente solo con opt-in, OFF per default; testo `Domani si esplora! 🗺️ Ti aspetta [Nome attività]. Scopri i dettagli del tuo itinerario.`.
- Preferenze salvate preservate; nessuna scrittura dal GET, PATCH parziale con booleani rigorosi. Assenza di record non equivale a consenso attività. Consenso browser esplicito, sessione valida e subscription autorizzata richiesti; revoca dispositivo e categorie restano disponibili.
- Pilota automatico: esattamente un ID. Generale: modalità esplicita, abilitazione esplicita e percentuale stabile via hash. Nessun fallback dal pilota al generale.
- Worker ottimizzato: **500 tentativi/run, 40 secondi cooperativi, 4 trasporti concorrenti, 10 pagine/500 utenti/run**. Pagine di 50 con lookahead 51; filtro coorte SQL prima del LIMIT, limite superiore congelato e ripresa dentro l'utente. Lease condiviso 5 minuti, deduplicazione e controlli ownership/membership/preferenze/sessione conservati.
- Checkpoint commesso dopo il drain: non oltrepassa trasporti pendenti. Su errore il worker attende i pendenti prima di restituire/rilasciare il lease, preservando il lease di un eventuale successore. Cleanup per pagina con fallback; nessuna cache di autorizzazione.
- Unico retry conservativo per 429 esplicito immediato. Timeout/rete/5xx non vengono riprodotti; claim senza esito possono perdere invii per evitare duplicati. Subscription 404/410 scadute rimosse.
- Dry-run: sole letture, nessun invio, claim, cleanup, checkpoint o lease; richiede scope/configurazione validi e kill switch disattivato.

## Safety hardening manuale completato

`NAMI_PUSH_KILL_SWITCH=true` blocca automatico e manuale indipendente `/api/push-pilot`. Il manuale rifiuta GET/POST con 503 e rilegge lo switch nel sender dopo i 12 secondi: una richiesta accodata termina `suspended` se lo switch è attivo. Autenticazione, account pilota, origine, subscription e ticket monouso restano invariati. General OFF consente il pilota autorizzato.

`NAMI_PUSH_ENABLED`, `NAMI_PUSH_SEND_ENABLED` e `NAMI_PUSH_AUTOMATIC_PILOT_ENABLED` non controllano il manuale indipendente. Il kill switch assente non è attivo. I flag sono stringhe esatte, non booleani impliciti. Gli HTTP già avviati non sono richiamabili e le variabili Vercel non aggiornano istantaneamente processi/deployment precedenti. La baseline Production `5140ab1` non contiene questo hardening.

## Evidenze di test

Comando mirato, già rieseguito nell'ultimo audit locale: **140/140 PASS**, typecheck `tsc --noEmit --incremental false` PASS, `git diff --check` PASS.

```powershell
node --test scripts/push-global.test.cjs scripts/push-api.test.cjs scripts/push-completion.test.cjs scripts/push-cron-logging.test.cjs scripts/push-pilot.test.cjs scripts/place-timezone.test.cjs scripts/profile-ui.test.cjs
```

Copertura: multiutente 50/51/121, paginazione/ripresa, budget e coorti, jitter/barriera, candidato che supera il limite durante l'elaborazione, DST/fusi e orari incerti, dedupe/retry/revoche, consenso e preferenze, dry-run e kill switch. Quattro test hardening includono ingresso bloccato, attivazione durante attesa, config acquisita prima del blocco, disattivazione prima del sender e General OFF con account autorizzato. Il sottoinsieme Push conta 129 PASS; la suite completa aggiunge fusi e profilo.

Evidenze PostgreSQL isolate pregresse: schema senza drift, preferenze/ledger preservati, claim concorrenti, filtro SQL/JS e ripresa. Capacità: 19 scenari originali PASS; 20/21 PASS includendo i due carichi lenti aggiuntivi. Sender simulato, nessun provider reale. Dossier locali esclusi dal pacchetto: `.tools/cr025-reliability-d1bb3eaa3aed4b70a20c0a2d85d30f0f/` e `.tools/cr025-throughput-1a789164766545c1a777ceb0291bfd09/`.

| Scenario | In tempo / perse | Massima run locale |
| --- | --- | --- |
| 20, stub 5 s, jitter +15 min | 20 / 0 | 25,402 s |
| 61, stub 5 s, jitter +15 min | 61 / 0 su due run | 40,674 s |
| 500, stub 5 s, jitter +15 min | 64 / 436 | 40,602 s |
| 500, rapido, jitter +15 min | 500 / 0 | 6,503 s |

Zero duplicati e zero avvii fuori deadline nelle prove. Caso comparabile 20+jitter rapido: 1.310→790 query; SELECT 525 invariati, DELETE 200→10, UPDATE 185→75. Per 500+jitter rapido le query totali aumentano 12.985→16.422 perché gli invii utili passano 40→500. Tempi e query locali misurati, nessuna stima di CPU Vercel o promessa di ricezione. Non rieseguire benchmark pesanti per soli aggiornamenti documentali.

Build isolata del manifest corrente: **PASS**, `npm run build` (`prisma generate && next build`), exit code 0, 53,043 secondi locali. Prisma Client 6.19.3 rigenerato nella copia, Next.js 15.5.22 compilato, controlli dei tipi e 48/48 pagine statiche completati, tracce finalizzate. Nessun benchmark rieseguito.

La copia temporanea contiene i file tracciati della baseline più i 21 file CR-025 correnti; la modifica estranea di `.gitignore` è esclusa usando la versione HEAD. Nessun file `.env*`, metadata `.vercel` o documento estraneo non tracciato copiato. Dipendenze installate locali riusate tramite collegamenti di lettura, con copie scrivibili separate per `.prisma` e `@prisma/client`; nessuna installazione di rete. Ambiente del processo ripulito con solo configurazione sintetica, database `127.0.0.1:1` senza server avviato, tutti gli invii OFF e kill ON. Le API di rete Node sono bloccate: un tentativo intercettato, nessuna connessione eseguita tramite tali API. Non è un test funzionale del database o del provider.

Evidenze temporanee fuori repository: `C:\Users\ADMINI~1\AppData\Local\Temp\nami-cr025-rc-d3kdzdu8\build-result.json`, `build.log`, `manifest.json`, `sql-statements-sha256.txt` e `final-verification.json`. Non includere questi artefatti nel changeset. Gli unici aggiornamenti successivi alla compilazione sono documentali e non modificano i sorgenti compilati.

## Configurazione iniziale OFF e dry-run successivo

Primo deploy: `NAMI_PUSH_ENABLED=false`, `NAMI_PUSH_SEND_ENABLED=false`, `NAMI_PUSH_AUTOMATIC_PILOT_ENABLED=false`, `NAMI_PUSH_AUTOMATIC_MODE=pilot`, `NAMI_PUSH_GENERAL_ENABLED=false`, `NAMI_PUSH_GENERAL_ROLLOUT_PERCENT=0`, `NAMI_PUSH_BOOKING_REMINDERS_ENABLED=false`, `NAMI_PUSH_KILL_SWITCH=true`. ID unico approvato e configurazione crittografica da gestire solo nella procedura autorizzata, senza riportare valori segreti.

Questi flag impediscono gli invii nel nuovo codice. Non fermano il vecchio manuale di `5140ab1`. Il dry-run successivo richiede ENABLED e PILOT ON, kill OFF, SEND sempre OFF; togliere il kill switch rende però utilizzabile il manuale autorizzato, quindi non è un arresto globale degli invii manuali.

## Cron — diff applicato soltanto localmente, NON distribuito

`vercel.json` è stato modificato localmente su autorizzazione del responsabile: rimossa soltanto la voce `/api/cron/push`, conservato `/api/cron/attachments` a `0 4 * * *`. È il ventiduesimo file approvato. Nessuna modifica effettiva ai Cron Production fino al deploy; nessuno Schedule aggiunto.

```diff
--- a/vercel.json
+++ b/vercel.json
@@ -3,10 +3,6 @@
     {
       "path": "/api/cron/attachments",
       "schedule": "0 4 * * *"
-    },
-    {
-      "path": "/api/cron/push",
-      "schedule": "0 8 * * *"
     }
   ]
 }
```

Rimuovere il solo Cron Push richiede il deploy della configurazione modificata. Non usare `Disable Cron Jobs`: è globale e fermerebbe gli allegati. Aspettare gli invii già avviati e controllare il lease senza cancellarlo. Il primo deploy OFF può ricevere chiamate dal vecchio Cron, ma deve respingerle senza inviare. Nessuna garanzia di stop del vecchio codice prima del passaggio effettivo.

## Checklist sicurezza e rilascio — operazioni non eseguite

1. Inventariare deployment precedenti, URL unici, branch URL, alias e domini; identificare quelli con manuale privo di kill switch. Verificare chi può accedere.
2. Verificare Vercel Authentication con Standard Protection, senza confonderla con legacy preview-only; controllare pubblicamente che gli URL precedenti richiedano autenticazione. Verificare che il dominio Production resti associato alla release prevista.
3. Verificare eccezioni, shareable link, bypass/Trusted Sources e automazioni senza leggere/stampare segreti; controllare che non rendano accessibili i vecchi URL. Standard Protection limita gli accessi pubblici ma consente gli utenti Vercel autorizzati: non equivale a disabilitare il vecchio sender per il proprietario.
4. Se occorre rendere i vecchi deployment indisponibili anche agli autorizzati, approvare separatamente la loro eliminazione dopo aver predisposto un riferimento sicuro. Eliminarli impedisce Instant Rollback. Non eliminare nulla durante questa preparazione.
5. Approvare manifest/versione e configurazione OFF, eseguire build isolata; predisporre/rilasciare solo con nuova autorizzazione. Non pushare main accidentalmente: la Production osservata seguiva main. Migrazione già completata, nessuna nuova esecuzione SQL.
6. Dopo un deploy autorizzato verificare commit, flag effettivi, manuale sospeso e assenza invii; rimuovere soltanto il Cron Push con configurazione approvata, verificando allegati ancora `0 4 * * *`. Nessuno Schedule in questa fase.
7. Solo successivamente approvare un unico Schedule `*/15 * * * *`, path `/api/cron/push`, metodo GET e autenticazione esistente; nessun overlap col legacy. Hobby: jitter 15 minuti, 96 run/giorno, massimo 2.976/31 giorni prima delle altre run del team, quota 5.000; verificare quota residua e metadati release.
8. Approvare dry-run e poi pilota: un account, inizialmente un dispositivo, picco operativo massimo 20 dispositivo×reminder per finestra, non imposto dal codice. General resta OFF. Monitorare eventi attesi contro ledger e dispositivo: log aggregati non contano esattamente le perdite o la latenza, e accettazione provider non prova ricezione.
9. Arrestare per destinatario errato, duplicati/tardivi, perdite attese, saturazione o problemi lease/checkpoint; gap oltre 35 minuti perde soglie senza catch-up. Fermare solo il trigger Push, distribuire OFF/kill e attendere richieste pendenti. Conservare checkpoint/ledger/schema. Conservare una release CR-025 OFF come riferimento; non Instant Rollback indiscriminato a `5140ab1`, che ripristina codice/flag/Cron precedenti senza hardening.

Riferimenti operativi: [Deployment Protection](https://vercel.com/docs/deployment-protection), [gestione Cron legacy](https://vercel.com/docs/schedules/cron-jobs/manage-cron-jobs), [gestione deployment](https://vercel.com/docs/deployments/managing-deployments), [limiti Schedules](https://vercel.com/docs/schedules/limits).

**Giudizio:** codice e ottimizzazione completati; migrazione Production applicata/verificata su attestazione del responsabile. Pilota ancora NO-GO operativo finché la cadenza e l’attivazione dedicata non sono autorizzate/verificate. Il WAF legacy è attivo e validato; la rimozione del trigger Push è pronta soltanto nel checkout. Nessuna validazione del rilascio generale per 500 reminder simultanei con sender lento. Il solo deploy OFF richiede nuova autorizzazione e verifica della build candidata e delle protezioni, senza attivare il pilota.


## Preparazione finale deploy OFF — 16/12/2026

Modificati in questo passaggio soltanto `vercel.json` e questo report, entrambi compresi nel manifest di 22 file. Branch `codex/nami-automatic-reminders-release`, HEAD ancora `5140ab125bd7ac207a769f5efd382d4a7f731a37`; nessun commit, staging, push o deploy eseguito. Nessuna modifica a Vercel/Supabase/variabili/scheduling Production e nessuna richiesta a endpoint di invio.

Verifica dashboard in sola lettura: `NAMI_PUSH_ENABLED`, `NAMI_PUSH_SEND_ENABLED`, `NAMI_PUSH_AUTOMATIC_PILOT_ENABLED` esistono nello scope Production; valori mascherati non aperti. `NAMI_PUSH_KILL_SWITCH`, `NAMI_PUSH_AUTOMATIC_MODE`, `NAMI_PUSH_GENERAL_ENABLED`, `NAMI_PUSH_GENERAL_ROLLOUT_PERCENT`, `NAMI_PUSH_BOOKING_REMINDERS_ENABLED` non compaiono fra le variabili Push del progetto. La scheda Shared mostra **No shared variables linked**. VAPID, keyring/versione cifratura, origine, account pilota e `CRON_SECRET` presenti in Production: preservare integralmente senza recuperarne i valori.

Configurazione ancora da applicare con autorizzazione separata, esclusivamente Production e prima della build:

```text
NAMI_PUSH_ENABLED=false
NAMI_PUSH_SEND_ENABLED=false
NAMI_PUSH_KILL_SWITCH=true
NAMI_PUSH_AUTOMATIC_PILOT_ENABLED=false
NAMI_PUSH_AUTOMATIC_MODE=pilot
NAMI_PUSH_GENERAL_ENABLED=false
NAMI_PUSH_GENERAL_ROLLOUT_PERCENT=0
NAMI_PUSH_BOOKING_REMINDERS_ENABLED=false
```

Il WAF `NAMI - Block Legacy Manual Push` è stato ricontrollato nel dashboard: toggle ON, azione Deny, nessuna modifica in questa preparazione. Le evidenze di blocco GET su Production e vecchio deployment appartengono alla precedente attivazione autorizzata. Non riaprire o disattivare la regola per collaudare il nuovo codice.

Verifica locale aggiuntiva con esattamente i flag OFF richiesti, credenziali crittografiche solo sintetiche e database/sender intercettati: **11 controlli PASS, zero letture/scritture database, zero invii, zero callback manuali accodate**. Scheduler normale/dry-run e delivery sono bloccati, manuale GET/POST restituisce 503, sender differito `suspended`, config automatica non disponibile; verificati anche i gate pilota/ENABLED/SEND indipendenti. Nessuna connessione reale. Il kill switch ferma il nuovo codice prima del database; i gate OFF forniscono ulteriori blocchi. Non è un arresto retroattivo di richieste già partite da altri processi.

La build isolata PASS della candidata applicativa resta pertinente: nessun sorgente applicativo/schema/test cambiato dopo quel build. In questa fase la sola configurazione di deploy è stata ridotta al Cron allegati; JSON e diff verificati. Non rieseguire la migrazione SQL già applicata/verificata. Nessun benchmark pesante necessario.

### Sequenza autorizzativa e verifica senza endpoint di invio

1. Con nuova autorizzazione per il commit, aggiungere esclusivamente i 22 percorsi del manifest; verificare il diff staged, assenza file estranei e corrispondenza delle nuove dipendenze non tracciate. Non usare staging indiscriminato. Registrare SHA completo del commit dopo la creazione, non usare l'attuale HEAD come SHA della candidata.
2. Prima di qualunque push che possa avviare build automatiche, ottenere l'autorizzazione Production e applicare le otto variabili OFF nello scope corretto. Preservare gli altri valori. Le variabili non aggiornano deployment/processi esistenti: verificare la configurazione del nuovo build; non promuovere un vecchio artefatto costruito con valori precedenti.
3. Con autorizzazione al deploy, utilizzare un solo canale di rilascio del commit verificato, evitando un secondo deploy manuale sovrapposto al deploy Git. Non creare Schedule. Il deploy applica la rimozione del solo Cron Push; il Cron allegati deve restare attivo.
4. Controllo post-deploy esclusivamente in lettura: confermare nel dashboard dominio/commit/deployment ID/stato Ready e configurazione del build; eseguire GET HTTP senza cookie e senza JavaScript solo su `/`, `/manifest.webmanifest` e asset statici. Non chiamare `/api/cron/push`, `/api/push-pilot`, endpoint di test o dry-run. Verificare in dashboard WAF ON/Deny e inventario trigger (solo allegati), più log successivi al passaggio senza nuovi invii applicativi. I contatori WAF possono includere tentativi esterni e non dimostrano invii.
5. Registrare in una nota di rilascio SHA completo, deployment ID immutabile, URL/alias, data UTC, stato Ready, le otto impostazioni OFF non segrete, WAF attivo e inventario Cron. Questa nuova release CR-025 OFF, dopo verifica, diventa il riferimento sicuro di rollback. Nessun ID nuovo può essere indicato prima del deploy.
6. Arrestare in caso di manifest inatteso, scope/flag errati, WAF non attivo, build/deploy non corrispondente al commit, errori applicativi, nuovi invii o Cron allegati alterato. Non procedere all'attivazione. Conservare schema/ledger/checkpoint. Per i rilasci successivi ripristinare la release CR-025 OFF verificata e ricontrollare flag e trigger ripristinati; nessun rollback indiscriminato al deployment originale `5140ab1` che contiene il sender manuale senza kill switch. Al primo rilascio, finché non esiste il nuovo riferimento OFF, qualsiasi ritorno al vecchio codice è una decisione separata: WAF deve restare attivo e i suoi gate automatici devono essere resi sicuri prima di ricostruirlo/promuoverlo.

### Effetti applicativi presenti anche con Push OFF

I flag Push non sospendono UI e preferenze: attività OFF per default in assenza di record, GET preferenze senza upsert, PATCH parziale/rigoroso, salvataggio disabilitato fino al caricamento, descrizioni aggiornate. Le preferenze esistenti restano rispettate. Anche il fallback dei promemoria interni passa ad attività OFF: il centro notifiche interno è distinto dal Web Push e può continuare a funzionare. Questi effetti fanno parte della CR-025 e vanno accettati nel primo deploy; nessun test post-deploy deve generare nuove notifiche per provare gli invii.

**GO limitato al primo deployment OFF con i valori sopra effettivi nel nuovo build, previa autorizzazione separata. Nessun GO per attivazione pilota, Schedule o generale.**
