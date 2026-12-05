# MeSQL Lab Console

**MeSQL Lab Console** è un laboratorio SQL didattico, offline e utilizzabile nel browser. Permette di esercitarsi con numerose funzionalità in stile MySQL senza installare né configurare MySQL: il database viene eseguito localmente tramite SQLite/WebAssembly.

> È un ambiente per apprendimento e sperimentazione: non è un server MySQL e non offre connessioni a pagine web dinamiche o a database remoti.

## Avvio

Apri `index.html` con un browser moderno. Non occorre installare MySQL, un server di database o strumenti aggiuntivi: i file necessari all'applicazione sono inclusi nel repository.

## Funzionalità

### Editor SQL

- Evidenziazione della sintassi SQL/MySQL.
- Completamento automatico per parole chiave SQL, tabelle, colonne e variabili di sessione.
- Esecuzione dello script completo o del solo testo selezionato.
- Scorciatoia `Ctrl + Invio` (o `Cmd + Invio` su macOS).
- Caricamento e salvataggio di script `.sql`.
- Cronologia locale delle ultime 40 query eseguite.
- Inserimento rapido di nomi di tabelle, colonne e variabili dalla sidebar.

### Database e schemi

- Creazione, selezione, rinomina ed eliminazione di database in memoria.
- Importazione ed esportazione di database `.sqlite`, `.sqlite3` e `.db`.
- Supporto ai comandi `CREATE DATABASE`, `CREATE SCHEMA`, `USE` e `DROP DATABASE`.
- Sidebar con tabelle, viste, colonne, tipi e vincoli.
- Ispezione rapida delle definizioni SQL degli oggetti.

### SQL in stile MySQL

L'applicazione traduce e gestisce un insieme di costrutti MySQL sopra SQLite, tra cui:

- DDL/DML per tabelle e viste;
- `AUTO_INCREMENT`, `ENUM`, `PRIMARY KEY`, `FOREIGN KEY`, `UNIQUE` e indici;
- `INSERT IGNORE` e `ON DUPLICATE KEY UPDATE`;
- `ALTER TABLE`, `RENAME TABLE` e alcune operazioni `MODIFY`/`CHANGE`;
- `UPDATE ... JOIN` e `TOP(n)`;
- comandi di ispezione come `SHOW DATABASES`, `SHOW TABLES`, `SHOW CREATE`, `DESCRIBE` e `SHOW INDEX`;
- adattamenti di funzioni comuni, tra cui `CONCAT`, `IF`, `IFNULL`, `NOW`, `DATE_FORMAT`, `DATEDIFF`, `DATE_ADD` e `DATE_SUB`.

La compatibilità è parziale e didattica: non tutti i comandi e i comportamenti di MySQL sono implementati. Per le differenze e i limiti vedere [Limitazioni](#limitazioni).

### Variabili di sessione

Sono disponibili variabili MySQL `@nome`, visualizzabili e azzerabili dalla sidebar, oltre a forme come `SET`, assegnazione in `SELECT` e `SELECT ... INTO`.

```sql
SET @soglia = 8;
SELECT @media := ROUND(AVG(voto), 2) FROM voti;
```

### Procedure, funzioni e trigger

Il motore procedurale dell'applicazione supporta costrutti selezionati, tra cui:

- `CREATE PROCEDURE` e `CALL`, con parametri `IN`, `OUT` e `INOUT`;
- `CREATE FUNCTION` come funzione definita dall'utente (UDF);
- trigger `BEFORE`/`AFTER` per `INSERT`, `UPDATE` e `DELETE`, con riferimenti `NEW` e `OLD`;
- blocchi di controllo `IF`, `CASE`, `WHILE`, `REPEAT` e `LOOP`;
- variabili locali, cursori e handler in scenari supportati;
- direttive `DELIMITER` per separare definizioni procedurali.

Esempio:

```sql
DELIMITER //

CREATE PROCEDURE mostra_studenti()
BEGIN
  SELECT * FROM studenti;
END //

DELIMITER ;

CALL mostra_studenti();
```

### Dataset didattici

Sono inclusi quattro esempi precaricati con dati e query iniziali:

- **Scuola** — studenti e voti;
- **E-Commerce** — clienti, prodotti, ordini e dettagli degli ordini;
- **Azienda** — dipartimenti, dipendenti e responsabili;
- **Biblioteca** — libri, utenti e prestiti.

### Diagramma relazionale

La scheda **Schema Relazionale** visualizza tabelle e relazioni rilevate dalle chiavi esterne. Il diagramma consente di:

- spostare le tabelle e disporle automaticamente in base alle relazioni;
- effettuare zoom e panoramica;
- mostrare o nascondere tipi, nullabilità, vincoli UNIQUE e indici;
- scegliere tra 10 palette e diversi stili di griglia;
- esportare lo schema come immagine `.svg` o `.png`.

### Dati e sessione nel browser

- Salvataggio e ripristino facoltativi della sessione tramite IndexedDB, inclusi database, variabili, routine, layout e contenuto dell'editor.
- Preferenze, temi, layout e cronologia conservati localmente nel browser.
- Dump `.sql` del database attivo con schema e dati.
- Esportazione dei risultati in CSV, JSON o XML.
- Avviso alla chiusura o al ricaricamento della pagina per ridurre il rischio di perdere modifiche non salvate.

La persistenza dipende dai dati locali del browser: esporta i database o salva la sessione per conservarli.

### Interfaccia

- Temi selezionabili, compresa la modalità di sistema.
- Sidebar collassabile e ridimensionabile.
- Pannelli dell'editor e dei risultati ridimensionabili.
- Risultati tabellari con messaggi, errori e tempi di esecuzione.

## Esempio rapido

```sql
CREATE TABLE studenti (
  id INT AUTO_INCREMENT PRIMARY KEY,
  matricola VARCHAR(10) UNIQUE,
  nome VARCHAR(50) NOT NULL,
  cognome VARCHAR(50) NOT NULL
);

INSERT INTO studenti (matricola, nome, cognome) VALUES
  ('MAT001', 'Luca', 'Bianchi'),
  ('MAT002', 'Giulia', 'Verdi');

SELECT * FROM studenti;
```

Premi **Esegui SQL** o `Ctrl + Invio` per eseguire il codice.

## Struttura del repository

```text
.
├── index.html               # Interfaccia dell'applicazione
├── style.css                # Stili e temi
├── app.js                   # Motore applicativo, SQL e gestione database
├── datasets.js              # Dataset didattici precaricati
├── editor-enhancements.js   # Evidenziazione e completamento SQL
├── routines-engine.js       # Procedure, funzioni e trigger
└── sql-asm.js               # Motore SQLite/WebAssembly incluso
```

## Limitazioni

MeSQL Lab Console è progettata per esercitazioni locali. Non sostituisce MySQL e non va usata come server di produzione. La sintassi MySQL viene tradotta o emulata in SQLite, quindi possono esserci differenze in funzionalità, tipi, funzioni, vincoli, transazioni e risultati. I costrutti procedurali e la compatibilità SQL sono limitati a quanto implementato nell'applicazione.

I database in memoria e gli script non salvati possono andare persi quando si chiude o si ricarica la pagina. Usa l'esportazione del database o il salvataggio della sessione per conservarli.

## Screenshot

Al momento non sono stati acquisiti screenshot per questo README. Eventuali immagini documentative dovranno essere aggiunte al repository, ad esempio in `docs/screenshots/`, e referenziate da un percorso relativo; non usare immagini ospitate su servizi esterni.

## Realizzazione con strumenti AI

Il codice e la documentazione del progetto sono stati realizzati con il supporto di strumenti di intelligenza artificiale. Gli interventi manuali sono consistiti esclusivamente nell'applicazione di patch e nell'esecuzione dei test; la stesura non è stata manuale.
