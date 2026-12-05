-- ============================================================================
-- MESQL LAB CONSOLE — SUITE COMPLETA DI STRESS TEST & DIAGNOSTICA SQL
-- ============================================================================
-- Obiettivo:
--   Mettere alla prova DDL, PK/FK (CASCADE / SET NULL), Indici, Viste,
--   Query complesse (JOIN, Self-Join, CTE, Subquery, Window Functions, AS),
--   User Defined Functions (IF, CASE, WHILE), Stored Procedures (IN/OUT/INOUT,
--   CURSOR, CONTINUE HANDLER, Transazioni), Trigger (BEFORE/AFTER, NEW/OLD,
--   SIGNAL SQLSTATE) e generare un report finale con conteggio PASS / FAIL.
-- ============================================================================

DROP DATABASE IF EXISTS mesql_stress_lab;
CREATE DATABASE mesql_stress_lab;
USE mesql_stress_lab;

-- ============================================================================
-- 0. INFRASTRUTTURA DI TEST (TABELLA REPORT + PROCEDURA DI ASSERZIONE)
-- ============================================================================
CREATE TABLE _test_report (
  id INT AUTO_INCREMENT PRIMARY KEY,
  codice VARCHAR(10) NOT NULL UNIQUE,
  categoria VARCHAR(40) NOT NULL,
  descrizione VARCHAR(140) NOT NULL,
  esito ENUM('PASS', 'FAIL') NOT NULL,
  atteso VARCHAR(120),
  ottenuto VARCHAR(120),
  diagnostica VARCHAR(255)
) ENGINE=InnoDB;

DELIMITER $$

CREATE PROCEDURE sp_assert_eq(
  IN p_codice VARCHAR(10),
  IN p_categoria VARCHAR(40),
  IN p_descrizione VARCHAR(140),
  IN p_atteso VARCHAR(120),
  IN p_ottenuto VARCHAR(120),
  IN p_hint_errore VARCHAR(255)
)
BEGIN
  DECLARE v_esito VARCHAR(10);
  DECLARE v_diag VARCHAR(255);

  IF IFNULL(p_atteso, '<NULL>') = IFNULL(p_ottenuto, '<NULL>') THEN
    SET v_esito = 'PASS';
    SET v_diag = 'OK — Comportamento conforme alle attese.';
  ELSE
    SET v_esito = 'FAIL';
    SET v_diag = CONCAT('ANOMALIA: ', p_hint_errore);
  END IF;

  INSERT INTO _test_report (codice, categoria, descrizione, esito, atteso, ottenuto, diagnostica)
  VALUES (p_codice, p_categoria, p_descrizione, v_esito, IFNULL(p_atteso, 'NULL'), IFNULL(p_ottenuto, 'NULL'), v_diag);
END$$

DELIMITER ;

-- ============================================================================
-- 1. SCHEMA RELATIONAL DDL: PK, PK COMPOSTE, FK (CASCADE / SET NULL), CHECK
-- ============================================================================
CREATE TABLE dipartimenti (
  codice VARCHAR(10) PRIMARY KEY,
  nome VARCHAR(60) NOT NULL UNIQUE,
  budget DECIMAL(12,2) NOT NULL DEFAULT 50000.00,
  stato ENUM('ATTIVO', 'SOSPESO') NOT NULL DEFAULT 'ATTIVO',
  INDEX idx_dip_stato (stato)
) ENGINE=InnoDB;

CREATE TABLE dipendenti (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  matricola VARCHAR(12) NOT NULL UNIQUE,
  nome_completo VARCHAR(80) NOT NULL,
  dip_codice VARCHAR(10) NULL,
  manager_id INT UNSIGNED NULL,
  stipendio DECIMAL(10,2) NOT NULL CHECK (stipendio >= 1000.00),
  livello TINYINT UNSIGNED NOT NULL DEFAULT 1,
  INDEX idx_emp_dip (dip_codice),
  CONSTRAINT fk_emp_dip
    FOREIGN KEY (dip_codice) REFERENCES dipartimenti(codice)
    ON UPDATE CASCADE
    ON DELETE SET NULL,
  CONSTRAINT fk_emp_mgr
    FOREIGN KEY (manager_id) REFERENCES dipendenti(id)
    ON UPDATE CASCADE
    ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE progetti (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  sigla VARCHAR(16) NOT NULL UNIQUE,
  titolo VARCHAR(100) NOT NULL,
  dip_codice VARCHAR(10) NOT NULL,
  ore_stimate INT UNSIGNED NOT NULL DEFAULT 100,
  costo_orario DECIMAL(8,2) NOT NULL DEFAULT 45.00,
  CONSTRAINT fk_proj_dip
    FOREIGN KEY (dip_codice) REFERENCES dipartimenti(codice)
    ON UPDATE CASCADE
    ON DELETE CASCADE
) ENGINE=InnoDB;

-- Tabella associativa con Chiave Primaria Composta + doppia FK in CASCADE
CREATE TABLE assegnazioni (
  progetto_id INT UNSIGNED NOT NULL,
  dipendente_id INT UNSIGNED NOT NULL,
  ruolo VARCHAR(40) NOT NULL DEFAULT 'Developer',
  ore_assegnate INT UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY (progetto_id, dipendente_id),
  CONSTRAINT fk_ass_proj
    FOREIGN KEY (progetto_id) REFERENCES progetti(id)
    ON UPDATE CASCADE
    ON DELETE CASCADE,
  CONSTRAINT fk_ass_emp
    FOREIGN KEY (dipendente_id) REFERENCES dipendenti(id)
    ON UPDATE CASCADE
    ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE audit_log (
  id INT AUTO_INCREMENT PRIMARY KEY,
  tabella VARCHAR(40) NOT NULL,
  operazione VARCHAR(20) NOT NULL,
  chiave_record VARCHAR(40) NOT NULL,
  dettaglio VARCHAR(255) NOT NULL
) ENGINE=InnoDB;

-- Test ALTER TABLE (aggiunta colonna dinamica)
ALTER TABLE progetti ADD COLUMN note_interne VARCHAR(120) DEFAULT 'Standard';

-- ============================================================================
-- 2. DEFINIZIONE FUNZIONI SCALARI (IF / ELSEIF / ELSE, CASE, WHILE)
-- ============================================================================
DELIMITER $$

-- Funzione 1: usa IF / ELSEIF / ELSE per calcolare il bonus annuale
CREATE FUNCTION fn_calcola_bonus(p_stipendio DECIMAL(10,2), p_livello INT)
RETURNS DECIMAL(10,2)
DETERMINISTIC
BEGIN
  DECLARE v_aliquota DECIMAL(5,2) DEFAULT 0.00;

  IF p_livello >= 4 THEN
    SET v_aliquota = 0.20;
  ELSEIF p_livello = 3 THEN
    SET v_aliquota = 0.12;
  ELSEIF p_livello = 2 THEN
    SET v_aliquota = 0.06;
  ELSE
    SET v_aliquota = 0.02;
  END IF;

  RETURN ROUND(p_stipendio * v_aliquota, 2);
END$$

-- Funzione 2: usa CASE ... WHEN ... END CASE per classificare la fascia
CREATE FUNCTION fn_fascia_retributiva(p_stipendio DECIMAL(10,2))
RETURNS VARCHAR(20)
DETERMINISTIC
BEGIN
  DECLARE v_fascia VARCHAR(20) DEFAULT 'BASE';

  CASE
    WHEN p_stipendio >= 4500 THEN SET v_fascia = 'EXECUTIVE';
    WHEN p_stipendio >= 3000 THEN SET v_fascia = 'SENIOR';
    WHEN p_stipendio >= 2000 THEN SET v_fascia = 'INTERMEDIATE';
    ELSE SET v_fascia = 'JUNIOR';
  END CASE;

  RETURN v_fascia;
END$$

-- Funzione 3: usa ciclo WHILE ... DO ... END WHILE per simulare interesse composto
CREATE FUNCTION fn_proiezione_stipendio(p_base DECIMAL(10,2), p_anni INT, p_tasso_pct DECIMAL(5,2))
RETURNS DECIMAL(10,2)
DETERMINISTIC
BEGIN
  DECLARE v_anno INT DEFAULT 1;
  DECLARE v_totale DECIMAL(12,4);

  SET v_totale = p_base;

  WHILE v_anno <= p_anni DO
    SET v_totale = v_totale * (1 + (p_tasso_pct / 100.0));
    SET v_anno = v_anno + 1;
  END WHILE;

  RETURN ROUND(v_totale, 2);
END$$

DELIMITER ;

-- ============================================================================
-- 3. DEFINIZIONE TRIGGER (BEFORE INSERT, AFTER UPDATE, AFTER DELETE, SIGNAL)
-- ============================================================================
DELIMITER $$

-- Trigger 1: BEFORE INSERT su dipendenti (normalizza matricola in MAIUSCOLO e blocca stipendi < 1200)
CREATE TRIGGER trg_dipendenti_bi
BEFORE INSERT ON dipendenti
FOR EACH ROW
BEGIN
  SET NEW.matricola = UPPER(TRIM(NEW.matricola));

  IF NEW.stipendio < 1200.00 THEN
    SIGNAL SQLSTATE '45000'
      SET MESSAGE_TEXT = 'Trigger BI: stipendio minimo aziendale 1200.00 EUR non rispettato.';
  END IF;
END$$

-- Trigger 2: AFTER UPDATE su dipendenti (traccia variazioni salariali in audit_log)
CREATE TRIGGER trg_dipendenti_au
AFTER UPDATE ON dipendenti
FOR EACH ROW
BEGIN
  IF OLD.stipendio <> NEW.stipendio THEN
    INSERT INTO audit_log (tabella, operazione, chiave_record, dettaglio)
    VALUES (
      'dipendenti',
      'UPDATE_SALARIO',
      NEW.matricola,
      CONCAT('Stipendio variato da ', OLD.stipendio, ' a ', NEW.stipendio)
    );
  END IF;
END$$

-- Trigger 3: AFTER DELETE su progetti (traccia eliminazioni anche da CASCADE)
CREATE TRIGGER trg_progetti_ad
AFTER DELETE ON progetti
FOR EACH ROW
BEGIN
  INSERT INTO audit_log (tabella, operazione, chiave_record, dettaglio)
  VALUES (
    'progetti',
    'DELETE_PROJ',
    OLD.sigla,
    CONCAT('Eliminato progetto: ', OLD.titolo)
  );
END$$

DELIMITER ;

-- ============================================================================
-- 4. STORED PROCEDURE CON CURSOR, HANDLER, PARAMETRI IN/OUT/INOUT E TRANSAZIONI
-- ============================================================================
DELIMITER $$

-- Procedura con CURSOR + CONTINUE HANDLER FOR NOT FOUND + parametro OUT
CREATE PROCEDURE sp_riepilogo_ore_dipartimento(
  IN p_dip_codice VARCHAR(10),
  OUT p_totale_ore INT,
  OUT p_costo_totale DECIMAL(12,2)
)
BEGIN
  DECLARE v_done INT DEFAULT 0;
  DECLARE v_ore INT DEFAULT 0;
  DECLARE v_tariffa DECIMAL(8,2) DEFAULT 0.00;

  DECLARE cur_proj CURSOR FOR
    SELECT p.ore_stimate, p.costo_orario
    FROM progetti p
    WHERE p.dip_codice = p_dip_codice;

  DECLARE CONTINUE HANDLER FOR NOT FOUND SET v_done = 1;

  SET p_totale_ore = 0;
  SET p_costo_totale = 0.00;

  OPEN cur_proj;

  WHILE v_done = 0 DO
    FETCH cur_proj INTO v_ore, v_tariffa;
    IF v_done = 0 THEN
      SET p_totale_ore = p_totale_ore + v_ore;
      SET p_costo_totale = p_costo_totale + (v_ore * v_tariffa);
    END IF;
  END WHILE;

  CLOSE cur_proj;
END$$

-- Procedura con parametro INOUT + controllo transazionale (COMMIT / ROLLBACK)
CREATE PROCEDURE sp_applica_aumento_massivo(
  IN p_dip_codice VARCHAR(10),
  IN p_percentuale DECIMAL(5,2),
  INOUT p_contatore_aggiornati INT
)
BEGIN
  DECLARE v_count INT DEFAULT 0;

  SELECT COUNT(*) INTO v_count
  FROM dipendenti
  WHERE dip_codice = p_dip_codice;

  START TRANSACTION;

  IF p_percentuale <= 0 OR p_percentuale > 50 OR v_count = 0 THEN
    ROLLBACK;
  ELSE
    UPDATE dipendenti
    SET stipendio = ROUND(stipendio * (1 + p_percentuale / 100.0), 2)
    WHERE dip_codice = p_dip_codice;

    SET p_contatore_aggiornati = p_contatore_aggiornati + v_count;
    COMMIT;
  END IF;
END$$

DELIMITER ;

-- ============================================================================
-- 5. CREAZIONE VISTE (CREATE VIEW)
-- ============================================================================
CREATE VIEW vw_organigramma_dettaglio AS
SELECT
  e.id AS emp_id,
  e.matricola AS codice_matricola,
  e.nome_completo AS dipendente,
  COALESCE(d.nome, 'Non Assegnato') AS dipartimento,
  COALESCE(m.nome_completo, 'Vertice Aziendale') AS responsabile,
  e.stipendio AS stipendio_mensile,
  fn_calcola_bonus(e.stipendio, e.livello) AS bonus_stimato,
  fn_fascia_retributiva(e.stipendio) AS fascia
FROM dipendenti e
LEFT JOIN dipartimenti d ON e.dip_codice = d.codice
LEFT JOIN dipendenti m ON e.manager_id = m.id;

-- ============================================================================
-- 6. POPOLAMENTO INIZIALE ED ESECUZIONE SUITE DI TEST (T01 -> T18)
-- ============================================================================
INSERT INTO dipartimenti (codice, nome, budget, stato) VALUES
  ('ENG', 'Ingegneria Software', 250000.00, 'ATTIVO'),
  ('DATA', 'Data Science & AI', 180000.00, 'ATTIVO'),
  ('OPS', 'Cloud & Operations', 120000.00, 'ATTIVO'),
  ('RND', 'Ricerca Sperimentale', 90000.00, 'SOSPESO');

-- Inserimenti con matricola minuscola per verificare la normalizzazione del Trigger BI
INSERT INTO dipendenti (matricola, nome_completo, dip_codice, manager_id, stipendio, livello) VALUES
  ('emp001', 'Elena Visconti', 'ENG', NULL, 4800.00, 4),
  ('emp002', 'Marco Ferretti', 'ENG', 1, 3200.00, 3),
  ('emp003', 'Chiara Lombardi', 'DATA', 1, 3500.00, 3),
  ('emp004', 'Davide Conti', 'DATA', 3, 2100.00, 2),
  ('emp005', 'Sara Moretti', 'OPS', 1, 2800.00, 2),
  ('emp006', 'Luca Rinaldi', 'RND', 1, 1900.00, 1);

INSERT INTO progetti (sigla, titolo, dip_codice, ore_stimate, costo_orario) VALUES
  ('PRJ-CORE', 'Motore SQL Browser', 'ENG', 200, 50.00),
  ('PRJ-CLOUD', 'Cluster Multi-Nodo', 'ENG', 120, 45.00),
  ('PRJ-ML', 'Predizione Anomalie', 'DATA', 150, 60.00),
  ('PRJ-LAB', 'Prototipo Quantistico', 'RND', 80, 70.00);

INSERT INTO assegnazioni (progetto_id, dipendente_id, ruolo, ore_assegnate) VALUES
  (1, 1, 'Tech Lead', 80),
  (1, 2, 'Core Dev', 120),
  (2, 2, 'Architect', 120),
  (3, 3, 'Lead Data Scientist', 90),
  (3, 4, 'ML Engineer', 60),
  (4, 6, 'Researcher', 80);

-- ----------------------------------------------------------------------------
-- T01 & T02: Verifica Trigger BEFORE INSERT (normalizzazione + blocco SIGNAL)
-- ----------------------------------------------------------------------------
SELECT matricola INTO @t01_val FROM dipendenti WHERE id = 1;
CALL sp_assert_eq(
  'T01', 'TRIGGER_BI',
  'Trigger BEFORE INSERT converte NEW.matricola in maiuscolo',
  'EMP001', @t01_val,
  'Il trigger BEFORE INSERT non ha modificato NEW.matricola prima della INSERT.'
);

-- Tentativo di inserimento con stipendio 900.00 (< 1200.00): deve fallire (INSERT IGNORE)
INSERT IGNORE INTO dipendenti (matricola, nome_completo, dip_codice, stipendio, livello)
VALUES ('emp999', 'Utente Bloccato', 'ENG', 900.00, 1);

SELECT COUNT(*) INTO @t02_cnt FROM dipendenti WHERE matricola = 'EMP999';
CALL sp_assert_eq(
  'T02', 'TRIGGER_SIGNAL',
  'Trigger BEFORE INSERT blocca record non validi tramite SIGNAL SQLSTATE 45000',
  '0', CAST(@t02_cnt AS CHAR),
  'SIGNAL SQLSTATE non ha annullato la INSERT o il record invalido e stato inserito.'
);

-- ----------------------------------------------------------------------------
-- T03: Verifica Vincolo Chiave Primaria Composta (duplicato bloccato)
-- ----------------------------------------------------------------------------
INSERT IGNORE INTO assegnazioni (progetto_id, dipendente_id, ruolo, ore_assegnate)
VALUES (1, 1, 'Duplicato', 10);

SELECT COUNT(*) INTO @t03_cnt FROM assegnazioni WHERE progetto_id = 1 AND dipendente_id = 1;
CALL sp_assert_eq(
  'T03', 'DDL_PK_COMPOSTA',
  'Chiave primaria composta (progetto_id, dipendente_id) impedisce duplicati',
  '1', CAST(@t03_cnt AS CHAR),
  'La chiave primaria composta ha consentito righe duplicate.'
);

-- ----------------------------------------------------------------------------
-- T04, T05, T06: Verifica User Defined Functions (IF, CASE, WHILE)
-- ----------------------------------------------------------------------------
SELECT fn_calcola_bonus(3200.00, 3) INTO @t04_bonus;
CALL sp_assert_eq(
  'T04', 'UDF_IF_ELSEIF',
  'Funzione fn_calcola_bonus con IF/ELSEIF/ELSE (livello 3 -> 12% di 3200)',
  '384', CAST(ROUND(@t04_bonus, 0) AS INTEGER),
  'Ramo ELSEIF della UDF non valutato correttamente.'
);

SELECT fn_fascia_retributiva(4800.00) INTO @t05_fascia;
CALL sp_assert_eq(
  'T05', 'UDF_CASE',
  'Funzione fn_fascia_retributiva con costrutto CASE WHEN ... END CASE',
  'EXECUTIVE', @t05_fascia,
  'Costrutto CASE dentro CREATE FUNCTION non ha restituito EXECUTIVE.'
);

-- 1000 * 1.10^3 = 1331.00
SELECT fn_proiezione_stipendio(1000.00, 3, 10.0) INTO @t06_while;
CALL sp_assert_eq(
  'T06', 'UDF_WHILE',
  'Funzione fn_proiezione_stipendio con ciclo WHILE (1000 al 10% per 3 anni)',
  '1331', CAST(ROUND(@t06_while, 0) AS INTEGER),
  'Ciclo WHILE nella UDF non ha iterato correttamente.'
);

-- ----------------------------------------------------------------------------
-- T07 & T08: Verifica Stored Procedure con CURSOR, HANDLER e parametri OUT
-- ----------------------------------------------------------------------------
SET @out_ore = 0;
SET @out_costo = 0;
CALL sp_riepilogo_ore_dipartimento('ENG', @out_ore, @out_costo);

CALL sp_assert_eq(
  'T07', 'PROC_CURSOR_OUT',
  'Stored Procedure con CURSOR + HANDLER somma ore progetti ENG (200 + 120)',
  '320', CAST(@out_ore AS CHAR),
  'Il cursore o il CONTINUE HANDLER FOR NOT FOUND non ha sommato tutte le righe.'
);

-- Costo ENG = (200*50) + (120*45) = 10000 + 5400 = 15400
CALL sp_assert_eq(
  'T08', 'PROC_CURSOR_CALC',
  'Stored Procedure con CURSOR calcola costo totale progetti ENG (15400)',
  '15400', CAST(ROUND(@out_costo, 0) AS INTEGER),
  'Calcolo cumulativo dentro il loop FETCH del cursore errato.'
);

-- ----------------------------------------------------------------------------
-- T09, T10, T11: Verifica Procedura INOUT, Transazioni (ROLLBACK/COMMIT) & Trigger AU
-- ----------------------------------------------------------------------------
SET @aggiornati = 0;
-- Caso invalido (percentuale -10 -> deve fare ROLLBACK e lasciare @aggiornati = 0)
CALL sp_applica_aumento_massivo('DATA', -10.0, @aggiornati);
CALL sp_assert_eq(
  'T09', 'PROC_ROLLBACK',
  'Procedura transazionale esegue ROLLBACK su parametro non valido',
  '0', CAST(@aggiornati AS CHAR),
  'Il ramo ROLLBACK non ha bloccato aggiornamento.'
);

-- Caso valido (aumento +10% sui 2 dipendenti DATA -> deve fare COMMIT e attivare Trigger AU)
CALL sp_applica_aumento_massivo('DATA', 10.0, @aggiornati);
CALL sp_assert_eq(
  'T10', 'PROC_INOUT_COMMIT',
  'Procedura aggiorna parametro INOUT e conferma transazione con COMMIT',
  '2', CAST(@aggiornati AS CHAR),
  'Parametro INOUT non aggiornato dopo COMMIT.'
);

SELECT COUNT(*) INTO @t11_audit FROM audit_log WHERE operazione = 'UPDATE_SALARIO';
CALL sp_assert_eq(
  'T11', 'TRIGGER_AU',
  'Trigger AFTER UPDATE registra in audit_log le 2 variazioni salariali',
  '2', CAST(@t11_audit AS CHAR),
  'Trigger AFTER UPDATE non scattato o confronto OLD vs NEW fallito.'
);

-- ----------------------------------------------------------------------------
-- T12, T13, T14: Query Complesse (CTE, Self-Join, Window Functions, VIEW, AS)
-- ----------------------------------------------------------------------------
-- T12: CTE + GROUP BY + HAVING + Alias con AS
WITH riepilogo_dip AS (
  SELECT
    d.codice AS cod_dip,
    COUNT(e.id) AS num_risorse,
    SUM(e.stipendio) AS monte_salari
  FROM dipartimenti d
  LEFT JOIN dipendenti e ON d.codice = e.dip_codice
  GROUP BY d.codice
  HAVING COUNT(e.id) >= 2
)
SELECT COUNT(*) INTO @t12_cte FROM riepilogo_dip;
CALL sp_assert_eq(
  'T12', 'QUERY_CTE_HAVING',
  'Query con CTE (WITH), LEFT JOIN, GROUP BY, HAVING e alias AS',
  '2', CAST(@t12_cte AS CHAR),
  'CTE con GROUP BY / HAVING non ha restituito i 2 dipartimenti attesi (ENG, DATA).'
);

-- T13: Window Function (RANK OVER PARTITION BY) + Subquery
SELECT matricola INTO @t13_top_eng
FROM (
  SELECT
    matricola,
    RANK() OVER (PARTITION BY dip_codice ORDER BY stipendio DESC) AS pos_graduatoria
  FROM dipendenti
  WHERE dip_codice = 'ENG'
) AS classifica
WHERE pos_graduatoria = 1;

CALL sp_assert_eq(
  'T13', 'WINDOW_FUNCTION',
  'Window Function RANK() OVER (PARTITION BY ... ORDER BY ...) su ENG',
  'EMP001', @t13_top_eng,
  'Window function RANK() non ha identificato EMP001 come primo in ENG.'
);

-- T14: Interrogazione Vista + Self-Join
SELECT responsabile INTO @t14_mgr
FROM vw_organigramma_dettaglio
WHERE codice_matricola = 'EMP004';

CALL sp_assert_eq(
  'T14', 'VIEW_SELF_JOIN',
  'Vista vw_organigramma_dettaglio risolve Self-Join manager di EMP004',
  'Chiara Lombardi', @t14_mgr,
  'La vista con self-join non ha risolto correttamente il manager di EMP004.'
);

-- ----------------------------------------------------------------------------
-- T15, T16, T17, T18: Integrità Referenziale (ON UPDATE CASCADE, ON DELETE CASCADE, SET NULL)
-- ----------------------------------------------------------------------------
-- T15: ON UPDATE CASCADE sulla PK di dipartimenti ('ENG' -> 'SWENG')
UPDATE dipartimenti SET codice = 'SWENG' WHERE codice = 'ENG';

SELECT COUNT(*) INTO @t15_emp_casc FROM dipendenti WHERE dip_codice = 'SWENG';
CALL sp_assert_eq(
  'T15', 'FK_UPDATE_CASCADE',
  'ON UPDATE CASCADE propaga cambio PK dipartimenti (ENG -> SWENG) ai dipendenti',
  '2', CAST(@t15_emp_casc AS CHAR),
  'ON UPDATE CASCADE non ha aggiornato la colonna dip_codice nei dipendenti.'
);

-- T16, T17, T18: ON DELETE CASCADE + ON DELETE SET NULL + Comportamento InnoDB sui Trigger AD
-- Eliminando il dipartimento 'RND':
--   - il progetto 'PRJ-LAB' deve essere eliminato a cascata (FK CASCADE)
--   - l'assegnazione su 'PRJ-LAB' deve essere eliminata a cascata (FK CASCADE)
--   - il dipendente 'EMP006' deve restare in tabella con dip_codice = NULL (FK SET NULL)
--   - per standard MySQL InnoDB, la FK CASCADE NON attiva i trigger sulla tabella figlio;
--     il Trigger AFTER DELETE su progetti scatta invece su una DELETE diretta su progetti.
DELETE FROM dipartimenti WHERE codice = 'RND';

SELECT COUNT(*) INTO @t16_proj_del FROM progetti WHERE sigla = 'PRJ-LAB';
CALL sp_assert_eq(
  'T16', 'FK_DELETE_CASCADE',
  'ON DELETE CASCADE elimina automaticamente progetti collegati a RND',
  '0', CAST(@t16_proj_del AS CHAR),
  'ON DELETE CASCADE non ha rimosso il progetto figlio PRJ-LAB.'
);

SELECT COUNT(*) INTO @t17_emp_null FROM dipendenti WHERE matricola = 'EMP006' AND dip_codice IS NULL;
CALL sp_assert_eq(
  'T17', 'FK_DELETE_SET_NULL',
  'ON DELETE SET NULL mantiene EMP006 impostando dip_codice a NULL',
  '1', CAST(@t17_emp_null AS CHAR),
  'ON DELETE SET NULL ha eliminato il dipendente oppure non ha impostato NULL.'
);

-- Verifica standard InnoDB: 0 log dal CASCADE, 1 log dopo DELETE esplicita su progetti
SELECT COUNT(*) INTO @t18_casc_log FROM audit_log WHERE operazione = 'DELETE_PROJ' AND chiave_record = 'PRJ-LAB';
DELETE FROM progetti WHERE sigla = 'PRJ-CLOUD';
SELECT COUNT(*) INTO @t18_direct_log FROM audit_log WHERE operazione = 'DELETE_PROJ' AND chiave_record = 'PRJ-CLOUD';

CALL sp_assert_eq(
  'T18', 'TRIGGER_AD_INNODB',
  'Standard InnoDB: FK CASCADE non attiva trigger figlio (0), DELETE diretta attiva trigger AD (1)',
  '0/1', CONCAT(CAST(@t18_casc_log AS CHAR), '/', CAST(@t18_direct_log AS CHAR)),
  'Comportamento Trigger AFTER DELETE non conforme allo standard MySQL InnoDB.'
);

-- ============================================================================
-- 7. REPORT FINALE: DETTAGLIO SINGOLI TEST E CONTEGGIO PASS / FAIL
-- ============================================================================
SELECT
  codice AS `Test`,
  categoria AS `Area Funzionale`,
  descrizione AS `Caso di Test`,
  esito AS `Esito`,
  atteso AS `Valore Atteso`,
  ottenuto AS `Valore Ottenuto`,
  diagnostica AS `Diagnostica`
FROM _test_report
ORDER BY id;

SELECT
  COUNT(*) AS `Totale Test Eseguiti`,
  SUM(CASE WHEN esito = 'PASS' THEN 1 ELSE 0 END) AS `Test Superati (PASS)`,
  SUM(CASE WHEN esito = 'FAIL' THEN 1 ELSE 0 END) AS `Test Falliti (FAIL)`,
  CONCAT(ROUND(100.0 * SUM(CASE WHEN esito = 'PASS' THEN 1 ELSE 0 END) / COUNT(*), 1), '%') AS `Tasso di Successo`
FROM _test_report;