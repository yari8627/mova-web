# Rilascio temporaneo della pagina runtime — 4 dicembre 2026

## Candidato isolato

Branch `codex/nami-runtime-diagnostic-dec04`, basato su `25c5f0c` (anche HEAD main remoto verificato). Recupero selettivo dei cinque file diagnostici e dei test da `3e83edc`, con sola revisione della deadline e delle date dei test. Nessun recupero dell'intero branch precedente. Il lavoro promemoria `8ac550c`/`39691f4` rimane sul branch precedente; i suoi schemi, SQL, Cron e funzionalità non sono nel candidato.

Il candidato non modifica il pilota, VAPID, Service Worker, Prisma schema, client Prisma, Gmail, Google Login o recupero password. La modifica preesistente a `.gitignore`, `.vercel`, `.env.local` e i due documenti non tracciati sono esclusi dal commit. Non è stato eseguito alcun push, deploy, comando `vercel env run` o query Production. La versione effettivamente assegnata al dominio deve essere ricontrollata tramite i metadati Vercel prima di un futuro rilascio; il controllo remoto Git non sostituisce quel controllo. In questo turno non è stato controllato il browser dell'utente.

## Accesso e dati restituiti

Pagina `/internal/runtime-role`; pulsante **Esegui verifica database**; POST fisso `/api/internal/runtime-role`. La pagina server autentica il pilota nella sessione NAMI preesistente. Solo il gesto dell'utente effettua la verifica ai cataloghi. L'API riautentica autonomamente e verifica origine HTTPS canonica, metadata same-origin, assenza di body/query. Non accetta SQL o destinatari dal client.

Usa il singleton `lib/prisma.ts` del runtime Vercel: nessuna lettura, copia o esportazione di DATABASE_URL. Le normali operazioni server di autenticazione leggono il cookie HttpOnly per confrontare l'hash della sessione; l'operatore e Codex non estraggono cookie o token. Query fisse in transazione READ ONLY, statement timeout 3 secondi, transazione 5 secondi, rollback forzato anche al successo. Nessun DDL/DML, log di risultati/errori grezzi, persistenza o lettura di contenuti utente.

La pagina mostra soltanto current_user, session_user, BYPASSRLS e classificazione dei privilegi/ownership. `COMPATIBLE_PRE_MIGRATION` verifica ownership, SELECT/REFERENCES di User/AuthSession e CREATE schema, con tre tabelle Push assenti. Non certifica grant di oggetti ancora da creare. `COMPATIBLE_EXISTING_PUSH` verifica ownership/CRUD/RLS delle tre tabelle Push presenti. Schemi parziali, owner diverso, grant insufficienti e FORCE RLS incompatibile restituiscono BLOCKED. Non certifica gli ACL di tutti gli altri ruoli: questi restano oggetto del preflight mirato della migrazione.

## Scadenza e configurazione minima

Ora UTC verificata durante preparazione: `2026-12-04T00:05:23Z` (01:05:23 italiane).
**Deadline assoluta nel codice: `2026-12-05T00:00:00.000Z`, cioè 5 dicembre ore 01:00 Europe/Rome.** È un tetto entro circa 24 ore dalla preparazione per consentire la revisione, non una finestra di accesso di 24 ore. Dopo la deadline anche vecchi deployment negano nuove richieste; variabili non possono estenderla. Se il rilascio arriva oltre il tetto, fermarsi: non cambiare la deadline senza nuova revisione locale.

Tre sole variabili server-side Vercel Production, non NEXT_PUBLIC:

| Nome | Iniziale disabilitato | Attivazione autorizzata |
| --- | --- | --- |
| NAMI_RUNTIME_ATTESTATION_ENABLED | `false` | `true` |
| NAMI_RUNTIME_ATTESTATION_USER_ID | assente | ID interno esatto e verificato del pilota, configurato riservatamente |
| NAMI_RUNTIME_ATTESTATION_UNTIL | `1970-01-01T00:00:00.000Z` | timestamp UTC esplicito, non oltre 15 minuti da ora né oltre deadline assoluta |

Il gate richiede inoltre `VERCEL_ENV=production` fornita dalla piattaforma. Non occorre un Secret aggiuntivo. L'ID non è inventato né incluso nel repository: deve corrispondere al pilota già autorizzato; non usare un indirizzo email. Nessuna variabile è stata configurata in questa fase.

## Unico percorso dopo nuova autorizzazione

1. Verificare metadata Production effettiva e compatibilità della baseline. Completare eventuale autenticazione/2FA Vercel prima di iniziare la finestra; non usare il browser dell'utente o recuperare cookie.
2. Pubblicare il solo candidato diagnostico con gate false, identità assente e UNTIL scaduto; verificare Ready e pagina/API inaccessibili. Nessuna migrazione o release promemoria.
3. Quando l'utente è pronto, configurare riservatamente l'ID pilota già verificato, scegliere UNTIL entro 15 minuti/deadline assoluta e abilitare il gate. Ridistribuire lo stesso candidato: gli aggiornamenti env non modificano vecchi deployment. Il tempo di build consuma la finestra; se scade non estenderla automaticamente.
4. **Operazione dell'utente:** nella propria sessione NAMI autenticata aprire `https://mova-web-flax.vercel.app/internal/runtime-role` e premere **Esegui verifica database**. Nessuna console, cookie, password o DATABASE_URL da fornire. Leggere le quattro informazioni mostrate. 404/403/errore neutro non costituiscono attestazione.
5. Dopo l'esito, spegnere il gate e preparare un commit di rimozione della pagina, panel, API, `lib/runtime-attestation.ts` e `scripts/runtime-role.test.cjs` (oppure revert del commit diagnostico, preservando eventuali modifiche successive). Conservare solo il report se utile. Rimuovere le tre variabili e pubblicare il candidato pulito con autorizzazione.
6. Verificare pagina 404, API GET/POST 404, Ready e dominio aggiornato. Proteggere/rimuovere gli eventuali vecchi deployment diagnostici oppure verificarne la scadenza effettiva: la sola rimozione delle variabili non li spegne. Dopo UNTIL/deadline non possono ricevere nuove verifiche. Una query già in corso è limitata dal timeout, non annullabile retroattivamente.

Il pulsante non è globalmente monouso: il solo pilota può ripetere la verifica entro la finestra. Un risultato già mostrato può restare nella memoria della pagina aperta; non viene salvato dal server o in localStorage. Ruolo Production NON ATTESTATO fino all'esecuzione reale da parte dell'utente.

## Validazione

Test mirati su gate, sessione pilota, origine, input SQL rifiutato, READ ONLY/rollback, deadline assoluta anche su istanza calda, timeout, riepilogo privilegi, pagina protetta e pulsante esplicito. 19/19 test PASS; typecheck separato e build Next PASS. Nessuna suite Push/PostgreSQL ripetuta.

## Attestazione e chiusura — 4 dicembre 2026

L’utente ha eseguito personalmente la verifica nel runtime Production del commit 0d7176c, prima della scadenza delle 08:09:30 Europe/Rome: current_user=postgres, session_user=postgres, BYPASSRLS=true, COMPATIBLE_PRE_MIGRATION. Questo attesta l’ownership/privilegi della baseline prevista, non i grant delle nuove tabelle ancora assenti. Nessuna query diagnostica eseguita autonomamente dall’agente.

Rimozione autorizzata di pagina, panel, API, helper e test diagnostici. Le istruzioni precedenti sono storico e non autorizzano riattivazioni. I deployment recenti conservano UNTIL non oltre 2026-12-04T07:09:30Z; tutti i precedenti deployment di questa serie sono disabilitati o scaduti. Occorre verificare i 404 e rimuovere le tre variabili prima di chiudere il rilascio. Nessuna migrazione o release promemoria.
