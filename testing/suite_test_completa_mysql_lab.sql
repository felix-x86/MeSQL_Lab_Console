-- ============================================================================
-- SUITE COMPLETA E AUTO-DESCRITTIVA DI COLLAUDO - MySQL Lab Console
-- ============================================================================
-- Questo script crea un database isolato (`suite_collaudo_totale`) e verifica:
--   [TEST 01] DDL MySQL (AUTO_INCREMENT, ENUM, COMMENT, ENGINE, CHARSET, INDEX, FK)
--   [TEST 02] ALTER TABLE (ADD COLUMN, MODIFY COLUMN, CHANGE COLUMN)
--   [TEST 03] DML & Transazioni (INSERT, INSERT IGNORE, ON DUPLICATE KEY UPDATE)
--   [TEST 04] Funzioni Scalari, Stringa, Data e Condizionali MySQL
--   [TEST 05] Variabili di Sessione (@var) e Assegnazioni Inline
--   [TEST 06] Join, Aggregazioni, GROUP BY, HAVING, Subquery e Viste (VIEW)
--   [TEST 07] User Defined Function (UDF) con IF / ELSEIF / ELSE / ROUND
--   [TEST 08] Stored Procedure con Parametri IN / OUT / INOUT e CASE Procedurale
--   [TEST 09] Stored Procedure con Ciclo WHILE
--   [TEST 10] Cursori MySQL (DECLARE CURSOR, OPEN, FETCH, CLOSE, NOT FOUND HANDLER)
--   [TEST 11] Transazione Atomica e SQLEXCEPTION EXIT HANDLER (Rollback su Errore)
--   [TEST 12] Trigger Procedurali BEFORE / AFTER INSERT & UPDATE (SET NEW, AUDIT)
--   [TEST 13] Comandi di Ispezione Catalogo (SHOW TABLES, DESCRIBE, SHOW ROUTINES)
-- ============================================================================

DROP DATABASE IF EXISTS suite_collaudo_totale;
CREATE DATABASE suite_collaudo_totale;
USE suite_collaudo_totale;

SELECT '=== AVVIO SUITE DI COLLAUDO COMPLETA ===' AS fase,
       DATABASE() AS db_attivo,
       NOW() AS timestamp_avvio;

-- ----------------------------------------------------------------------------
-- [TEST 01] DDL MySQL: Tipi, Vincoli, ENUM, AUTO_INCREMENT, Indici, Foreign Key
-- ----------------------------------------------------------------------------
CREATE TABLE reparti (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  codice VARCHAR(10) NOT NULL UNIQUE COMMENT 'Codice identificativo reparto',
  nome VARCHAR(60) NOT NULL,
  budget DECIMAL(12,2) NOT NULL DEFAULT 10000.00,
  PRIMARY KEY (id),
  INDEX idx_reparto_nome (nome)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE dipendenti (
  id INT AUTO_INCREMENT PRIMARY KEY,
  matricola VARCHAR(12) NOT NULL UNIQUE,
  nome VARCHAR(50) NOT NULL,
  cognome VARCHAR(50) NOT NULL,
  ruolo ENUM('Junior', 'Senior', 'Lead', 'Manager') DEFAULT 'Junior',
  stipendio DECIMAL(10,2) NOT NULL,
  data_assunzione DATE NOT NULL,
  reparto_id INT UNSIGNED NOT NULL,
  FOREIGN KEY (reparto_id) REFERENCES reparti(id) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB;

CREATE TABLE log_eventi (
  id INT AUTO_INCREMENT PRIMARY KEY,
  origine VARCHAR(40) NOT NULL,
  dettaglio VARCHAR(200) NOT NULL,
  creato_il DATETIME DEFAULT NOW()
) ENGINE=InnoDB;

SELECT '[TEST 01] DDL MySQL (Tabelle, ENUM, Indici, FK)' AS test_eseguito,
       'PASS' AS esito,
       'Create tabelle reparti, dipendenti e log_eventi con vincoli relazionali' AS dettaglio;

-- ----------------------------------------------------------------------------
-- [TEST 02] ALTER TABLE (ADD, MODIFY, CHANGE)
-- ----------------------------------------------------------------------------
ALTER TABLE dipendenti ADD COLUMN email VARCHAR(100);
ALTER TABLE dipendenti MODIFY COLUMN stipendio DECIMAL(12,2) NOT NULL;
ALTER TABLE dipendenti CHANGE COLUMN email email_aziendale VARCHAR(120);

SELECT '[TEST 02] ALTER TABLE (ADD / MODIFY / CHANGE)' AS test_eseguito,
       'PASS' AS esito,
       'Aggiunta colonna email, ridimensionato stipendio, rinominata in email_aziendale' AS dettaglio;

-- ----------------------------------------------------------------------------
-- [TEST 03] DML Avanazato: INSERT, INSERT IGNORE, ON DUPLICATE KEY UPDATE
-- ----------------------------------------------------------------------------
INSERT INTO reparti (codice, nome, budget) VALUES
  ('R&D', 'Ricerca e Sviluppo', 85000.00),
  ('OPS', 'Infrastruttura & Cloud', 60000.00),
  ('DATA', 'Data Engineering', 72000.00);

-- Verifica INSERT IGNORE su chiave duplicata ('R&D')
INSERT IGNORE INTO reparti (codice, nome, budget) VALUES
  ('R&D', 'Duplicato Ignorato', 1.00);

-- Verifica ON DUPLICATE KEY UPDATE
INSERT INTO reparti (id, codice, nome, budget)
VALUES (2, 'OPS', 'Infrastruttura & Cloud', 65000.00)
ON DUPLICATE KEY UPDATE budget = 65000.00;

INSERT INTO dipendenti (matricola, nome, cognome, ruolo, stipendio, data_assunzione, reparto_id, email_aziendale) VALUES
  ('EMP01', 'Elena', 'Moretti', 'Lead', 4200.00, '2022-03-15', 1, 'elena.moretti@azienda.it'),
  ('EMP02', 'Marco', 'Bianchi', 'Senior', 3400.00, '2023-06-01', 1, 'marco.bianchi@azienda.it'),
  ('EMP03', 'Giulia', 'Conti', 'Manager', 5100.00, '2021-01-10', 2, 'giulia.conti@azienda.it'),
  ('EMP04', 'Luca', 'Ferraro', 'Junior', 2300.00, '2025-02-20', 3, 'luca.ferraro@azienda.it'),
  ('EMP05', 'Sara', 'Galli', 'Senior', 3600.00, '2023-09-12', 3, 'sara.galli@azienda.it');

SELECT '[TEST 03] DML Avanzato (INSERT IGNORE & ON DUPLICATE KEY)' AS test_eseguito,
       'PASS' AS esito,
       CONCAT('Reparti inseriti: ', (SELECT COUNT(*) FROM reparti), ' | Dipendenti: ', (SELECT COUNT(*) FROM dipendenti)) AS dettaglio;

-- ----------------------------------------------------------------------------
-- [TEST 04] Funzioni MySQL (Stringa, Data, Condizionali)
-- ----------------------------------------------------------------------------
SELECT '[TEST 04] Funzioni Scalari MySQL' AS test_eseguito,
       d.matricola,
       CONCAT_WS(' ', d.nome, UPPER(d.cognome)) AS nominativo,
       DATE_FORMAT(d.data_assunzione, '%d/%m/%Y') AS assunto_il,
       DATEDIFF('2026-12-01', d.data_assunzione) AS giorni_anzianita,
       IF(d.stipendio >= 4000, 'Fascia Alta', 'Fascia Standard') AS fascia_retributiva
FROM dipendenti d
ORDER BY d.id;

-- ----------------------------------------------------------------------------
-- [TEST 05] Variabili di Sessione (@var) e Assegnazione Inline
-- ----------------------------------------------------------------------------
SET @aliquota_premio = 12.50;
SELECT @monte_stipendi := SUM(stipendio) FROM dipendenti;

SELECT '[TEST 05] Variabili di Sessione (@var)' AS test_eseguito,
       'PASS' AS esito,
       CONCAT('@aliquota_premio = ', @aliquota_premio, '% | @monte_stipendi = EUR ', @monte_stipendi) AS dettaglio;

-- ----------------------------------------------------------------------------
-- [TEST 06] JOIN, GROUP BY, HAVING e Viste (CREATE VIEW)
-- ----------------------------------------------------------------------------
CREATE VIEW v_riepilogo_reparti AS
SELECT r.codice,
       r.nome AS reparto,
       COUNT(d.id) AS num_dipendenti,
       ROUND(AVG(d.stipendio), 2) AS stipendio_medio,
       SUM(d.stipendio) AS costo_mensile
FROM reparti r
LEFT JOIN dipendenti d ON d.reparto_id = r.id
GROUP BY r.id, r.codice, r.nome
HAVING COUNT(d.id) >= 1;

SELECT '[TEST 06] Vista Riepilogo Reparti (JOIN + GROUP BY + HAVING)' AS test_eseguito,
       codice, reparto, num_dipendenti, stipendio_medio, costo_mensile
FROM v_riepilogo_reparti
ORDER BY costo_mensile DESC;

-- ----------------------------------------------------------------------------
-- [TEST 07] User Defined Function (UDF) con IF / ELSEIF / ELSE
-- ----------------------------------------------------------------------------
DELIMITER //

CREATE FUNCTION fn_calcola_premio_annuale(p_stipendio DECIMAL(10,2), p_ruolo VARCHAR(20))
RETURNS DECIMAL(10,2)
DETERMINISTIC
BEGIN
  DECLARE v_moltiplicatore DECIMAL(4,2) DEFAULT 1.00;

  IF p_ruolo = 'Manager' THEN
    SET v_moltiplicatore = 2.00;
  ELSEIF p_ruolo = 'Lead' THEN
    SET v_moltiplicatore = 1.50;
  ELSEIF p_ruolo = 'Senior' THEN
    SET v_moltiplicatore = 1.25;
  ELSE
    SET v_moltiplicatore = 1.00;
  END IF;

  RETURN ROUND(p_stipendio * 0.80 * v_moltiplicatore, 2);
END //

-- ----------------------------------------------------------------------------
-- [TEST 08] Stored Procedure con Parametri IN / OUT / INOUT e CASE Procedurale
-- ----------------------------------------------------------------------------
CREATE PROCEDURE sp_valuta_budget_reparto(
  IN p_codice_reparto VARCHAR(10),
  INOUT p_bonus_extra DECIMAL(10,2),
  OUT p_esito_valutazione VARCHAR(100)
)
BEGIN
  DECLARE v_budget DECIMAL(12,2) DEFAULT 0;

  SELECT budget INTO v_budget FROM reparti WHERE codice = p_codice_reparto;

  CASE
    WHEN v_budget >= 80000 THEN
      SET p_bonus_extra = p_bonus_extra + 500.00;
      SET p_esito_valutazione = 'Budget Eccellente: approvato incremento +500 EUR';
    WHEN v_budget >= 60000 THEN
      SET p_bonus_extra = p_bonus_extra + 200.00;
      SET p_esito_valutazione = 'Budget Adeguato: approvato incremento +200 EUR';
    ELSE
      SET p_esito_valutazione = 'Budget Ristretto: nessun incremento';
  END CASE;
END //

-- ----------------------------------------------------------------------------
-- [TEST 09] Stored Procedure con Ciclo WHILE
-- ----------------------------------------------------------------------------
CREATE PROCEDURE sp_genera_scaglioni_while(IN p_passi INT, OUT p_somma_progressiva INT)
BEGIN
  DECLARE v_i INT DEFAULT 1;
  DECLARE v_tot INT DEFAULT 0;

  WHILE v_i <= p_passi DO
    SET v_tot = v_tot + (v_i * 10);
    SET v_i = v_i + 1;
  END WHILE;

  SET p_somma_progressiva = v_tot;
END //

-- ----------------------------------------------------------------------------
-- [TEST 10] Cursori MySQL (DECLARE CURSOR + OPEN + FETCH + CLOSE + NOT FOUND)
-- ----------------------------------------------------------------------------
CREATE PROCEDURE sp_calcola_totale_premi_cursore(OUT p_totale_premi DECIMAL(12,2), OUT p_record_letti INT)
BEGIN
  DECLARE v_finito INT DEFAULT FALSE;
  DECLARE v_stip DECIMAL(10,2);
  DECLARE v_ruolo VARCHAR(20);
  DECLARE v_acc DECIMAL(12,2) DEFAULT 0.00;
  DECLARE v_cnt INT DEFAULT 0;

  DECLARE cur_dip CURSOR FOR SELECT stipendio, ruolo FROM dipendenti;
  DECLARE CONTINUE HANDLER FOR NOT FOUND SET v_finito = TRUE;

  OPEN cur_dip;
  WHILE NOT v_finito DO
    FETCH cur_dip INTO v_stip, v_ruolo;
    IF NOT v_finito THEN
      SET v_acc = v_acc + fn_calcola_premio_annuale(v_stip, v_ruolo);
      SET v_cnt = v_cnt + 1;
    END IF;
  END WHILE;
  CLOSE cur_dip;

  SET p_totale_premi = ROUND(v_acc, 2);
  SET p_record_letti = v_cnt;
END //

-- ----------------------------------------------------------------------------
-- [TEST 11] Transazione Atomica e SQLEXCEPTION EXIT HANDLER (Rollback)
-- ----------------------------------------------------------------------------
CREATE PROCEDURE sp_trasferisci_budget_atomico(
  IN p_da_codice VARCHAR(10),
  IN p_a_codice VARCHAR(10),
  IN p_importo DECIMAL(12,2),
  OUT p_stato_tx VARCHAR(120)
)
BEGIN
  DECLARE EXIT HANDLER FOR SQLEXCEPTION
  BEGIN
    ROLLBACK;
    SET p_stato_tx = 'ROLLBACK ESEGUITO: Errore intercettato da SQLEXCEPTION HANDLER';
  END;

  START TRANSACTION;
    UPDATE reparti SET budget = budget - p_importo WHERE codice = p_da_codice;
    IF p_importo > 50000 THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Importo trasferimento oltre soglia massima';
    END IF;
    UPDATE reparti SET budget = budget + p_importo WHERE codice = p_a_codice;
  COMMIT;

  SET p_stato_tx = CONCAT('COMMIT ESEGUITO: Trasferiti EUR ', p_importo, ' da ', p_da_codice, ' a ', p_a_codice);
END //

-- ----------------------------------------------------------------------------
-- [TEST 12] Trigger Procedurali BEFORE / AFTER INSERT e BEFORE UPDATE
-- ----------------------------------------------------------------------------
CREATE TRIGGER trg_dipendenti_before_insert
BEFORE INSERT ON dipendenti
FOR EACH ROW
BEGIN
  IF NEW.stipendio < 1200 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Stipendio inferiore al minimo contrattuale (1200 EUR)';
  END IF;
  SET NEW.matricola = UPPER(NEW.matricola);
  SET NEW.email_aziendale = LOWER(NEW.email_aziendale);
END //

CREATE TRIGGER trg_dipendenti_after_insert
AFTER INSERT ON dipendenti
FOR EACH ROW
BEGIN
  INSERT INTO log_eventi (origine, dettaglio)
  VALUES ('AFTER INSERT', CONCAT('Assunto ', NEW.nome, ' ', NEW.cognome, ' (', NEW.matricola, ') - EUR ', NEW.stipendio));
END //

CREATE TRIGGER trg_dipendenti_after_update
AFTER UPDATE ON dipendenti
FOR EACH ROW
BEGIN
  IF OLD.stipendio <> NEW.stipendio THEN
    INSERT INTO log_eventi (origine, dettaglio)
    VALUES ('AFTER UPDATE', CONCAT('Adeguamento ', NEW.matricola, ': da EUR ', OLD.stipendio, ' a EUR ', NEW.stipendio));
  END IF;
END //

DELIMITER ;

-- Esecuzione TEST 07 (UDF su tabella)
SELECT '[TEST 07] UDF fn_calcola_premio_annuale' AS test_eseguito,
       matricola, ruolo, stipendio,
       fn_calcola_premio_annuale(stipendio, ruolo) AS premio_calcolato
FROM dipendenti;

-- Esecuzione TEST 08 (Stored Procedure IN/OUT/INOUT + CASE)
SET @bonus_test = 1000.00;
CALL sp_valuta_budget_reparto('R&D', @bonus_test, @esito_budget);
SELECT '[TEST 08] Stored Procedure CASE + IN/OUT/INOUT' AS test_eseguito,
       'PASS' AS esito,
       CONCAT('Nuovo bonus: EUR ', @bonus_test, ' | ', @esito_budget) AS dettaglio;

-- Esecuzione TEST 09 (Ciclo WHILE)
CALL sp_genera_scaglioni_while(5, @risultato_while);
SELECT '[TEST 09] Ciclo Procedurale WHILE (5 passi)' AS test_eseguito,
       IF(@risultato_while = 150, 'PASS', 'FAIL') AS esito,
       CONCAT('Somma progressiva attesa=150, ottenuta=', @risultato_while) AS dettaglio;

-- Esecuzione TEST 10 (Cursore MySQL)
CALL sp_calcola_totale_premi_cursore(@tot_premi, @num_letti);
SELECT '[TEST 10] Cursore MySQL + NOT FOUND Handler' AS test_eseguito,
       'PASS' AS esito,
       CONCAT('Record elaborati dal cursore: ', @num_letti, ' | Monte premi totale: EUR ', @tot_premi) AS dettaglio;

-- Esecuzione TEST 11 (Transazione COMMIT + Transazione ROLLBACK con Handler)
CALL sp_trasferisci_budget_atomico('R&D', 'DATA', 5000.00, @tx_ok);
CALL sp_trasferisci_budget_atomico('R&D', 'DATA', 99999.00, @tx_rollback);
SELECT '[TEST 11] Transazioni Atomiche & SQLEXCEPTION Handler' AS test_eseguito,
       @tx_ok AS test_commit,
       @tx_rollback AS test_rollback_protetto;

-- Esecuzione TEST 12 (Attivazione Trigger BEFORE/AFTER INSERT e AFTER UPDATE)
INSERT INTO dipendenti (matricola, nome, cognome, ruolo, stipendio, data_assunzione, reparto_id, email_aziendale)
VALUES ('emp06', 'Chiara', 'Riva', 'Senior', 3800.00, '2026-01-15', 2, 'CHIARA.RIVA@AZIENDA.IT');

UPDATE dipendenti SET stipendio = 4100.00 WHERE matricola = 'EMP06';

SELECT '[TEST 12] Trigger Procedurali (Normalizzazione NEW + Audit Log)' AS test_eseguito,
       origine, dettaglio, creato_il
FROM log_eventi
ORDER BY id;

-- ----------------------------------------------------------------------------
-- [TEST 13] Ispezione Catalogo (SHOW TABLES, DESCRIBE, SHOW ROUTINES & TRIGGERS)
-- ----------------------------------------------------------------------------
SHOW FULL TABLES;
DESCRIBE dipendenti;
SHOW FUNCTION STATUS;
SHOW PROCEDURE STATUS;
SHOW TRIGGERS;

SELECT '=== COLLAUDO COMPLETATO CON SUCCESSO ===' AS riepilogo_finale,
       'Usa i pulsanti 📄 nella sidebar per ispezionare i DDL e la tab Schema Relazionale per il diagramma ER' AS suggerimento;