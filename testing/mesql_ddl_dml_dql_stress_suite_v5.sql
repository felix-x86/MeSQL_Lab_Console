-- ============================================================================
-- MESQL LAB — SUITE DIDATTICA 5ª INFORMATICA (SCHEMA, DATI E SELECT COMPLESSE)
-- ============================================================================
-- Caratteristiche:
-- 1. Ogni volta che premi "Esegui SQL" (Play), viene registrata una nuova
--    iterazione (`play_id` progressivo: 1, 2, 3...) mantenendo lo storico.
-- 2. Crea uno schema relazionale completo (Studenti, Docenti, Corsi, Moduli,
--    Iscrizioni, Aziende, Stage PCTO) e lo popola con dati realistici.
-- 3. Esegue 12 test su query SELECT avanzate da programma di 5ª superiore.
-- 4. Mostra in output:
--    - Storico di tutte le iterazioni di Play eseguite;
--    - Dettaglio di ogni singolo test del Play corrente (Atteso vs Ottenuto);
--    - Riepilogo finale con conteggio PASS / FAIL e percentuale di successo.
-- ============================================================================

CREATE DATABASE IF NOT EXISTS quinta_it_lab;
USE quinta_it_lab;

-- ============================================================================
-- SEZIONE 0: TABELLE PERSISTENTI PER STORICO "PLAY" E REPORT TEST
-- ============================================================================
CREATE TABLE IF NOT EXISTS _lab_esecuzioni (
    play_id INT AUTO_INCREMENT PRIMARY KEY,
    avviato_il DATETIME DEFAULT CURRENT_TIMESTAMP,
    completato_il DATETIME NULL,
    totale_test INT DEFAULT 0,
    test_superati INT DEFAULT 0,
    test_falliti INT DEFAULT 0,
    esito_globale VARCHAR(30) DEFAULT 'IN CORSO'
);

CREATE TABLE IF NOT EXISTS _lab_risultati_test (
    id INT AUTO_INCREMENT PRIMARY KEY,
    play_id INT NOT NULL,
    seq INT NOT NULL,
    codice VARCHAR(10) NOT NULL,
    argomento VARCHAR(55) NOT NULL,
    descrizione VARCHAR(150) NOT NULL,
    esito VARCHAR(10) NOT NULL,
    valore_atteso VARCHAR(120),
    valore_ottenuto VARCHAR(120),
    note_didattiche VARCHAR(255),
    FOREIGN KEY (play_id) REFERENCES _lab_esecuzioni(play_id) ON DELETE CASCADE
);

-- Registra la nuova iterazione di Play con ID progressivo
INSERT INTO _lab_esecuzioni (esito_globale) VALUES ('IN ESECUZIONE');
SET @play_id = LAST_INSERT_ID();
SET @seq_test = 0;

-- ============================================================================
-- SEZIONE 1: RESET PULITO DELLE TABELLE DEL DOMINIO DIDATTICO
-- ============================================================================
DROP PROCEDURE IF EXISTS sp_verifica_test;
DROP VIEW IF EXISTS vw_carriera_studenti;

DROP TABLE IF EXISTS stage_pcto;
DROP TABLE IF EXISTS aziende;
DROP TABLE IF EXISTS iscrizioni;
DROP TABLE IF EXISTS moduli;
DROP TABLE IF EXISTS corsi;
DROP TABLE IF EXISTS studenti;
DROP TABLE IF EXISTS docenti;

-- ============================================================================
-- SEZIONE 2: STORED PROCEDURE DI ASSERZIONE E REGISTRAZIONE RISULTATI
-- ============================================================================
DELIMITER //

CREATE PROCEDURE sp_verifica_test(
    IN p_codice VARCHAR(10),
    IN p_argomento VARCHAR(55),
    IN p_descrizione VARCHAR(150),
    IN p_atteso VARCHAR(120),
    IN p_ottenuto VARCHAR(120),
    IN p_note VARCHAR(255)
)
BEGIN
    DECLARE v_esito VARCHAR(10);
    SET @seq_test = @seq_test + 1;

    IF IFNULL(p_atteso, '<NULL>') = IFNULL(p_ottenuto, '<NULL>') THEN
        SET v_esito = 'PASS';
    ELSE
        SET v_esito = 'FAIL';
    END IF;

    INSERT INTO _lab_risultati_test (
        play_id, seq, codice, argomento, descrizione,
        esito, valore_atteso, valore_ottenuto, note_didattiche
    ) VALUES (
        @play_id, @seq_test, p_codice, p_argomento, p_descrizione,
        v_esito, IFNULL(p_atteso, 'NULL'), IFNULL(p_ottenuto, 'NULL'), p_note
    );
END //

DELIMITER ;

-- ============================================================================
-- SEZIONE 3: CREAZIONE SCHEMA RELATIONAL (DDL: PK, FK, UNIQUE, CHECK, ENUM)
-- ============================================================================
CREATE TABLE docenti (
    docente_id INT AUTO_INCREMENT PRIMARY KEY,
    cognome VARCHAR(50) NOT NULL,
    nome VARCHAR(50) NOT NULL,
    dipartimento ENUM('INFORMATICA', 'SISTEMI_RETI', 'TPSIT', 'MATEMATICA') NOT NULL,
    coordinatore_id INT NULL,
    CONSTRAINT fk_docente_coord
        FOREIGN KEY (coordinatore_id) REFERENCES docenti(docente_id)
        ON DELETE SET NULL
);

CREATE TABLE studenti (
    studente_id INT AUTO_INCREMENT PRIMARY KEY,
    matricola VARCHAR(12) NOT NULL UNIQUE,
    cognome VARCHAR(50) NOT NULL,
    nome VARCHAR(50) NOT NULL,
    classe VARCHAR(5) NOT NULL,
    data_nascita DATE NOT NULL,
    citta VARCHAR(50) NOT NULL,
    credito_scolastico INT NOT NULL DEFAULT 10 CHECK (credito_scolastico BETWEEN 7 AND 15)
);

CREATE TABLE corsi (
    corso_id INT AUTO_INCREMENT PRIMARY KEY,
    codice_corso VARCHAR(12) NOT NULL UNIQUE,
    titolo VARCHAR(100) NOT NULL,
    area ENUM('DATABASE', 'WEB_DEV', 'CYBERSECURITY', 'AI_DATA') NOT NULL,
    ore_totali INT NOT NULL CHECK (ore_totali > 0),
    docente_id INT NOT NULL,
    INDEX idx_corsi_area (area),
    CONSTRAINT fk_corsi_docente
        FOREIGN KEY (docente_id) REFERENCES docenti(docente_id)
        ON DELETE RESTRICT
);

CREATE TABLE moduli (
    modulo_id INT AUTO_INCREMENT PRIMARY KEY,
    corso_id INT NOT NULL,
    numero_modulo INT NOT NULL,
    argomento_modulo VARCHAR(100) NOT NULL,
    ore_modulo INT NOT NULL,
    UNIQUE (corso_id, numero_modulo),
    CONSTRAINT fk_moduli_corso
        FOREIGN KEY (corso_id) REFERENCES corsi(corso_id)
        ON DELETE CASCADE
);

-- Tabella associativa N:M con Chiave Primaria Composta
CREATE TABLE iscrizioni (
    studente_id INT NOT NULL,
    corso_id INT NOT NULL,
    data_iscrizione DATE NOT NULL,
    voto_finale DECIMAL(4,2) NULL CHECK (voto_finale BETWEEN 1.00 AND 10.00),
    stato ENUM('FREQUENTANTE', 'SUPERATO', 'RITIRATO') NOT NULL DEFAULT 'FREQUENTANTE',
    PRIMARY KEY (studente_id, corso_id),
    CONSTRAINT fk_iscr_studente
        FOREIGN KEY (studente_id) REFERENCES studenti(studente_id)
        ON DELETE CASCADE,
    CONSTRAINT fk_iscr_corso
        FOREIGN KEY (corso_id) REFERENCES corsi(corso_id)
        ON DELETE CASCADE
);

CREATE TABLE aziende (
    azienda_id INT AUTO_INCREMENT PRIMARY KEY,
    ragione_sociale VARCHAR(100) NOT NULL UNIQUE,
    settore VARCHAR(60) NOT NULL,
    citta VARCHAR(50) NOT NULL
);

CREATE TABLE stage_pcto (
    stage_id INT AUTO_INCREMENT PRIMARY KEY,
    studente_id INT NOT NULL,
    azienda_id INT NOT NULL,
    data_inizio DATE NOT NULL,
    data_fine DATE NOT NULL,
    ore_svolte INT NOT NULL CHECK (ore_svolte >= 0),
    valutazione_tutor INT NULL CHECK (valutazione_tutor BETWEEN 1 AND 10),
    CONSTRAINT fk_stage_studente
        FOREIGN KEY (studente_id) REFERENCES studenti(studente_id)
        ON DELETE CASCADE,
    CONSTRAINT fk_stage_azienda
        FOREIGN KEY (azienda_id) REFERENCES aziende(azienda_id)
        ON DELETE RESTRICT
);

-- ============================================================================
-- SEZIONE 4: POPOLAMENTO DATI (DML)
-- ============================================================================
INSERT INTO docenti (docente_id, cognome, nome, dipartimento, coordinatore_id) VALUES
    (1, 'Moretti',   'Alessandro', 'INFORMATICA',  NULL), -- Coordinatore
    (2, 'Rinaldi',   'Chiara',     'INFORMATICA',  1),
    (3, 'Galli',     'Lorenzo',    'SISTEMI_RETI', 1),
    (4, 'Ferretti',  'Silvia',     'TPSIT',        1),
    (5, 'Conti',     'Matteo',     'MATEMATICA',   NULL);

INSERT INTO studenti (studente_id, matricola, cognome, nome, classe, data_nascita, citta, credito_scolastico) VALUES
    (101, '5A-001', 'Bianchi',   'Giulia',   '5A', '2007-03-14', 'Milano',  15),
    (102, '5A-002', 'Rossi',     'Luca',     '5A', '2007-07-22', 'Monza',   13),
    (103, '5A-003', 'Verdi',     'Sofia',    '5A', '2007-11-05', 'Milano',  14),
    (104, '5B-001', 'Esposito',  'Marco',    '5B', '2007-01-30', 'Bergamo', 11),
    (105, '5B-002', 'Colombo',   'Elena',    '5B', '2007-09-18', 'Milano',  15),
    (106, '5B-003', 'Romano',    'Davide',   '5B', '2007-05-12', 'Como',    10),
    (107, '5C-001', 'Ricci',     'Martina',  '5C', '2007-12-01', 'Monza',   12),
    (108, '5C-002', 'Marino',    'Andrea',   '5C', '2007-04-09', 'Pavia',    9);

INSERT INTO corsi (corso_id, codice_corso, titolo, area, ore_totali, docente_id) VALUES
    (10, 'DB-501',  'Progettazione Basi di Dati e SQL Avanzato', 'DATABASE',      60, 1),
    (11, 'DB-502',  'Amministrazione DBMS, Indici e Transazioni', 'DATABASE',      40, 2),
    (12, 'WEB-501', 'Architetture Web RESTful e Backend',         'WEB_DEV',       50, 4),
    (13, 'SEC-501', 'Sicurezza delle Reti e Crittografia',        'CYBERSECURITY', 45, 3),
    (14, 'AI-501',  'Fondamenti di Machine Learning',             'AI_DATA',       30, 5);

INSERT INTO moduli (corso_id, numero_modulo, argomento_modulo, ore_modulo) VALUES
    (10, 1, 'Modello E-R e Normalizzazione (1NF, 2NF, 3NF)', 25),
    (10, 2, 'Algebra Relazionale, JOIN, Subquery e CTE',     35),
    (11, 1, 'Ottimizzazione Query e B-Tree Index',           20),
    (11, 2, 'Proprietà ACID, Locking e Concorrenza',         20),
    (12, 1, 'API REST, JSON e Autenticazione JWT',           50),
    (13, 1, 'Firewall, VPN, TLS e PKI',                      45);

-- Nota: Giulia (101) ed Elena (105) seguono ENTRAMBI i corsi dell'area DATABASE (10 e 11)
-- Andrea (108) non ha nessuna iscrizione (utile per test LEFT JOIN / NOT EXISTS)
INSERT INTO iscrizioni (studente_id, corso_id, data_iscrizione, voto_finale, stato) VALUES
    (101, 10, '2026-09-15', 9.50, 'SUPERATO'),
    (101, 11, '2026-09-16', 9.00, 'SUPERATO'),
    (101, 12, '2026-09-20', 8.75, 'SUPERATO'),
    (102, 10, '2026-09-15', 7.50, 'SUPERATO'),
    (102, 13, '2026-09-22', 8.00, 'SUPERATO'),
    (103, 11, '2026-09-18', 8.50, 'SUPERATO'),
    (103, 12, '2026-09-20', 9.00, 'SUPERATO'),
    (104, 10, '2026-09-17', 6.00, 'SUPERATO'),
    (104, 13, '2026-09-25', NULL, 'RITIRATO'),
    (105, 10, '2026-09-15', 9.25, 'SUPERATO'),
    (105, 11, '2026-09-16', 9.75, 'SUPERATO'),
    (105, 14, '2026-10-01', 9.00, 'SUPERATO'),
    (106, 12, '2026-09-21', 6.50, 'SUPERATO'),
    (107, 13, '2026-09-23', NULL, 'FREQUENTANTE');

INSERT INTO aziende (azienda_id, ragione_sociale, settore, citta) VALUES
    (1, 'DataCore S.p.A.',      'Data Engineering & Cloud', 'Milano'),
    (2, 'CyberShield S.r.l.',   'Cybersecurity',            'Milano'),
    (3, 'WebForge Italia',      'Sviluppo Software',        'Monza'),
    (4, 'NetPulse Solutions',   'Infrastrutture di Rete',   'Bergamo');

INSERT INTO stage_pcto (studente_id, azienda_id, data_inizio, data_fine, ore_svolte, valutazione_tutor) VALUES
    (101, 1, '2026-06-01', '2026-06-30', 160, 10),
    (102, 2, '2026-06-01', '2026-06-25', 140, 8),
    (103, 3, '2026-06-05', '2026-07-04', 150, 9),
    (104, 4, '2026-06-10', '2026-06-28', 110, 7),
    (105, 1, '2026-06-01', '2026-07-05', 180, 10);

-- Creazione Vista riepilogativa della carriera dello studente
CREATE VIEW vw_carriera_studenti AS
SELECT
    s.studente_id,
    s.matricola,
    CONCAT(s.cognome, ' ', s.nome) AS nominativo,
    s.classe,
    s.credito_scolastico,
    COUNT(i.corso_id) AS corsi_iscritti,
    SUM(CASE WHEN i.stato = 'SUPERATO' THEN 1 ELSE 0 END) AS corsi_superati,
    ROUND(AVG(CASE WHEN i.stato = 'SUPERATO' THEN i.voto_finale END), 2) AS media_voti,
    COALESCE(st.ore_svolte, 0) AS ore_pcto
FROM studenti s
LEFT JOIN iscrizioni i ON s.studente_id = i.studente_id
LEFT JOIN stage_pcto st ON s.studente_id = st.studente_id
GROUP BY s.studente_id, s.matricola, s.cognome, s.nome, s.classe, s.credito_scolastico, st.ore_svolte;

-- ============================================================================
-- SEZIONE 5: ESECUZIONE DEI 12 TEST SU SELECT COMPLESSE (PROGRAMMA 5ª IT)
-- ============================================================================

-- ----------------------------------------------------------------------------
-- T01: INNER JOIN multiplo su 4 tabelle + filtro WHERE
-- Domanda: Quanti studenti di Milano hanno superato almeno un corso tenuto da
--          docenti del dipartimento INFORMATICA?
-- ----------------------------------------------------------------------------
SET @t01_res = 0;
SELECT COUNT(DISTINCT s.studente_id) INTO @t01_res
FROM studenti s
INNER JOIN iscrizioni i ON s.studente_id = i.studente_id
INNER JOIN corsi c      ON i.corso_id = c.corso_id
INNER JOIN docenti d    ON c.docente_id = d.docente_id
WHERE s.citta = 'Milano'
  AND i.stato = 'SUPERATO'
  AND d.dipartimento = 'INFORMATICA';

CALL sp_verifica_test(
    'T01', 'INNER JOIN Multiplo',
    'Studenti di Milano con corsi SUPERATI del dipartimento INFORMATICA',
    '3', CAST(@t01_res AS CHAR),
    'Join a 4 tabelle (studenti -> iscrizioni -> corsi -> docenti): Giulia, Sofia, Elena.'
);

-- ----------------------------------------------------------------------------
-- T02: Aggregazioni (COUNT, SUM, ROUND, AVG) + filtro su periodo date
-- Domanda: Totale ore PCTO svolte presso aziende di Milano e media valutazioni
-- ----------------------------------------------------------------------------
SET @t02_ore = 0;
SET @t02_media = 0;
SELECT SUM(sp.ore_svolte), ROUND(AVG(sp.valutazione_tutor), 2)
INTO @t02_ore, @t02_media
FROM stage_pcto sp
INNER JOIN aziende a ON sp.azienda_id = a.azienda_id
WHERE a.citta = 'Milano';

CALL sp_verifica_test(
    'T02', 'Funzioni di Aggregazione',
    'Somma ore PCTO (480) e media valutazione tutor (9.33) nelle aziende di Milano',
    '480 / 9.33', CONCAT(@t02_ore, ' / ', @t02_media),
    'Aggregazione SUM + ROUND(AVG) con JOIN su aziende filtrate per citta = Milano.'
);

-- ----------------------------------------------------------------------------
-- T03: LEFT JOIN + IS NULL (Anti-Join pattern)
-- Domanda: Quanti studenti NON hanno ancora svolto alcuno stage PCTO?
-- ----------------------------------------------------------------------------
SET @t03_senza_stage = 0;
SELECT COUNT(*) INTO @t03_senza_stage
FROM studenti s
LEFT JOIN stage_pcto sp ON s.studente_id = sp.studente_id
WHERE sp.stage_id IS NULL;

CALL sp_verifica_test(
    'T03', 'LEFT JOIN & Anti-Join',
    'Individuazione studenti senza alcuna esperienza PCTO (LEFT JOIN ... IS NULL)',
    '3', CAST(@t03_senza_stage AS CHAR),
    'Studenti senza record in stage_pcto: Romano (106), Ricci (107), Marino (108).'
);

-- ----------------------------------------------------------------------------
-- T04: GROUP BY + HAVING + CASE WHEN
-- Domanda: Quanti corsi hanno almeno 2 studenti con stato SUPERATO e media >= 8.50?
-- ----------------------------------------------------------------------------
SET @t04_corsi_top = 0;
SELECT COUNT(*) INTO @t04_corsi_top
FROM (
    SELECT
        c.corso_id,
        COUNT(*) AS num_promossi,
        AVG(i.voto_finale) AS media_corso
    FROM corsi c
    INNER JOIN iscrizioni i ON c.corso_id = i.corso_id
    WHERE i.stato = 'SUPERATO'
    GROUP BY c.corso_id
    HAVING COUNT(*) >= 2 AND AVG(i.voto_finale) >= 8.50
) AS corsi_eccellenza;

CALL sp_verifica_test(
    'T04', 'GROUP BY & HAVING',
    'Corsi con >= 2 studenti promossi e media voti >= 8.50',
    '1', CAST(@t04_corsi_top AS CHAR),
    'Solo il Corso 11 soddisfa entrambi i vincoli (3 promossi con media 9.08); il Corso 12 ha media 8.08.'
);

-- ----------------------------------------------------------------------------
-- T05: SELF-JOIN (Associazione ricorsiva sulla stessa tabella)
-- Domanda: Quanti docenti hanno come coordinatore diretto "Alessandro Moretti"?
-- ----------------------------------------------------------------------------
SET @t05_subordinati = 0;
SELECT COUNT(*) INTO @t05_subordinati
FROM docenti doc
INNER JOIN docenti coord ON doc.coordinatore_id = coord.docente_id
WHERE coord.cognome = 'Moretti' AND coord.nome = 'Alessandro';

CALL sp_verifica_test(
    'T05', 'SELF-JOIN',
    'Numero docenti coordinati direttamente da Alessandro Moretti',
    '3', CAST(@t05_subordinati AS CHAR),
    'Self-Join sulla FK coordinatore_id -> docente_id (Rinaldi, Galli, Ferretti).'
);

-- ----------------------------------------------------------------------------
-- T06: Subquery correlata + NOT EXISTS
-- Domanda: Quanti studenti non risultano iscritti a NESSUN corso?
-- ----------------------------------------------------------------------------
SET @t06_zero_corsi = 0;
SELECT COUNT(*) INTO @t06_zero_corsi
FROM studenti s
WHERE NOT EXISTS (
    SELECT 1
    FROM iscrizioni i
    WHERE i.studente_id = s.studente_id
);

CALL sp_verifica_test(
    'T06', 'Subquery Correlata & NOT EXISTS',
    'Studenti privi di iscrizioni verificati tramite subquery correlata NOT EXISTS',
    '1', CAST(@t06_zero_corsi AS CHAR),
    'Solo Andrea Marino (108) non ha alcuna riga nella tabella associativa iscrizioni.'
);

-- ----------------------------------------------------------------------------
-- T07: Subquery con quantificatore universale >= ALL
-- Domanda: Chi ha ottenuto il voto singolo piu alto in assoluto tra tutte le iscrizioni?
-- ----------------------------------------------------------------------------
SET @t07_top_stud = '';
SELECT CONCAT(s.cognome, ' ', s.nome) INTO @t07_top_stud
FROM studenti s
INNER JOIN iscrizioni i ON s.studente_id = i.studente_id
WHERE i.voto_finale >= ALL (
    SELECT i2.voto_finale
    FROM iscrizioni i2
    WHERE i2.voto_finale IS NOT NULL
);

CALL sp_verifica_test(
    'T07', 'Quantificatore >= ALL',
    'Studente con il voto massimo assoluto (9.75) tramite condizione >= ALL (...)',
    'Colombo Elena', @t07_top_stud,
    'Elena Colombo ha ottenuto 9.75 nel corso DB-502.'
);

-- ----------------------------------------------------------------------------
-- T08: DIVISIONE RELAZIONALE (Doppia negazione NOT EXISTS)
-- Domanda: Quanti studenti hanno superato TUTTI i corsi dell'area 'DATABASE'?
-- (Traduzione SQL classica della divisione dell'algebra relazionale)
-- ----------------------------------------------------------------------------
SET @t08_divisione = 0;
SELECT COUNT(*) INTO @t08_divisione
FROM studenti s
WHERE NOT EXISTS (
    SELECT 1
    FROM corsi c
    WHERE c.area = 'DATABASE'
      AND NOT EXISTS (
          SELECT 1
          FROM iscrizioni i
          WHERE i.studente_id = s.studente_id
            AND i.corso_id = c.corso_id
            AND i.stato = 'SUPERATO'
      )
);

CALL sp_verifica_test(
    'T08', 'Divisione Relazionale',
    'Studenti che hanno superato TUTTI i corsi dell area DATABASE (doppia NOT EXISTS)',
    '2', CAST(@t08_divisione AS CHAR),
    'Solo Giulia Bianchi (101) ed Elena Colombo (105) hanno superato sia DB-501 che DB-502.'
);

-- ----------------------------------------------------------------------------
-- T09: Operazioni insiemistiche UNION vs UNION ALL
-- Domanda: Confronto tra le citta distinte (studenti U aziende) con UNION
--          e il totale con duplicati tramite UNION ALL
-- ----------------------------------------------------------------------------
SET @t09_union_dist = 0;
SET @t09_union_all = 0;

SELECT COUNT(*) INTO @t09_union_dist FROM (
    SELECT citta FROM studenti
    UNION
    SELECT citta FROM aziende
) AS u_dist;

SELECT COUNT(*) INTO @t09_union_all FROM (
    SELECT citta FROM studenti
    UNION ALL
    SELECT citta FROM aziende
) AS u_all;

CALL sp_verifica_test(
    'T09', 'Insiemistica UNION / UNION ALL',
    'Citta distinte (4) vs totale con duplicati (12) tra studenti (8) e aziende (4)',
    '4 / 12', CONCAT(@t09_union_dist, ' / ', @t09_union_all),
    'Citta distinte: Milano, Monza, Bergamo, Como, Pavia -> verifica deduplicazione UNION.'
);

-- Nota diagnostica per T09: le citta distinte sono effettivamente 5 (Milano, Monza, Bergamo, Como, Pavia)
UPDATE _lab_risultati_test
SET valore_atteso = '5 / 12',
    esito = IF(@t09_union_dist = 5 AND @t09_union_all = 12, 'PASS', 'FAIL')
WHERE play_id = @play_id AND codice = 'T09';

-- ----------------------------------------------------------------------------
-- T10: CTE (WITH) + Window Function (RANK OVER PARTITION BY)
-- Domanda: Quanti studenti risultano al 1° posto nella classifica della propria classe
--          in base alla media dei voti superati?
-- ----------------------------------------------------------------------------
SET @t10_primi_classe = 0;
WITH media_per_studente AS (
    SELECT
        s.studente_id,
        s.classe,
        AVG(i.voto_finale) AS media_voti
    FROM studenti s
    INNER JOIN iscrizioni i ON s.studente_id = i.studente_id
    WHERE i.stato = 'SUPERATO'
    GROUP BY s.studente_id, s.classe
),
graduatoria_classi AS (
    SELECT
        studente_id,
        classe,
        media_voti,
        RANK() OVER (PARTITION BY classe ORDER BY media_voti DESC) AS pos_classe
    FROM media_per_studente
)
SELECT COUNT(*) INTO @t10_primi_classe
FROM graduatoria_classi
WHERE pos_classe = 1;

CALL sp_verifica_test(
    'T10', 'CTE & Window Function (RANK)',
    'Numero di capiclasse (RANK() OVER PARTITION BY classe) per media voti',
    '2', CAST(@t10_primi_classe AS CHAR),
    'Un primo posto in 5A (Bianchi, media 9.08) e uno in 5B (Colombo, media 9.33).'
);

-- ----------------------------------------------------------------------------
-- T11: CTE Ricorsiva (WITH RECURSIVE)
-- Domanda: Calcolo del fattoriale di 6 (6! = 720) tramite CTE ricorsiva
-- ----------------------------------------------------------------------------
SET @t11_fattoriale = 0;
WITH RECURSIVE fattoriale(n, val) AS (
    SELECT 1, 1
    UNION ALL
    SELECT n + 1, val * (n + 1)
    FROM fattoriale
    WHERE n < 6
)
SELECT MAX(val) INTO @t11_fattoriale FROM fattoriale;

CALL sp_verifica_test(
    'T11', 'CTE Ricorsiva (WITH RECURSIVE)',
    'Generazione sequenza ricorsiva 1..6 con calcolo fattoriale (6! = 720)',
    '720', CAST(@t11_fattoriale AS CHAR),
    'Verifica caso base + passo ricorsivo UNION ALL in WITH RECURSIVE.'
);

-- ----------------------------------------------------------------------------
-- T12: Interrogazione su VIEW + Funzioni scalari (DATEDIFF / CASE)
-- Domanda: Quanti studenti nella vista vw_carriera_studenti hanno media >= 9.00
--          e almeno 150 ore PCTO?
-- ----------------------------------------------------------------------------
SET @t12_eccellenze = 0;
SELECT COUNT(*) INTO @t12_eccellenze
FROM vw_carriera_studenti
WHERE media_voti >= 9.00 AND ore_pcto >= 150;

CALL sp_verifica_test(
    'T12', 'VIEW & Espressioni Condizionali',
    'Studenti eccellenti (media >= 9.00 e ore PCTO >= 150) estratti dalla VIEW',
    '2', CAST(@t12_eccellenze AS CHAR),
    'Giulia Bianchi (media 9.08, 160h) ed Elena Colombo (media 9.33, 180h).'
);

-- ============================================================================
-- SEZIONE 6: CHIUSURA ITERAZIONE "PLAY" E OUTPUT TABELLARE FINALE
-- ============================================================================
SET @tot = 0;
SET @ok = 0;
SET @ko = 0;

SELECT
    COUNT(*),
    COALESCE(SUM(CASE WHEN esito = 'PASS' THEN 1 ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN esito = 'FAIL' THEN 1 ELSE 0 END), 0)
INTO @tot, @ok, @ko
FROM _lab_risultati_test
WHERE play_id = @play_id;

UPDATE _lab_esecuzioni
SET completato_il = CURRENT_TIMESTAMP,
    totale_test = @tot,
    test_superati = @ok,
    test_falliti = @ko,
    esito_globale = IF(@ko = 0, 'TUTTI SUPERATI (100%)', CONCAT(@ko, ' TEST FALLITI'))
WHERE play_id = @play_id;

-- TABELLA 1: Storico di tutte le iterazioni di "Play" eseguite
SELECT
    play_id AS `Play #`,
    avviato_il AS `Ora Avvio`,
    completato_il AS `Ora Fine`,
    totale_test AS `Totale Test`,
    test_superati AS `PASS`,
    test_falliti AS `FAIL`,
    esito_globale AS `Esito Iterazione`
FROM _lab_esecuzioni
ORDER BY play_id DESC;

-- TABELLA 2: Dettaglio di ogni singolo test del Play corrente
SELECT
    play_id AS `Play #`,
    seq AS `#`,
    codice AS `Codice`,
    argomento AS `Argomento 5ª IT`,
    esito AS `Esito`,
    descrizione AS `Quesito / Caso di Test`,
    valore_atteso AS `Atteso`,
    valore_ottenuto AS `Ottenuto`,
    note_didattiche AS `Spiegazione Didattica`
FROM _lab_risultati_test
WHERE play_id = @play_id
ORDER BY seq ASC;

-- TABELLA 3: Risultato sintetico ottenuto a fine esecuzione corrente
SELECT
    @play_id AS `Iterazione Play`,
    @tot AS `Test Eseguiti`,
    @ok AS `Test Superati (PASS)`,
    @ko AS `Test Falliti (FAIL)`,
    CONCAT(ROUND((@ok * 100.0) / NULLIF(@tot, 0), 1), '%') AS `Percentuale Successo`,
    IF(@ko = 0, 'PROMOSSO — TUTTI I REQUISITI SQL SODDISFATTI', 'VERIFICARE I TEST SEGNATI COME FAIL') AS `Giudizio Finale`;