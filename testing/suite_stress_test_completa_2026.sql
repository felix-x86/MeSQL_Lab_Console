-- =============================================================================
-- SUITE DI STRESS TEST COMPLETA — MeSql Lab Console (InnoDB & Procedural Engine)
-- =============================================================================
-- Copertura:
--  1. DDL InnoDB: AUTO_INCREMENT, ENUM, FK ON DELETE CASCADE/SET NULL, Indici
--  2. Transazioni esplicite (START TRANSACTION / COMMIT) e DML con Trigger
--  3. Trigger BEFORE INSERT / AFTER INSERT / BEFORE UPDATE / AFTER UPDATE / BEFORE DELETE / AFTER DELETE
--  4. Funzioni scalari utente (UDF) deterministiche e con query interne
--  5. Stored Procedure con parametri IN / OUT / INOUT, IF/ELSEIF/ELSE, WHILE, REPEAT, LOOP/LEAVE/ITERATE
--  6. Cursori SQL (DECLARE CURSOR, CONTINUE HANDLER FOR NOT FOUND, OPEN/FETCH/CLOSE)
--  7. SELECT ... INTO su variabili di sessione (@var) e variabili locali
--  8. CTE ricorsive (WITH RECURSIVE), Window Functions (RANK, ROW_NUMBER, SUM OVER)
--  9. Funzioni MySQL transpiled (CONCAT_WS, DATEDIFF, DATE_ADD, DATE_FORMAT, IF, LEFT/RIGHT)
-- 10. Tabella di riepilogo assertiva finale (PASS / FAIL su ogni singolo modulo)
-- =============================================================================

DROP DATABASE IF EXISTS stress_lab_pro;
CREATE DATABASE stress_lab_pro;
USE stress_lab_pro;

-- -----------------------------------------------------------------------------
-- SEZIONE 1: DDL & VINCOLI RELAZIONALI
-- -----------------------------------------------------------------------------
CREATE TABLE categorie (
  id INT AUTO_INCREMENT PRIMARY KEY,
  codice VARCHAR(16) NOT NULL UNIQUE,
  nome VARCHAR(80) NOT NULL,
  sconto_max_pct DECIMAL(5,2) NOT NULL DEFAULT 10.00
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE prodotti (
  id INT AUTO_INCREMENT PRIMARY KEY,
  sku VARCHAR(24) NOT NULL UNIQUE,
  nome VARCHAR(120) NOT NULL,
  categoria_id INT NOT NULL,
  prezzo DECIMAL(10,2) NOT NULL,
  giacenza INT NOT NULL DEFAULT 0,
  stato ENUM('ATTIVO', 'ESAURITO', 'SOSPESO') NOT NULL DEFAULT 'ATTIVO',
  aggiornato_il DATETIME DEFAULT NOW(),
  INDEX idx_prod_cat (categoria_id),
  CONSTRAINT fk_prod_cat FOREIGN KEY (categoria_id)
    REFERENCES categorie(id) ON DELETE RESTRICT
) ENGINE=InnoDB;

CREATE TABLE ordini (
  id INT AUTO_INCREMENT PRIMARY KEY,
  codice_ordine VARCHAR(30) NOT NULL UNIQUE,
  cliente VARCHAR(100) NOT NULL,
  totale_netto DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  totale_ivato DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  stato ENUM('BOZZA', 'CONFERMATO', 'ANNULLATO') NOT NULL DEFAULT 'BOZZA',
  creato_il DATE NOT NULL
) ENGINE=InnoDB;

CREATE TABLE righe_ordine (
  id INT AUTO_INCREMENT PRIMARY KEY,
  ordine_id INT NOT NULL,
  prodotto_id INT NOT NULL,
  quantita INT NOT NULL,
  prezzo_unitario DECIMAL(10,2) NOT NULL,
  subtotale DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  CONSTRAINT fk_riga_ordine FOREIGN KEY (ordine_id)
    REFERENCES ordini(id) ON DELETE CASCADE,
  CONSTRAINT fk_riga_prod FOREIGN KEY (prodotto_id)
    REFERENCES prodotti(id) ON DELETE RESTRICT
) ENGINE=InnoDB;

CREATE TABLE audit_eventi (
  id INT AUTO_INCREMENT PRIMARY KEY,
  entita VARCHAR(40) NOT NULL,
  azione VARCHAR(30) NOT NULL,
  dettaglio VARCHAR(255) NOT NULL,
  registrato_il DATETIME DEFAULT NOW()
) ENGINE=InnoDB;

-- -----------------------------------------------------------------------------
-- SEZIONE 2: TRIGGER PROCEDURALI (BEFORE/AFTER INSERT, UPDATE, DELETE)
-- -----------------------------------------------------------------------------
DELIMITER //

-- 2.1 BEFORE INSERT su righe_ordine: calcola subtotale e aggiorna stato prodotto
CREATE TRIGGER trg_righe_before_ins
BEFORE INSERT ON righe_ordine
FOR EACH ROW
BEGIN
  DECLARE v_prezzo DECIMAL(10,2);
  SELECT prezzo INTO v_prezzo FROM prodotti WHERE id = NEW.prodotto_id;
  IF NEW.prezzo_unitario IS NULL OR NEW.prezzo_unitario <= 0 THEN
    SET NEW.prezzo_unitario = v_prezzo;
  END IF;
  SET NEW.subtotale = ROUND(NEW.quantita * NEW.prezzo_unitario, 2);
END //

-- 2.2 AFTER INSERT su righe_ordine: scala giacenza, ricalcola totali ordine e logga audit
CREATE TRIGGER trg_righe_after_ins
AFTER INSERT ON righe_ordine
FOR EACH ROW
BEGIN
  UPDATE prodotti
  SET giacenza = giacenza - NEW.quantita,
      stato = IF(giacenza - NEW.quantita <= 0, 'ESAURITO', 'ATTIVO'),
      aggiornato_il = NOW()
  WHERE id = NEW.prodotto_id;

  UPDATE ordini
  SET totale_netto = totale_netto + NEW.subtotale,
      totale_ivato = ROUND((totale_netto + NEW.subtotale) * 1.22, 2)
  WHERE id = NEW.ordine_id;

  INSERT INTO audit_eventi (entita, azione, dettaglio)
  VALUES ('righe_ordine', 'INSERT', CONCAT('Ordine #', NEW.ordine_id, ' -> Prod #', NEW.prodotto_id, ' x', NEW.quantita));
END //

-- 2.3 BEFORE UPDATE su righe_ordine: ricalcola subtotale se cambia quantita o prezzo
CREATE TRIGGER trg_righe_before_upd
BEFORE UPDATE ON righe_ordine
FOR EACH ROW
BEGIN
  SET NEW.subtotale = ROUND(NEW.quantita * NEW.prezzo_unitario, 2);
END //

-- 2.4 AFTER UPDATE su righe_ordine: riallinea differenziale giacenza e totali ordine
CREATE TRIGGER trg_righe_after_upd
AFTER UPDATE ON righe_ordine
FOR EACH ROW
BEGIN
  DECLARE v_delta_qta INT;
  DECLARE v_delta_sub DECIMAL(12,2);
  SET v_delta_qta = NEW.quantita - OLD.quantita;
  SET v_delta_sub = NEW.subtotale - OLD.subtotale;

  UPDATE prodotti
  SET giacenza = giacenza - v_delta_qta,
      stato = IF(giacenza - v_delta_qta <= 0, 'ESAURITO', 'ATTIVO')
  WHERE id = NEW.prodotto_id;

  UPDATE ordini
  SET totale_netto = ROUND(totale_netto + v_delta_sub, 2),
      totale_ivato = ROUND((totale_netto + v_delta_sub) * 1.22, 2)
  WHERE id = NEW.ordine_id;

  INSERT INTO audit_eventi (entita, azione, dettaglio)
  VALUES ('righe_ordine', 'UPDATE', CONCAT('Riga #', NEW.id, ' delta_qta=', v_delta_qta));
END //

-- 2.5 AFTER DELETE su righe_ordine: ripristina giacenza e storna importo ordine
CREATE TRIGGER trg_righe_after_del
AFTER DELETE ON righe_ordine
FOR EACH ROW
BEGIN
  UPDATE prodotti
  SET giacenza = giacenza + OLD.quantita,
      stato = IF(giacenza + OLD.quantita > 0, 'ATTIVO', 'ESAURITO')
  WHERE id = OLD.prodotto_id;

  UPDATE ordini
  SET totale_netto = ROUND(totale_netto - OLD.subtotale, 2),
      totale_ivato = ROUND((totale_netto - OLD.subtotale) * 1.22, 2)
  WHERE id = OLD.ordine_id;

  INSERT INTO audit_eventi (entita, azione, dettaglio)
  VALUES ('righe_ordine', 'DELETE', CONCAT('Stornata riga #', OLD.id, ' qta=', OLD.quantita));
END //

-- -----------------------------------------------------------------------------
-- SEZIONE 3: FUNZIONI UTENTE (UDF)
-- -----------------------------------------------------------------------------
CREATE FUNCTION fn_calcola_sconto(p_importo DECIMAL(12,2), p_livello VARCHAR(20))
RETURNS DECIMAL(12,2)
DETERMINISTIC
BEGIN
  DECLARE v_aliquota DECIMAL(5,2);
  IF p_livello = 'GOLD' THEN
    SET v_aliquota = 0.15;
  ELSEIF p_livello = 'SILVER' THEN
    SET v_aliquota = 0.08;
  ELSE
    SET v_aliquota = 0.02;
  END IF;
  RETURN ROUND(p_importo * (1 - v_aliquota), 2);
END //

CREATE FUNCTION fn_valore_magazzino_categoria(p_cat_codice VARCHAR(16))
RETURNS DECIMAL(14,2)
READS SQL DATA
BEGIN
  DECLARE v_tot DECIMAL(14,2) DEFAULT 0.00;
  SELECT COALESCE(SUM(p.prezzo * p.giacenza), 0.00)
  INTO v_tot
  FROM prodotti p
  JOIN categorie c ON c.id = p.categoria_id
  WHERE c.codice = p_cat_codice;
  RETURN ROUND(v_tot, 2);
END //

-- -----------------------------------------------------------------------------
-- SEZIONE 4: STORED PROCEDURE (IN/OUT/INOUT, LOOP, WHILE, REPEAT, CURSORI)
-- -----------------------------------------------------------------------------
CREATE PROCEDURE sp_riordino_automatico(
  IN p_soglia INT,
  IN p_lotto INT,
  INOUT p_budget DECIMAL(12,2),
  OUT p_riordinati INT
)
BEGIN
  DECLARE v_done INT DEFAULT 0;
  DECLARE v_id INT;
  DECLARE v_prezzo DECIMAL(10,2);
  DECLARE v_giacenza INT;
  DECLARE v_costo_lotto DECIMAL(12,2);

  DECLARE cur_scorte CURSOR FOR
    SELECT id, prezzo, giacenza
    FROM prodotti
    WHERE giacenza < p_soglia
    ORDER BY giacenza ASC, id ASC;

  DECLARE CONTINUE HANDLER FOR NOT FOUND SET v_done = 1;

  SET p_riordinati = 0;
  OPEN cur_scorte;

  ciclo_scorte: LOOP
    FETCH cur_scorte INTO v_id, v_prezzo, v_giacenza;
    IF v_done = 1 THEN
      LEAVE ciclo_scorte;
    END IF;

    SET v_costo_lotto = ROUND(v_prezzo * 0.60 * p_lotto, 2);
    IF p_budget < v_costo_lotto THEN
      ITERATE ciclo_scorte;
    END IF;

    UPDATE prodotti
    SET giacenza = giacenza + p_lotto,
        stato = 'ATTIVO'
    WHERE id = v_id;

    SET p_budget = ROUND(p_budget - v_costo_lotto, 2);
    SET p_riordinati = p_riordinati + 1;
  END LOOP ciclo_scorte;

  CLOSE cur_scorte;
END //

CREATE PROCEDURE sp_test_cicli_nidificati(IN p_n INT, OUT p_somma_dispari INT, OUT p_fattoriale INT)
BEGIN
  DECLARE i INT DEFAULT 0;
  DECLARE j INT DEFAULT 1;
  SET p_somma_dispari = 0;
  SET p_fattoriale = 1;

  WHILE i < p_n DO
    SET i = i + 1;
    IF (i % 2) = 0 THEN
      -- salta i pari
      SET p_somma_dispari = p_somma_dispari;
    ELSE
      SET p_somma_dispari = p_somma_dispari + i;
    END IF;
  END WHILE;

  REPEAT
    SET p_fattoriale = p_fattoriale * j;
    SET j = j + 1;
  UNTIL j > p_n END REPEAT;
END //

DELIMITER ;

-- -----------------------------------------------------------------------------
-- SEZIONE 5: POPOLAMENTO DATI E VERIFICA TRIGGER + TRANSAZIONI
-- -----------------------------------------------------------------------------
INSERT INTO categorie (codice, nome, sconto_max_pct) VALUES
  ('HW', 'Hardware & Server', 15.00),
  ('NET', 'Networking & Sicurezza', 12.50),
  ('SW', 'Licenze Software', 20.00);

INSERT INTO prodotti (sku, nome, categoria_id, prezzo, giacenza) VALUES
  ('SRV-01', 'Nodo Rack Xeon 32C', 1, 2400.00, 5),
  ('SSD-02', 'NVMe Enterprise 4TB', 1, 450.00, 12),
  ('FW-03',  'Firewall UTM 10Gbps', 2, 1100.00, 2),
  ('SW-04',  'Suite Backup Pro 1Y', 3, 300.00, 20);

START TRANSACTION;
INSERT INTO ordini (codice_ordine, cliente, stato, creato_il) VALUES
  ('ORD-2026-001', 'Alfa Sistemi Srl', 'CONFERMATO', '2026-11-10'),
  ('ORD-2026-002', 'Beta Logistica SpA', 'CONFERMATO', '2026-11-25');

-- Trigger BEFORE/AFTER INSERT in azione (FW-03 passa da 2 a 0 -> ESAURITO)
INSERT INTO righe_ordine (ordine_id, prodotto_id, quantita, prezzo_unitario) VALUES
  (1, 1, 2, 0),
  (1, 3, 2, 1100.00),
  (2, 2, 4, 450.00),
  (2, 4, 3, 300.00);
COMMIT;

-- Verifica BEFORE/AFTER UPDATE su righe_ordine (da 4 SSD a 6 SSD -> delta +2)
UPDATE righe_ordine SET quantita = 6 WHERE ordine_id = 2 AND prodotto_id = 2;

-- Verifica AFTER DELETE su righe_ordine (storno licenze SW-04 su ordine 2)
DELETE FROM righe_ordine WHERE ordine_id = 2 AND prodotto_id = 4;

-- -----------------------------------------------------------------------------
-- SEZIONE 6: TEST PROCEDURALI, CURSORI, VARIABILI DI SESSIONE E SELECT INTO
-- -----------------------------------------------------------------------------
SET @budget_riordino = 3000.00;
SET @num_riordinati = 0;
CALL sp_riordino_automatico(5, 3, @budget_riordino, @num_riordinati);

SET @somma_disp = 0;
SET @fatt_5 = 0;
CALL sp_test_cicli_nidificati(5, @somma_disp, @fatt_5);

SELECT totale_netto, totale_ivato
INTO @ord1_netto, @ord1_ivato
FROM ordini
WHERE codice_ordine = 'ORD-2026-001';

-- -----------------------------------------------------------------------------
-- SEZIONE 7: QUERY ANALITICHE (CTE RICORSIVE, WINDOW FUNCTIONS, FUNZIONI MYSQL)
-- -----------------------------------------------------------------------------
WITH RECURSIVE calendario_test(giorno_num, data_rif) AS (
  SELECT 1, DATE('2026-12-01')
  UNION ALL
  SELECT giorno_num + 1, DATE_ADD(data_rif, INTERVAL 1 DAY)
  FROM calendario_test
  WHERE giorno_num < 5
)
SELECT
  giorno_num,
  DATE_FORMAT(data_rif, '%Y-%m-%d') AS data_fmt,
  DATEDIFF(data_rif, '2026-12-01') AS diff_giorni
FROM calendario_test;

SELECT
  c.codice AS categoria,
  p.sku,
  p.nome,
  p.giacenza,
  p.stato,
  fn_calcola_sconto(p.prezzo, 'GOLD') AS prezzo_gold,
  RANK() OVER (PARTITION BY c.codice ORDER BY p.prezzo DESC) AS rank_prezzo_cat,
  SUM(p.prezzo * p.giacenza) OVER (PARTITION BY c.codice) AS valore_cat_window
FROM prodotti p
JOIN categorie c ON c.id = p.categoria_id
ORDER BY c.codice, rank_prezzo_cat;

-- -----------------------------------------------------------------------------
-- SEZIONE 8: REPORT DI VERIFICA AUTOMATICA (ASSERTION SUITE)
-- -----------------------------------------------------------------------------
SELECT '01. Trigger INSERT + Totali Ordine 1' AS test_case,
       CONCAT_WS(' / ', CONCAT('Netto=', @ord1_netto), CONCAT('Ivato=', @ord1_ivato)) AS valore_ottenuto,
       IF(@ord1_netto = 7000 AND @ord1_ivato = 8540, 'PASS', 'FAIL') AS esito
UNION ALL
SELECT '02. Trigger UPDATE + DELETE Ordine 2',
       (SELECT CONCAT('Netto=', totale_netto) FROM ordini WHERE codice_ordine = 'ORD-2026-002'),
       IF((SELECT totale_netto FROM ordini WHERE codice_ordine = 'ORD-2026-002') = 2700, 'PASS', 'FAIL')
UNION ALL
SELECT '03. Cursore + INOUT/OUT (sp_riordino_automatico)',
       CONCAT('Riordinati=', @num_riordinati, ', BudgetResiduo=', @budget_riordino),
       IF(@num_riordinati = 1 AND @budget_riordino = 1020, 'PASS', 'FAIL')
UNION ALL
SELECT '04. Cicli WHILE + REPEAT nidificati',
       CONCAT('Dispari(1..5)=', @somma_disp, ', 5!=', @fatt_5),
       IF(@somma_disp = 9 AND @fatt_5 = 120, 'PASS', 'FAIL')
UNION ALL
SELECT '05. UDF con query interne (fn_valore_magazzino_categoria)',
       CONCAT('Valore HW=', fn_valore_magazzino_categoria('HW')),
       IF(fn_valore_magazzino_categoria('HW') = 9900, 'PASS', 'FAIL')
UNION ALL
SELECT '06. Audit log trigger completo (INSERT+UPDATE+DELETE)',
       CONCAT('Eventi registrati=', (SELECT COUNT(*) FROM audit_eventi)),
       IF((SELECT COUNT(*) FROM audit_eventi) = 6, 'PASS', 'FAIL');

-- -----------------------------------------------------------------------------
-- SEZIONE 9: ESTENSIONE STRESS TEST (VINCOLI FK, ROLLBACK, SIGNAL, CTE, WINDOW)
-- -----------------------------------------------------------------------------
DELIMITER //

CREATE PROCEDURE sp_test_rollback_e_signal(IN p_ordine_id INT, OUT p_esito_tx VARCHAR(40))
BEGIN
  DECLARE EXIT HANDLER FOR SQLEXCEPTION
  BEGIN
    ROLLBACK;
    SET p_esito_tx = 'ROLLED_BACK_OK';
  END;

  START TRANSACTION;
  INSERT INTO audit_eventi (entita, azione, dettaglio)
  VALUES ('tx_test', 'STEP_1', CONCAT('Tentativo su ordine #', p_ordine_id));

  IF p_ordine_id <= 0 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'ID ordine non valido';
  END IF;

  COMMIT;
  SET p_esito_tx = 'COMMITTED';
END //

CREATE PROCEDURE sp_test_case_e_handler(IN p_sku VARCHAR(24), OUT p_fascia VARCHAR(30))
BEGIN
  DECLARE v_prezzo DECIMAL(10,2) DEFAULT -1;
  DECLARE CONTINUE HANDLER FOR NOT FOUND SET v_prezzo = NULL;

  SELECT prezzo INTO v_prezzo FROM prodotti WHERE sku = p_sku;

  CASE
    WHEN v_prezzo IS NULL THEN SET p_fascia = 'NON_TROVATO';
    WHEN v_prezzo >= 1500 THEN SET p_fascia = 'ENTERPRISE';
    WHEN v_prezzo >= 500 THEN SET p_fascia = 'MID_MARKET';
    ELSE SET p_fascia = 'ENTRY';
  END CASE;
END //

DELIMITER ;

-- Esecuzione test aggiuntivi
SET @tx_res = '';
CALL sp_test_rollback_e_signal(-99, @tx_res);

SET @fascia_srv = '';
SET @fascia_miss = '';
CALL sp_test_case_e_handler('SRV-01', @fascia_srv);
CALL sp_test_case_e_handler('SKU-INESISTENTE', @fascia_miss);

-- Verifica ON DELETE CASCADE eliminando Ordine 2 (deve eliminare le sue righe e ripristinare SSD-02)
DELETE FROM ordini WHERE codice_ordine = 'ORD-2026-002';

-- Verifica INSERT IGNORE + ON DUPLICATE KEY UPDATE
INSERT IGNORE INTO categorie (codice, nome, sconto_max_pct) VALUES ('HW', 'Duplicato Ignorato', 99.00);
INSERT INTO categorie (codice, nome, sconto_max_pct)
VALUES ('SW', 'Licenze Software Enterprise', 25.00)
ON DUPLICATE KEY UPDATE nome = VALUES(nome), sconto_max_pct = VALUES(sconto_max_pct);

-- Report completo 18 asserzioni
WITH RECURSIVE seq(n) AS (
  SELECT 1
  UNION ALL
  SELECT n + 1 FROM seq WHERE n < 10
),
ranked_prod AS (
  SELECT sku,
         RANK() OVER (ORDER BY prezzo DESC) AS rnk
  FROM prodotti
)
SELECT codice_test, area, esito, ottenuto
FROM (
  SELECT 7 AS ord, '07. UDF Deterministica (fn_calcola_sconto GOLD)' AS codice_test, 'UDF' AS area,
         IF(fn_calcola_sconto(1000.00, 'GOLD') = 850.00, 'PASS', 'FAIL') AS esito,
         CAST(fn_calcola_sconto(1000.00, 'GOLD') AS CHAR) AS ottenuto
  UNION ALL
  SELECT 8, '08. Transazione + SIGNAL + EXIT HANDLER ROLLBACK', 'TX/HANDLER',
         IF(@tx_res = 'ROLLED_BACK_OK' AND (SELECT COUNT(*) FROM audit_eventi WHERE entita = 'tx_test') = 0, 'PASS', 'FAIL'),
         @tx_res
  UNION ALL
  SELECT 9, '09. CASE procedurale + CONTINUE HANDLER NOT FOUND', 'FLOW/HANDLER',
         IF(@fascia_srv = 'ENTERPRISE' AND @fascia_miss = 'NON_TROVATO', 'PASS', 'FAIL'),
         CONCAT(@fascia_srv, ' / ', @fascia_miss)
  UNION ALL
  SELECT 10, '10. Vincolo FK ON DELETE CASCADE (ordini -> righe)', 'DDL/FK',
         IF((SELECT COUNT(*) FROM righe_ordine WHERE ordine_id = 2) = 0, 'PASS', 'FAIL'),
         CONCAT('Righe residue ord 2=', (SELECT COUNT(*) FROM righe_ordine WHERE ordine_id = 2))
  UNION ALL
  SELECT 11, '11. INSERT IGNORE su chiave UNIQUE', 'DML/UNIQUE',
         IF((SELECT nome FROM categorie WHERE codice = 'HW') = 'Hardware & Server', 'PASS', 'FAIL'),
         (SELECT nome FROM categorie WHERE codice = 'HW')
  UNION ALL
  SELECT 12, '12. ON DUPLICATE KEY UPDATE (upsert categorie)', 'DML/UPSERT',
         IF((SELECT sconto_max_pct FROM categorie WHERE codice = 'SW') = 25.00, 'PASS', 'FAIL'),
         CAST((SELECT sconto_max_pct FROM categorie WHERE codice = 'SW') AS CHAR)
  UNION ALL
  SELECT 13, '13. CTE Ricorsiva (somma 1..10 = 55)', 'CTE',
         IF((SELECT SUM(n) FROM seq) = 55, 'PASS', 'FAIL'),
         CAST((SELECT SUM(n) FROM seq) AS CHAR)
  UNION ALL
  SELECT 14, '14. Window Function RANK() OVER (ORDER BY prezzo DESC)', 'WINDOW',
         IF((SELECT rnk FROM ranked_prod WHERE sku = 'SRV-01') = 1, 'PASS', 'FAIL'),
         CONCAT('Rank SRV-01=', (SELECT rnk FROM ranked_prod WHERE sku = 'SRV-01'))
  UNION ALL
  SELECT 15, '15. Funzioni Date MySQL (DATE_ADD + DATEDIFF)', 'FUNCTIONS',
         IF(DATEDIFF(DATE_ADD('2026-12-01', INTERVAL 15 DAY), '2026-12-01') = 15, 'PASS', 'FAIL'),
         CAST(DATEDIFF(DATE_ADD('2026-12-01', INTERVAL 15 DAY), '2026-12-01') AS CHAR)
  UNION ALL
  SELECT 16, '16. Funzioni Stringa MySQL (LEFT, RIGHT, CHAR_LENGTH)', 'FUNCTIONS',
         IF(LEFT('ORD-2026-001', 3) = 'ORD' AND RIGHT('ORD-2026-001', 3) = '001' AND CHAR_LENGTH('ORD-2026-001') = 12, 'PASS', 'FAIL'),
         CONCAT(LEFT('ORD-2026-001', 3), '..', RIGHT('ORD-2026-001', 3))
  UNION ALL
  SELECT 17, '17. Trigger stato prodotto ESAURITO -> ATTIVO dopo riordino', 'TRIGGER',
         IF((SELECT CONCAT(giacenza, ':', stato) FROM prodotti WHERE sku = 'FW-03') = '3:ATTIVO', 'PASS', 'FAIL'),
         (SELECT CONCAT(giacenza, ':', stato) FROM prodotti WHERE sku = 'FW-03')
  UNION ALL
  SELECT 18, '18. Integrita referenziale globale (0 righe orfane)', 'INTEGRITY',
         IF((SELECT COUNT(*) FROM righe_ordine r LEFT JOIN ordini o ON o.id = r.ordine_id WHERE o.id IS NULL) = 0, 'PASS', 'FAIL'),
         '0 orfani'
) t
ORDER BY ord;
