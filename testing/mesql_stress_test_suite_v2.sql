-- ============================================================================
-- MESQL LAB - SUITE DI STRESS TEST INTENSIVA & REGRESSIONE COMPLETA
-- Copertura: DDL, DML, DQL (CTE, Window, Subquery, Join, Aggregazioni, Set Ops),
--            Transazioni (COMMIT/ROLLBACK/SAVEPOINT), Funzioni (UDF & Built-in),
--            Trigger (BEFORE/AFTER INSERT/UPDATE/DELETE + SIGNAL),
--            Stored Procedure, Cursori, Controlli di flusso (IF, CASE, WHILE, LEAVE/ITERATE),
--            Viste (VIEW), Variabili di sessione (@var) e SELECT ... INTO.
--
-- Caratteristiche chiave:
-- 1. Persistenza storica delle esecuzioni: `stress_test_runs` (run_id progressivo)
--    e `stress_test_results` (dettagli di ogni test per run_id).
-- 2. Può essere eseguita più volte nello stesso DB senza perdere lo storico delle
--    esecuzioni precedenti (ricrea solo le tabelle operative del dominio).
-- 3. In fondo genera automaticamente il REPORT TABULARE esportabile in CSV/JSON/XML.
-- ============================================================================

CREATE DATABASE IF NOT EXISTS mesql_stress_suite;
USE mesql_stress_suite;

-- ============================================================================
-- SEZIONE 0: TABELLE PERSISTENTI PER STORICO ESECUZIONI E REPORTISTICA BUG
-- (NON vengono droppate tra un'esecuzione e l'altra per mantenere il progressivo)
-- ============================================================================
CREATE TABLE IF NOT EXISTS stress_test_runs (
    run_id INT AUTO_INCREMENT PRIMARY KEY,
    started_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    finished_at DATETIME NULL,
    total_tests INT DEFAULT 0,
    passed_tests INT DEFAULT 0,
    failed_tests INT DEFAULT 0,
    pass_rate_pct DECIMAL(5,2) DEFAULT 0.00,
    notes VARCHAR(255)
);

CREATE TABLE IF NOT EXISTS stress_test_results (
    result_id INT AUTO_INCREMENT PRIMARY KEY,
    run_id INT NOT NULL,
    test_seq INT NOT NULL,
    area VARCHAR(40) NOT NULL,
    test_code VARCHAR(40) NOT NULL,
    test_name VARCHAR(160) NOT NULL,
    status VARCHAR(10) NOT NULL,
    expected_val TEXT,
    actual_val TEXT,
    diagnostic_detail TEXT,
    executed_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (run_id) REFERENCES stress_test_runs(run_id) ON DELETE CASCADE
);

-- Registra una nuova run con ID progressivo auto-incrementale
INSERT INTO stress_test_runs (notes)
VALUES ('Full Stress Suite: DDL, DML, DQL, TX, UDF, Triggers, Procs, Cursors, Flow Control, Views');

SET @current_run_id = LAST_INSERT_ID();
SET @test_seq = 0;

-- ============================================================================
-- SEZIONE 1: RESET DELLE TABELLE OPERATIVE E ROUTINE DELL'AMBIENTE DI TEST
-- ============================================================================
DROP VIEW IF EXISTS v_account_summary;
DROP VIEW IF EXISTS v_category_ledger_stats;

DROP TRIGGER IF EXISTS trg_tx_before_insert;
DROP TRIGGER IF EXISTS trg_tx_after_insert;
DROP TRIGGER IF EXISTS trg_tx_before_update;
DROP TRIGGER IF EXISTS trg_tx_after_delete;

DROP PROCEDURE IF EXISTS sp_assert_test;
DROP PROCEDURE IF EXISTS sp_seed_bulk_movements;
DROP PROCEDURE IF EXISTS sp_transfer_funds;
DROP PROCEDURE IF EXISTS sp_reconcile_with_cursor;
DROP PROCEDURE IF EXISTS sp_test_flow_control;

DROP FUNCTION IF EXISTS fn_calc_fee;
DROP FUNCTION IF EXISTS fn_risk_tier;
DROP FUNCTION IF EXISTS fn_factorial_while;

DROP TABLE IF EXISTS audit_log;
DROP TABLE IF EXISTS ledger_entries;
DROP TABLE IF EXISTS accounts;
DROP TABLE IF EXISTS customers;
DROP TABLE IF EXISTS ddl_temp_probe;

-- ============================================================================
-- SEZIONE 2: STORED PROCEDURE DI ASSERZIONE E REGISTRAZIONE RISULTATI
-- ============================================================================
DELIMITER //

CREATE PROCEDURE sp_assert_test(
    IN p_run_id INT,
    IN p_area VARCHAR(40),
    IN p_code VARCHAR(40),
    IN p_name VARCHAR(160),
    IN p_passed INT,
    IN p_expected TEXT,
    IN p_actual TEXT,
    IN p_detail TEXT
)
BEGIN
    DECLARE v_status VARCHAR(10);
    SET @test_seq = @test_seq + 1;

    IF p_passed = 1 THEN
        SET v_status = 'PASS';
    ELSE
        SET v_status = 'FAIL';
    END IF;

    INSERT INTO stress_test_results (
        run_id, test_seq, area, test_code, test_name,
        status, expected_val, actual_val, diagnostic_detail
    ) VALUES (
        p_run_id, @test_seq, p_area, p_code, p_name,
        v_status, p_expected, p_actual, p_detail
    );
END //

DELIMITER ;

-- ============================================================================
-- SEZIONE 3: TEST INTENSIVO DDL (CREATE, INDEX, FK, CHECK, ENUM, ALTER TABLE)
-- ============================================================================
CREATE TABLE customers (
    customer_id INT AUTO_INCREMENT PRIMARY KEY,
    full_name VARCHAR(100) NOT NULL,
    email VARCHAR(120) NOT NULL UNIQUE,
    segment ENUM('RETAIL', 'BUSINESS', 'VIP') DEFAULT 'RETAIL',
    credit_score INT DEFAULT 600 CHECK (credit_score BETWEEN 300 AND 900),
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE accounts (
    account_id INT AUTO_INCREMENT PRIMARY KEY,
    customer_id INT NOT NULL,
    iban VARCHAR(34) NOT NULL UNIQUE,
    currency CHAR(3) DEFAULT 'EUR',
    balance DECIMAL(14,2) NOT NULL DEFAULT 0.00,
    overdraft_limit DECIMAL(14,2) NOT NULL DEFAULT 0.00,
    status ENUM('ACTIVE', 'FROZEN', 'CLOSED') DEFAULT 'ACTIVE',
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_accounts_customer (customer_id),
    CONSTRAINT fk_accounts_customer FOREIGN KEY (customer_id)
        REFERENCES customers(customer_id) ON DELETE CASCADE
);

CREATE TABLE ledger_entries (
    entry_id INT AUTO_INCREMENT PRIMARY KEY,
    account_id INT NOT NULL,
    tx_type ENUM('CREDIT', 'DEBIT', 'FEE', 'REFUND') NOT NULL,
    category VARCHAR(40) NOT NULL,
    amount DECIMAL(14,2) NOT NULL CHECK (amount > 0),
    fee_applied DECIMAL(14,2) NOT NULL DEFAULT 0.00,
    description VARCHAR(200),
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_ledger_acc_cat (account_id, category),
    CONSTRAINT fk_ledger_account FOREIGN KEY (account_id)
        REFERENCES accounts(account_id) ON DELETE CASCADE
);

CREATE TABLE audit_log (
    audit_id INT AUTO_INCREMENT PRIMARY KEY,
    entity_name VARCHAR(50) NOT NULL,
    entity_id INT NOT NULL,
    action_type VARCHAR(30) NOT NULL,
    old_amount DECIMAL(14,2) NULL,
    new_amount DECIMAL(14,2) NULL,
    note VARCHAR(255),
    logged_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- Tabella sonda per test DDL intensivi: ADD COLUMN, MODIFY, CHANGE, DROP TABLE
CREATE TABLE ddl_temp_probe (
    id INT AUTO_INCREMENT PRIMARY KEY,
    legacy_code VARCHAR(20) NOT NULL,
    raw_note VARCHAR(50)
);

INSERT INTO ddl_temp_probe (legacy_code, raw_note) VALUES ('A01', 'prima riga'), ('B02', 'seconda riga');

ALTER TABLE ddl_temp_probe ADD COLUMN extra_flag INT DEFAULT 1;
ALTER TABLE ddl_temp_probe MODIFY COLUMN raw_note VARCHAR(255) NOT NULL;
ALTER TABLE ddl_temp_probe CHANGE COLUMN legacy_code probe_code VARCHAR(40) NOT NULL;

SET @ddl_probe_cnt = 0;
SET @ddl_probe_code = '';
SELECT COUNT(*), MAX(probe_code) INTO @ddl_probe_cnt, @ddl_probe_code FROM ddl_temp_probe;

CALL sp_assert_test(
    @current_run_id, 'DDL', 'DDL-01',
    'ALTER TABLE ADD / MODIFY / CHANGE preservando i dati esistenti',
    IF(@ddl_probe_cnt = 2 AND @ddl_probe_code = 'B02', 1, 0),
    'count=2, max(probe_code)=B02',
    CONCAT('count=', @ddl_probe_cnt, ', max(probe_code)=', COALESCE(@ddl_probe_code, 'NULL')),
    'Verifica alterazione colonne su tabella popolata'
);

DROP TABLE ddl_temp_probe;

SET @ddl_dropped_exists = 0;
SELECT COUNT(*) INTO @ddl_dropped_exists
FROM sqlite_master
WHERE type = 'table' AND name = 'ddl_temp_probe';

CALL sp_assert_test(
    @current_run_id, 'DDL', 'DDL-02',
    'DROP TABLE rimuove correttamente la tabella dal catalogo',
    IF(@ddl_dropped_exists = 0, 1, 0),
    '0',
    CAST(@ddl_dropped_exists AS CHAR),
    'Controllo catalogo dopo DROP TABLE ddl_temp_probe'
);

-- ============================================================================
-- SEZIONE 4: FUNZIONI UTENTE (UDF) CON IF, CASE E CICLO WHILE
-- ============================================================================
DELIMITER //

CREATE FUNCTION fn_calc_fee(p_amount DECIMAL(14,2), p_segment VARCHAR(20))
RETURNS DECIMAL(14,2)
DETERMINISTIC
BEGIN
    DECLARE v_rate DECIMAL(6,4) DEFAULT 0.0200;
    DECLARE v_fee DECIMAL(14,2) DEFAULT 0.00;

    IF p_segment = 'VIP' THEN
        SET v_rate = 0.0050;
    ELSEIF p_segment = 'BUSINESS' THEN
        SET v_rate = 0.0100;
    ELSE
        SET v_rate = 0.0200;
    END IF;

    SET v_fee = ROUND(p_amount * v_rate, 2);

    IF v_fee < 0.50 AND p_amount > 0 THEN
        SET v_fee = 0.50;
    END IF;

    RETURN v_fee;
END //

CREATE FUNCTION fn_risk_tier(p_balance DECIMAL(14,2), p_score INT)
RETURNS VARCHAR(20)
DETERMINISTIC
BEGIN
    RETURN CASE
        WHEN p_balance < 0 OR p_score < 500 THEN 'HIGH_RISK'
        WHEN p_balance >= 5000 AND p_score >= 750 THEN 'PRIME'
        WHEN p_balance >= 1000 THEN 'STANDARD'
        ELSE 'WATCHLIST'
    END;
END //

CREATE FUNCTION fn_factorial_while(p_n INT)
RETURNS INT
DETERMINISTIC
BEGIN
    DECLARE v_acc INT DEFAULT 1;
    DECLARE v_i INT DEFAULT 1;

    IF p_n IS NULL OR p_n < 0 THEN
        RETURN NULL;
    END IF;

    WHILE v_i <= p_n DO
        SET v_acc = v_acc * v_i;
        SET v_i = v_i + 1;
    END WHILE;

    RETURN v_acc;
END //

DELIMITER ;

SET @udf_fee_vip = fn_calc_fee(1000.00, 'VIP');
SET @udf_fee_min = fn_calc_fee(10.00, 'RETAIL');
SET @udf_tier_prime = fn_risk_tier(8500.00, 810);
SET @udf_fact_6 = fn_factorial_while(6);

CALL sp_assert_test(
    @current_run_id, 'UDF', 'UDF-01',
    'UDF con IF/ELSEIF e soglia minima (fn_calc_fee)',
    IF(@udf_fee_vip = 5.00 AND @udf_fee_min = 0.50, 1, 0),
    'vip=5.00, min=0.50',
    CONCAT('vip=', @udf_fee_vip, ', min=', @udf_fee_min),
    'Calcolo commissioni differenziate per segmento'
);

CALL sp_assert_test(
    @current_run_id, 'UDF', 'UDF-02',
    'UDF con espressione CASE searched (fn_risk_tier) e WHILE loop (fn_factorial_while)',
    IF(@udf_tier_prime = 'PRIME' AND @udf_fact_6 = 720, 1, 0),
    'tier=PRIME, 6!=720',
    CONCAT('tier=', COALESCE(@udf_tier_prime, 'NULL'), ', 6!=', COALESCE(@udf_fact_6, -1)),
    'Valutazione CASE e iterazione WHILE dentro funzione deterministica'
);

-- ============================================================================
-- SEZIONE 5: TRIGGER PROCEDURALI (BEFORE/AFTER INSERT, UPDATE, DELETE)
-- ============================================================================
DELIMITER //

-- BEFORE INSERT: calcola automaticamente fee_applied se non valorizzata
CREATE TRIGGER trg_tx_before_insert
BEFORE INSERT ON ledger_entries
FOR EACH ROW
BEGIN
    DECLARE v_seg VARCHAR(20) DEFAULT 'RETAIL';

    SELECT c.segment INTO v_seg
    FROM accounts a
    JOIN customers c ON c.customer_id = a.customer_id
    WHERE a.account_id = NEW.account_id;

    IF NEW.tx_type = 'DEBIT' AND (NEW.fee_applied IS NULL OR NEW.fee_applied = 0) THEN
        SET NEW.fee_applied = fn_calc_fee(NEW.amount, v_seg);
    END IF;
END //

-- AFTER INSERT: aggiorna saldo conto e scrive audit_log
CREATE TRIGGER trg_tx_after_insert
AFTER INSERT ON ledger_entries
FOR EACH ROW
BEGIN
    IF NEW.tx_type IN ('CREDIT', 'REFUND') THEN
        UPDATE accounts
        SET balance = balance + NEW.amount,
            updated_at = CURRENT_TIMESTAMP
        WHERE account_id = NEW.account_id;
    ELSE
        UPDATE accounts
        SET balance = balance - (NEW.amount + COALESCE(NEW.fee_applied, 0)),
            updated_at = CURRENT_TIMESTAMP
        WHERE account_id = NEW.account_id;
    END IF;

    INSERT INTO audit_log (entity_name, entity_id, action_type, old_amount, new_amount, note)
    VALUES ('ledger_entries', NEW.entry_id, CONCAT('INSERT_', NEW.tx_type), NULL, NEW.amount, NEW.category);
END //

-- BEFORE UPDATE: blocca la modifica dell'importo su movimenti già contabilizzati (oltre 10000)
CREATE TRIGGER trg_tx_before_update
BEFORE UPDATE ON ledger_entries
FOR EACH ROW
BEGIN
    IF OLD.amount <> NEW.amount AND OLD.amount >= 10000 THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Audit lock: movimenti >= 10000 non modificabili';
    END IF;
END //

-- AFTER DELETE: storna il saldo sul conto e traccia la cancellazione
CREATE TRIGGER trg_tx_after_delete
AFTER DELETE ON ledger_entries
FOR EACH ROW
BEGIN
    IF OLD.tx_type IN ('CREDIT', 'REFUND') THEN
        UPDATE accounts SET balance = balance - OLD.amount WHERE account_id = OLD.account_id;
    ELSE
        UPDATE accounts SET balance = balance + (OLD.amount + COALESCE(OLD.fee_applied, 0)) WHERE account_id = OLD.account_id;
    END IF;

    INSERT INTO audit_log (entity_name, entity_id, action_type, old_amount, new_amount, note)
    VALUES ('ledger_entries', OLD.entry_id, 'DELETE_REVERSAL', OLD.amount, 0.00, OLD.category);
END //

DELIMITER ;

-- ============================================================================
-- SEZIONE 6: DML INTENSIVO (INSERT MULTIPLI, INSERT IGNORE, ON DUPLICATE KEY, UPDATE, DELETE)
-- ============================================================================
INSERT INTO customers (customer_id, full_name, email, segment, credit_score) VALUES
    (1, 'Giulia Ferretti', 'giulia.ferretti@example.it', 'VIP', 840),
    (2, 'Marco Bellini', 'marco.bellini@example.it', 'BUSINESS', 760),
    (3, 'Elena Rinaldi', 'elena.rinaldi@example.it', 'RETAIL', 640),
    (4, 'Davide Conti', 'davide.conti@example.it', 'RETAIL', 480);

-- Test INSERT IGNORE su chiave duplicata
INSERT IGNORE INTO customers (customer_id, full_name, email, segment, credit_score)
VALUES (1, 'Duplicato Ignorato', 'giulia.ferretti@example.it', 'RETAIL', 500);

-- Test ON DUPLICATE KEY UPDATE
INSERT INTO customers (customer_id, full_name, email, segment, credit_score)
VALUES (4, 'Davide Conti Aggiornato', 'davide.conti@example.it', 'BUSINESS', 715)
ON DUPLICATE KEY UPDATE
    full_name = VALUES(full_name),
    segment = VALUES(segment),
    credit_score = VALUES(credit_score);

SET @dml_cust_cnt = 0;
SET @dml_c4_seg = '';
SET @dml_c4_score = 0;
SELECT COUNT(*) INTO @dml_cust_cnt FROM customers;
SELECT segment, credit_score INTO @dml_c4_seg, @dml_c4_score FROM customers WHERE customer_id = 4;

CALL sp_assert_test(
    @current_run_id, 'DML', 'DML-01',
    'INSERT multiplo, INSERT IGNORE e ON DUPLICATE KEY UPDATE',
    IF(@dml_cust_cnt = 4 AND @dml_c4_seg = 'BUSINESS' AND @dml_c4_score = 715, 1, 0),
    'count=4, cust4=(BUSINESS, 715)',
    CONCAT('count=', @dml_cust_cnt, ', cust4=(', @dml_c4_seg, ', ', @dml_c4_score, ')'),
    'Verifica upsert e gestione duplicati su chiave primaria/univoca'
);

-- Creazione conti iniziali
INSERT INTO accounts (account_id, customer_id, iban, currency, balance, overdraft_limit, status) VALUES
    (101, 1, 'IT60X0542811101000000101', 'EUR', 10000.00, 2000.00, 'ACTIVE'),
    (102, 2, 'IT60X0542811101000000102', 'EUR',  4500.00, 1000.00, 'ACTIVE'),
    (103, 3, 'IT60X0542811101000000103', 'EUR',  1200.00,  200.00, 'ACTIVE'),
    (104, 4, 'IT60X0542811101000000104', 'EUR',   300.00,    0.00, 'ACTIVE');

-- Inserimento movimenti per testare i Trigger BEFORE/AFTER INSERT
INSERT INTO ledger_entries (entry_id, account_id, tx_type, category, amount, description) VALUES
    (1001, 101, 'DEBIT',  'SUPPLIERS',  1000.00, 'Fornitura hardware VIP'),
    (1002, 102, 'DEBIT',  'TAXES',       500.00, 'Versamento F24 Business'),
    (1003, 103, 'CREDIT', 'SALARY',      800.00, 'Accredito stipendio'),
    (1004, 103, 'DEBIT',  'UTILITIES',   100.00, 'Bolletta energia');

-- Verifica saldo conto 101: 10000 - (1000 + fee VIP 0.5% = 5.00) = 8995.00
-- Verifica saldo conto 103: 1200 + 800 - (100 + fee RETAIL 2% = 2.00) = 1898.00
SET @bal_101 = 0.00;
SET @bal_103 = 0.00;
SET @fee_1001 = 0.00;
SELECT balance INTO @bal_101 FROM accounts WHERE account_id = 101;
SELECT balance INTO @bal_103 FROM accounts WHERE account_id = 103;
SELECT fee_applied INTO @fee_1001 FROM ledger_entries WHERE entry_id = 1001;

CALL sp_assert_test(
    @current_run_id, 'TRIGGERS', 'TRG-01',
    'BEFORE/AFTER INSERT trigger: calcolo fee UDF e aggiornamento saldo conto',
    IF(@fee_1001 = 5.00 AND @bal_101 = 8995.00 AND @bal_103 = 1898.00, 1, 0),
    'fee_1001=5.00, bal_101=8995.00, bal_103=1898.00',
    CONCAT('fee_1001=', @fee_1001, ', bal_101=', @bal_101, ', bal_103=', @bal_103),
    'Verifica mutazione NEW in BEFORE INSERT e side-effect UPDATE in AFTER INSERT'
);

-- Test AFTER DELETE trigger con storno saldo
INSERT INTO ledger_entries (entry_id, account_id, tx_type, category, amount, description)
VALUES (1005, 104, 'CREDIT', 'BONUS', 250.00, 'Movimento temporaneo da stornare');

DELETE FROM ledger_entries WHERE entry_id = 1005;

SET @bal_104 = 0.00;
SET @del_audit_cnt = 0;
SELECT balance INTO @bal_104 FROM accounts WHERE account_id = 104;
SELECT COUNT(*) INTO @del_audit_cnt FROM audit_log WHERE entity_id = 1005 AND action_type = 'DELETE_REVERSAL';

CALL sp_assert_test(
    @current_run_id, 'TRIGGERS', 'TRG-02',
    'AFTER DELETE trigger: storno saldo e registrazione audit_log',
    IF(@bal_104 = 300.00 AND @del_audit_cnt = 1, 1, 0),
    'bal_104=300.00, audit_reversal=1',
    CONCAT('bal_104=', @bal_104, ', audit_reversal=', @del_audit_cnt),
    'Verifica ripristino saldo 300.00 dopo DELETE del movimento 1005'
);

-- ============================================================================
-- SEZIONE 7: STORED PROCEDURE, CURSORI, WHILE, IF, CASE E TRANSAZIONI
-- ============================================================================
DELIMITER //

-- Procedura 1: Generazione massiva movimenti con ciclo WHILE (stress DML + Trigger)
CREATE PROCEDURE sp_seed_bulk_movements(
    IN p_account_id INT,
    IN p_iterations INT,
    IN p_unit_amount DECIMAL(14,2)
)
BEGIN
    DECLARE v_idx INT DEFAULT 1;
    DECLARE v_cat VARCHAR(40);

    WHILE v_idx <= p_iterations DO
        SET v_cat = CASE (v_idx % 3)
            WHEN 0 THEN 'LOGISTICS'
            WHEN 1 THEN 'MARKETING'
            ELSE 'SOFTWARE'
        END;

        INSERT INTO ledger_entries (account_id, tx_type, category, amount, description)
        VALUES (
            p_account_id,
            IF(v_idx % 4 = 0, 'CREDIT', 'DEBIT'),
            v_cat,
            p_unit_amount + v_idx,
            CONCAT('Bulk movement #', v_idx)
        );

        SET v_idx = v_idx + 1;
    END WHILE;
END //

-- Procedura 2: Giroconto atomico con gestione transazionale e controllo fondi
CREATE PROCEDURE sp_transfer_funds(
    IN p_from_acc INT,
    IN p_to_acc INT,
    IN p_amount DECIMAL(14,2),
    OUT p_outcome VARCHAR(40)
)
BEGIN
    DECLARE v_avail DECIMAL(14,2) DEFAULT 0.00;
    DECLARE v_status VARCHAR(20) DEFAULT 'CLOSED';

    SELECT (balance + overdraft_limit), status
    INTO v_avail, v_status
    FROM accounts
    WHERE account_id = p_from_acc;

    IF v_status <> 'ACTIVE' THEN
        SET p_outcome = 'ERR_ACCOUNT_NOT_ACTIVE';
    ELSEIF p_amount <= 0 THEN
        SET p_outcome = 'ERR_INVALID_AMOUNT';
    ELSEIF v_avail < p_amount THEN
        SET p_outcome = 'ERR_INSUFFICIENT_FUNDS';
    ELSE
        INSERT INTO ledger_entries (account_id, tx_type, category, amount, fee_applied, description)
        VALUES (p_from_acc, 'DEBIT', 'TRANSFER_OUT', p_amount, 0.01, CONCAT('Transfer to ', p_to_acc));

        INSERT INTO ledger_entries (account_id, tx_type, category, amount, fee_applied, description)
        VALUES (p_to_acc, 'CREDIT', 'TRANSFER_IN', p_amount, 0.00, CONCAT('Transfer from ', p_from_acc));

        SET p_outcome = 'OK_TRANSFERRED';
    END IF;
END //

-- Procedura 3: Riconciliazione contabile tramite CURSORE + CONTINUE HANDLER FOR NOT FOUND
CREATE PROCEDURE sp_reconcile_with_cursor(
    OUT p_checked_accounts INT,
    OUT p_mismatched_accounts INT,
    OUT p_total_delta DECIMAL(14,2)
)
BEGIN
    DECLARE v_done INT DEFAULT 0;
    DECLARE v_acc_id INT;
    DECLARE v_recorded_bal DECIMAL(14,2);
    DECLARE v_computed_bal DECIMAL(14,2);

    DECLARE cur_accounts CURSOR FOR
        SELECT account_id, balance FROM accounts ORDER BY account_id;

    DECLARE CONTINUE HANDLER FOR NOT FOUND SET v_done = 1;

    SET p_checked_accounts = 0;
    SET p_mismatched_accounts = 0;
    SET p_total_delta = 0.00;

    OPEN cur_accounts;

    read_loop: LOOP
        FETCH cur_accounts INTO v_acc_id, v_recorded_bal;
        IF v_done = 1 THEN
            LEAVE read_loop;
        END IF;

        SET p_checked_accounts = p_checked_accounts + 1;

        -- Calcola il saldo teorico: saldo iniziale + crediti - (debiti + commissioni)
        SELECT
            (CASE v_acc_id
                WHEN 101 THEN 10000.00
                WHEN 102 THEN 4500.00
                WHEN 103 THEN 1200.00
                WHEN 104 THEN 300.00
                ELSE 0.00
            END)
            + COALESCE(SUM(CASE WHEN tx_type IN ('CREDIT', 'REFUND') THEN amount ELSE -(amount + fee_applied) END), 0.00)
        INTO v_computed_bal
        FROM ledger_entries
        WHERE account_id = v_acc_id;

        IF ROUND(v_recorded_bal - v_computed_bal, 2) <> 0.00 THEN
            SET p_mismatched_accounts = p_mismatched_accounts + 1;
            SET p_total_delta = p_total_delta + ABS(v_recorded_bal - v_computed_bal);
        END IF;
    END LOOP;

    CLOSE cur_accounts;
END //

-- Procedura 4: Stress test su IF / ELSEIF / CASE / WHILE / LEAVE / ITERATE
CREATE PROCEDURE sp_test_flow_control(
    IN p_limit INT,
    OUT p_sum_filtered INT,
    OUT p_branch_tag VARCHAR(30)
)
BEGIN
    DECLARE v_i INT DEFAULT 0;
    SET p_sum_filtered = 0;

    while_lbl: WHILE v_i < p_limit DO
        SET v_i = v_i + 1;

        -- Salta i multipli di 3 con ITERATE
        IF (v_i % 3) = 0 THEN
            ITERATE while_lbl;
        END IF;

        -- Interrompe anticipatamente oltre 10 con LEAVE
        IF v_i > 10 THEN
            LEAVE while_lbl;
        END IF;

        SET p_sum_filtered = p_sum_filtered + v_i;
    END WHILE while_lbl;

    CASE
        WHEN p_sum_filtered = 37 THEN SET p_branch_tag = 'EXACT_37';
        WHEN p_sum_filtered > 37 THEN SET p_branch_tag = 'OVER_37';
        ELSE SET p_branch_tag = 'UNDER_37';
    END CASE;
END //

DELIMITER ;

-- Esecuzione bulk seeding: 24 movimenti sul conto 102 (Business)
CALL sp_seed_bulk_movements(102, 24, 20.00);

SET @bulk_cnt_102 = 0;
SELECT COUNT(*) INTO @bulk_cnt_102 FROM ledger_entries WHERE account_id = 102;

CALL sp_assert_test(
    @current_run_id, 'STORED_PROC', 'SP-01',
    'Stored Procedure con ciclo WHILE e 24 INSERT + trigger concatenati',
    IF(@bulk_cnt_102 = 25, 1, 0),
    '25 movimenti su conto 102',
    CONCAT(@bulk_cnt_102, ' movimenti su conto 102'),
    '1 movimento iniziale + 24 generati da sp_seed_bulk_movements'
);

-- Test giroconto valido e giroconto respinto per fondi insufficienti
SET @tx_res_ok = '';
SET @tx_res_fail = '';
CALL sp_transfer_funds(101, 104, 500.00, @tx_res_ok);
CALL sp_transfer_funds(104, 101, 99999.00, @tx_res_fail);

CALL sp_assert_test(
    @current_run_id, 'STORED_PROC', 'SP-02',
    'Stored Procedure con parametri IN/OUT e branching IF/ELSEIF',
    IF(@tx_res_ok = 'OK_TRANSFERRED' AND @tx_res_fail = 'ERR_INSUFFICIENT_FUNDS', 1, 0),
    'OK_TRANSFERRED / ERR_INSUFFICIENT_FUNDS',
    CONCAT(@tx_res_ok, ' / ', @tx_res_fail),
    'Verifica esecuzione giroconto 101->104 e blocco per saldo insufficiente'
);

-- Test controllo di flusso puro: somma 1..10 esclusi (3,6,9) = 1+2+4+5+7+8+10 = 37
SET @fc_sum = 0;
SET @fc_tag = '';
CALL sp_test_flow_control(25, @fc_sum, @fc_tag);

CALL sp_assert_test(
    @current_run_id, 'FLOW_CONTROL', 'FLW-01',
    'Controlli di flusso WHILE + ITERATE + LEAVE + CASE statement',
    IF(@fc_sum = 37 AND @fc_tag = 'EXACT_37', 1, 0),
    'sum=37, tag=EXACT_37',
    CONCAT('sum=', @fc_sum, ', tag=', @fc_tag),
    'Iterazione fino a 25 con ITERATE sui multipli di 3 e LEAVE a >10'
);

-- Test Cursore di riconciliazione contabile su tutti i conti
SET @cur_checked = 0;
SET @cur_mismatch = -1;
SET @cur_delta = -1.00;
CALL sp_reconcile_with_cursor(@cur_checked, @cur_mismatch, @cur_delta);

CALL sp_assert_test(
    @current_run_id, 'CURSORS', 'CUR-01',
    'Cursore con FETCH loop, NOT FOUND handler e riconciliazione saldi',
    IF(@cur_checked = 4 AND @cur_mismatch = 0 AND @cur_delta = 0.00, 1, 0),
    'checked=4, mismatch=0, delta=0.00',
    CONCAT('checked=', @cur_checked, ', mismatch=', @cur_mismatch, ', delta=', @cur_delta),
    'Verifica coerenza tra saldi aggiornati dai trigger e somma movimenti in ledger_entries'
);

-- ============================================================================
-- SEZIONE 8: TRANSAZIONI (START TRANSACTION, SAVEPOINT, ROLLBACK TO, COMMIT)
-- ============================================================================
SET @bal_104_before_tx = 0.00;
SELECT balance INTO @bal_104_before_tx FROM accounts WHERE account_id = 104;

START TRANSACTION;

INSERT INTO ledger_entries (account_id, tx_type, category, amount, fee_applied, description)
VALUES (104, 'CREDIT', 'TX_KEEP', 150.00, 0.00, 'Movimento da confermare');

SAVEPOINT sp_mid_tx;

INSERT INTO ledger_entries (account_id, tx_type, category, amount, fee_applied, description)
VALUES (104, 'DEBIT', 'TX_UNDO', 400.00, 1.00, 'Movimento da annullare con ROLLBACK TO');

ROLLBACK TO SAVEPOINT sp_mid_tx;

COMMIT;

SET @bal_104_after_tx = 0.00;
SELECT balance INTO @bal_104_after_tx FROM accounts WHERE account_id = 104;

CALL sp_assert_test(
    @current_run_id, 'TRANSACTIONS', 'TX-01',
    'START TRANSACTION + SAVEPOINT + ROLLBACK TO SAVEPOINT + COMMIT',
    IF(ROUND(@bal_104_after_tx - @bal_104_before_tx, 2) = 150.00, 1, 0),
    'delta=+150.00',
    CONCAT('delta=', ROUND(@bal_104_after_tx - @bal_104_before_tx, 2)),
    'Conferma accredito +150.00 e annullamento addebito -401.00 dopo savepoint'
);

-- Test ROLLBACK completo di una transazione
START TRANSACTION;
UPDATE accounts SET status = 'FROZEN' WHERE account_id = 104;
ROLLBACK;

SET @status_104_after_rb = '';
SELECT status INTO @status_104_after_rb FROM accounts WHERE account_id = 104;

CALL sp_assert_test(
    @current_run_id, 'TRANSACTIONS', 'TX-02',
    'ROLLBACK completo ripristina lo stato precedente alla transazione',
    IF(@status_104_after_rb = 'ACTIVE', 1, 0),
    'ACTIVE',
    @status_104_after_rb,
    'Verifica annullamento UPDATE status=FROZEN tramite ROLLBACK'
);

-- ============================================================================
-- SEZIONE 9: VISTE (VIEW) E DQL INTENSIVO (CTE, WINDOW FUNCTIONS, JOIN, HAVING)
-- ============================================================================
CREATE VIEW v_account_summary AS
SELECT
    a.account_id,
    a.iban,
    c.customer_id,
    c.full_name,
    c.segment,
    c.credit_score,
    a.balance,
    fn_risk_tier(a.balance, c.credit_score) AS risk_tier,
    COUNT(l.entry_id) AS total_movements,
    COALESCE(SUM(CASE WHEN l.tx_type IN ('CREDIT', 'REFUND') THEN l.amount ELSE 0 END), 0.00) AS total_inflow,
    COALESCE(SUM(CASE WHEN l.tx_type IN ('DEBIT', 'FEE') THEN l.amount + l.fee_applied ELSE 0 END), 0.00) AS total_outflow
FROM accounts a
JOIN customers c ON c.customer_id = a.customer_id
LEFT JOIN ledger_entries l ON l.account_id = a.account_id
GROUP BY a.account_id, a.iban, c.customer_id, c.full_name, c.segment, c.credit_score, a.balance;

CREATE VIEW v_category_ledger_stats AS
SELECT
    category,
    tx_type,
    COUNT(*) AS ops_count,
    ROUND(SUM(amount), 2) AS gross_amount,
    ROUND(SUM(fee_applied), 2) AS total_fees,
    ROUND(AVG(amount), 2) AS avg_amount
FROM ledger_entries
GROUP BY category, tx_type
HAVING COUNT(*) >= 1;

SET @view_rows_cnt = 0;
SET @top_holder = '';
SELECT COUNT(*) INTO @view_rows_cnt FROM v_account_summary;
SELECT full_name INTO @top_holder FROM v_account_summary ORDER BY balance DESC LIMIT 1;

CALL sp_assert_test(
    @current_run_id, 'VIEWS', 'VW-01',
    'VIEW con JOIN multipli, LEFT JOIN, GROUP BY e UDF integrata',
    IF(@view_rows_cnt = 4 AND @top_holder = 'Giulia Ferretti', 1, 0),
    'rows=4, top=Giulia Ferretti',
    CONCAT('rows=', @view_rows_cnt, ', top=', COALESCE(@top_holder, 'NULL')),
    'Interrogazione v_account_summary con calcolo dinamico fn_risk_tier'
);

-- DQL 1: CTE + Window Functions (RANK, DENSE_RANK, SUM OVER, LAG/LEAD)
SET @dql_win_rows = 0;
SET @dql_rank1_acc = 0;

WITH ranked_entries AS (
    SELECT
        entry_id,
        account_id,
        category,
        amount,
        DENSE_RANK() OVER (PARTITION BY account_id ORDER BY amount DESC, entry_id ASC) AS rnk_in_acc,
        SUM(amount) OVER (PARTITION BY account_id ORDER BY entry_id ASC) AS running_amount
    FROM ledger_entries
)
SELECT COUNT(*), COALESCE(MIN(account_id), 0)
INTO @dql_win_rows, @dql_rank1_acc
FROM ranked_entries
WHERE rnk_in_acc = 1;

CALL sp_assert_test(
    @current_run_id, 'DQL', 'DQL-01',
    'CTE + Window Functions (DENSE_RANK e running SUM OVER PARTITION BY)',
    IF(@dql_win_rows = 4 AND @dql_rank1_acc = 101, 1, 0),
    'win_rows=4, min_acc=101',
    CONCAT('win_rows=', @dql_win_rows, ', min_acc=', @dql_rank1_acc),
    'Estrazione del movimento massimo per ciascuno dei 4 conti tramite CTE e Window Function'
);

-- DQL 2: CTE Ricorsiva + Subquery correlata + EXISTS + UNION ALL
SET @rec_seq_sum = 0;
WITH RECURSIVE num_series(n) AS (
    SELECT 1
    UNION ALL
    SELECT n + 1 FROM num_series WHERE n < 10
)
SELECT SUM(n) INTO @rec_seq_sum FROM num_series;

SET @corr_subq_cnt = 0;
SELECT COUNT(*) INTO @corr_subq_cnt
FROM accounts a
WHERE EXISTS (
    SELECT 1
    FROM ledger_entries l
    WHERE l.account_id = a.account_id
      AND l.amount > (
          SELECT AVG(l2.amount)
          FROM ledger_entries l2
          WHERE l2.account_id = a.account_id
      )
);

CALL sp_assert_test(
    @current_run_id, 'DQL', 'DQL-02',
    'WITH RECURSIVE CTE + Subquery correlata annidata con EXISTS e AVG',
    IF(@rec_seq_sum = 55 AND @corr_subq_cnt >= 3, 1, 0),
    'rec_sum=55, corr_accounts>=3',
    CONCAT('rec_sum=', @rec_seq_sum, ', corr_accounts=', @corr_subq_cnt),
    'Serie ricorsiva 1..10 (somma=55) e conti con movimenti sopra la propria media'
);

-- ============================================================================
-- SEZIONE 10: AGGIORNAMENTO RIEPILOGO RUN CORRENTE E REPORT TABULARE FINALE
-- ============================================================================
SET @run_total = 0;
SET @run_passed = 0;
SET @run_failed = 0;

SELECT
    COUNT(*),
    COALESCE(SUM(CASE WHEN status = 'PASS' THEN 1 ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN status = 'FAIL' THEN 1 ELSE 0 END), 0)
INTO @run_total, @run_passed, @run_failed
FROM stress_test_results
WHERE run_id = @current_run_id;

UPDATE stress_test_runs
SET finished_at = CURRENT_TIMESTAMP,
    total_tests = @run_total,
    passed_tests = @run_passed,
    failed_tests = @run_failed,
    pass_rate_pct = ROUND((@run_passed * 100.0) / NULLIF(@run_total, 0), 2)
WHERE run_id = @current_run_id;

-- REPORT 1: Riepilogo storico di tutte le esecuzioni (progressivo run_id)
SELECT
    run_id AS `Run #`,
    started_at AS `Avvio`,
    finished_at AS `Fine`,
    total_tests AS `Totali`,
    passed_tests AS `Superati`,
    failed_tests AS `Falliti`,
    CONCAT(pass_rate_pct, '%') AS `Pass Rate`
FROM stress_test_runs
ORDER BY run_id DESC;

-- REPORT 2: Dettaglio completo della run corrente (esportabile in CSV/JSON/XML)
SELECT
    r.run_id AS `Run #`,
    r.test_seq AS `#`,
    r.area AS `Area`,
    r.test_code AS `Codice`,
    r.status AS `Esito`,
    r.test_name AS `Descrizione Test`,
    r.expected_val AS `Valore Atteso`,
    r.actual_val AS `Valore Rilevato`,
    r.diagnostic_detail AS `Dettaglio Diagnostico`
FROM stress_test_results r
WHERE r.run_id = @current_run_id
ORDER BY r.test_seq ASC;
