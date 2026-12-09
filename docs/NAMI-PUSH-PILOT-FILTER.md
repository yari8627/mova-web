# Primo promemoria automatico — filtro pilota locale

Baseline applicativa: `946fe67`. Nessuna modifica Production, variabile Vercel, dato, subscription o chiave; nessun invio o deploy eseguito.

## Configurazione

- Nuova variabile server-only: `NAMI_PUSH_AUTOMATIC_PILOT_ENABLED=false`. Assente, falsa o diversa dalla stringa `true` blocca ogni invio automatico prima di creare il job.
- Identità riutilizzata: `NAMI_PUSH_PILOT_USER_ID`, già verificata e configurata per il test Push. Nessun identificativo personale nel codice o nel report. Assente/vuota/malformata blocca gli invii; se non corrisponde ad alcun utente, la selezione non produce destinatari.
- `NAMI_PUSH_SEND_ENABLED=false` resta obbligatorio per la preparazione. Nessuna variabile è stata modificata in questa attività.

Non esiste un fallback globale: spegnere il gate pilota **ferma** gli invii automatici e non amplia i destinatari. Un rilascio globale richiederà una modifica esplicita e separatamente autorizzata del codice. Il pilota manuale `/api/push-pilot` è indipendente e invariato.

## Confini del filtro

Il gate e l'identità vengono validati prima della creazione del job; lease dedicato `reminders-pilot-v1`, senza riutilizzare il cursore globale preesistente. Selezione esatta `User.id=pilot`, con filtro `userId=pilot` anche sulle subscription annidate. Nessun job di invio/claim viene creato per altri utenti. Pulizia scadenze e ledger circoscritta al pilota. Rimangono claim univoci, deduplicazione, controllo sessioni, preferenze, appartenenza ai viaggi e retry già implementati.

Il controllo del destinatario viene ripetuto dopo la selezione e prima di `deliverPush`; il livello di consegna verifica nuovamente il pilota prima di decifrare/creare claim e subito prima del trasporto. Dati inattesi di un altro utente vengono rifiutati. Le subscription e preferenze non cambiano. Il limite è all'account, quindi comprende i suoi dispositivi registrati: non equivale a selezionare un singolo dispositivo.

## Collaudo senza invio

Riutilizzato il Cron esistente e la sua autenticazione `CRON_SECRET`:

`GET /api/cron/push?dryRun=true`

Con configurazione Push valida, gate pilota true e SEND false, il dry-run usa la data corrente e le normali regole di idoneità/deduplicazione; legge solo i viaggi/dispositivi del pilota e restituisce conteggi `eligible`, `scanned`, `skipped`, `attempted=0`, `limited`. Nessun lease/job, cleanup, claim, aggiornamento cursore o trasporto. Non accetta ID utenti, date simulate o SQL dalla richiesta. Non inviare il Cron Secret in chat o tramite URL: usare l'header Authorization nel percorso operativo autorizzato.

Un risultato `eligible=0` non autorizza un invio e non viene aggirato cambiando la data del server: aspettare un evento reale idoneo. Nessun evento artificiale viene creato. Il dry-run è una fotografia, non prenota l'invio; preferenze, evento, sessione e destinatario vengono ricontrollati nell'esecuzione reale.

## Passi successivi, tutti da autorizzare

1. Pubblicare il solo candidato con SEND false e gate pilota inizialmente OFF.
2. Preservare l'ID pilota esistente; attivare esplicitamente solo il gate pilota e ridistribuire, lasciando SEND false.
3. Eseguire il dry-run autenticato e verificare almeno un evento idoneo del pilota. Se assente, attendere un evento reale senza modificare dati Production.
4. Solo con successiva autorizzazione, abilitare SEND per il primo Cron reale: questo codice consente destinatari esclusivamente del pilota. Poi riportare SEND false se il collaudo va chiuso. Nessun passaggio abilita automaticamente l'invio globale.

Validazione locale: test selezione esatta/pilot-only, subscription estranee, gate OFF, identità mancante/malformata, SEND OFF, dry-run senza scritture, autenticazione Cron, deduplicazione/retry e regressione del test Push funzionante. Nessun accesso a Gmail, database Production o Secret durante i test.

Esito: 74/74 test PASS, typecheck PASS, build Next PASS. Nessun push/deploy/modifica env/invio eseguito.
