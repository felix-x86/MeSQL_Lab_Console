-- ============================================================================
-- MESQL LAB - SUITE ESAUSTIVA DI STRESS TEST & REGRESSIONE SQL (VERSIONE 3.0)
-- ============================================================================
-- OBIETTIVO:
--   Testare in profondità e in modo granulare ogni costrutto SQL e procedurale,
--   salvando OGNI SINGOLO TEST nella tabella di registro `test_execution_log`,
--   associata a un marcatore progressivo + timestamp in `test_execution_runs`.
--
-- COPERTURA COMPLETA:
--   1.  DDL Intensivo: CREATE TABLE, vincoli (PK, FK, UNIQUE, CHECK, DEFAULT, ENUM),
--       indici singoli/compositi, ALTER TABLE (ADD, MODIFY, CHANGE, DROP COLUMN),
--       RENAME TABLE, TRUNCATE TABLE, DROP TABLE.
--   2.  DML Intensivo: INSERT singolo/multiplo, INSERT IGNORE, ON DUPLICATE KEY UPDATE,
--       INSERT INTO ... SELECT, UPDATE con JOIN, UPDATE con CASE, DELETE con JOIN/subquery.
--   3.  JOIN di ogni tipo: INNER JOIN, LEFT JOIN (con anti-join IS NULL), RIGHT JOIN,
--       FULL OUTER JOIN (emulato con UNION), CROSS JOIN, SELF JOIN gerarchico,
--       JOIN multipli a 4 tabelle con alias di tabella e colonna.
--   4.  GROUP BY, HAVING & ORDER BY: aggregazioni multiple (COUNT, COUNT DISTINCT, SUM,
--       AVG, MIN, MAX, GROUP_CONCAT), GROUP BY multi-colonna, espressioni nel GROUP BY,
--       HAVING complesso, ORDER BY multi-chiave ASC/DESC, NULL handling, LIMIT/OFFSET.
--   5.  Sottoquery & CTE: subquery scalari in SELECT/WHERE, IN, NOT IN, EXISTS, NOT EXISTS,
--       ANY/SOME, ALL, subquery correlate multi-livello, derived tables in FROM con alias,
--       CTE semplici, CTE concatenate e CTE ricorsive (WITH RECURSIVE).
--   6.  Window Functions: ROW_NUMBER, RANK, DENSE_RANK, LAG, LEAD, FIRST_VALUE,
--       SUM() OVER, AVG() OVER con PARTITION BY e ORDER BY.
--   7.  Funzioni Built-in & UDF: funzioni stringa, matematiche, data/ora, controllo flusso
--       (IF, IFNULL, NULLIF, COALESCE), funzioni utente (UDF) con parametri multipli,
--       branching IF/ELSEIF/ELSE, CASE searched e simple, cicli WHILE.
--   8.  Stored Procedure & Parametri: IN, OUT, INOUT, variabili locali (DECLARE),
--       variabili di sessione (@var), SELECT ... INTO, chiamate annidate.
--   9.  Trigger: BEFORE INSERT, AFTER INSERT, BEFORE UPDATE, AFTER UPDATE,
--       BEFORE DELETE, AFTER DELETE, SIGNAL SQLSTATE '45000'.
--  10.  Cursori & Iterazioni sui record: DECLARE CURSOR, CONTINUE HANDLER FOR NOT FOUND,
--       OPEN, FETCH in LOOP con LEAVE/ITERATE, WHILE, REPEAT ... UNTIL, CLOSE.
--  11.  Viste (VIEW): viste semplici, viste con JOIN multipli e aggregazioni,
--       viste con UDF e sottoquery, interrogazione e filtro su viste.
--  12.  Transazioni: START TRANSACTION, COMMIT, ROLLBACK, SAVEPOINT, ROLLBACK TO SAVEPOINT.
-- ============================================================================

CREATE DATABASE IF NOT EXISTS mesql_exhaustive_lab;
USE mesql_exhaustive_lab;

-- ============================================================================
-- SEZIONE 0: TABELLE PERSISTENTI DI TELEMETRIA (NON VENGONO MAI DROPPATE)
-- ============================================================================
CREATE TABLE IF NOT EXISTS test_execution_runs (
    run_id INT AUTO_INCREMENT PRIMARY KEY,
    run_marker VARCHAR(64) NOT NULL,
    started_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    finished_at DATETIME NULL,
    total_tests INT NOT NULL DEFAULT 0,
    passed_tests INT NOT NULL DEFAULT 0,
    failed_tests INT NOT NULL DEFAULT 0,
    unexpected_tests INT NOT NULL DEFAULT 0,
    error_tests INT NOT NULL DEFAULT 0,
    pass_rate_pct DECIMAL(5,2) NOT NULL DEFAULT 0.00,
    suite_version VARCHAR(20) NOT NULL DEFAULT 'v3.0'
);

CREATE TABLE IF NOT EXISTS test_execution_log (
    log_id INT AUTO_INCREMENT PRIMARY KEY,
    run_id INT NOT NULL,
    run_marker VARCHAR(64) NOT NULL,
    test_seq INT NOT NULL,
    category VARCHAR(40) NOT NULL,
    test_code VARCHAR(32) NOT NULL,
    test_title VARCHAR(180) NOT NULL,
    executed_command TEXT NOT NULL,
    outcome ENUM('SUPERATO', 'ERRORE', 'RISULTATO NON ATTESO') NOT NULL,
    expected_result TEXT,
    actual_result TEXT,
    diagnostic_notes TEXT,
    logged_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_log_run (run_id),
    INDEX idx_log_outcome (outcome),
    CONSTRAINT fk_log_run FOREIGN KEY (run_id)
        REFERENCES test_execution_runs(run_id) ON DELETE CASCADE
);

-- Creazione marcatore progressivo + datetime per la run corrente
INSERT INTO test_execution_runs (run_marker, suite_version)
VALUES ('INIT_MARKER', 'v3.0');

SET @run_id = LAST_INSERT_ID();
SET @run_marker = CONCAT('RUN-', LPAD(@run_id, 5, '0'), '_', DATE_FORMAT(NOW(), '%Y%m%d_%H%i%s'));

UPDATE test_execution_runs
SET run_marker = @run_marker
WHERE run_id = @run_id;

SET @seq = 0;

-- ============================================================================
-- SEZIONE 1: PULIZIA AMBIENTE OPERATIVO DI TEST (LASCIA INTATTO LO STORICO LOG)
-- ============================================================================
DROP VIEW IF EXISTS v_order_full_analytics;
DROP VIEW IF EXISTS v_employee_hierarchy;
DROP VIEW IF EXISTS v_product_performance;

DROP TRIGGER IF EXISTS trg_oi_before_insert;
DROP TRIGGER IF EXISTS trg_oi_after_insert;
DROP TRIGGER IF EXISTS trg_oi_before_update;
DROP TRIGGER IF EXISTS trg_oi_after_update;
DROP TRIGGER IF EXISTS trg_oi_before_delete;
DROP TRIGGER IF EXISTS trg_oi_after_delete;

DROP PROCEDURE IF EXISTS sp_log_test;
DROP PROCEDURE IF EXISTS sp_bulk_seed_orders;
DROP PROCEDURE IF EXISTS sp_apply_discount_inout;
DROP PROCEDURE IF EXISTS sp_cursor_audit_orders;
DROP PROCEDURE IF EXISTS sp_loop_repeat_while_stress;
DROP PROCEDURE IF EXISTS sp_nested_caller;

DROP FUNCTION IF EXISTS fn_calc_tax;
DROP FUNCTION IF EXISTS fn_classify_order;
DROP FUNCTION IF EXISTS fn_fibonacci_while;
DROP FUNCTION IF EXISTS fn_safe_ratio;

DROP TABLE IF EXISTS audit_events;
DROP TABLE IF EXISTS shipments;
DROP TABLE IF EXISTS order_items;
DROP TABLE IF EXISTS orders;
DROP TABLE IF EXISTS products;
DROP TABLE IF EXISTS categories;
DROP TABLE IF EXISTS employees;
DROP TABLE IF EXISTS customers;
DROP TABLE IF EXISTS ddl_sandbox;
DROP TABLE IF EXISTS ddl_sandbox_renamed;

-- ============================================================================
-- SEZIONE 2: STORED PROCEDURE DI REGISTRAZIONE NEL LOG
-- ============================================================================
DELIMITER //

CREATE PROCEDURE sp_log_test(
    IN p_run_id INT,
    IN p_run_marker VARCHAR(64),
    IN p_category VARCHAR(40),
    IN p_code VARCHAR(32),
    IN p_title VARCHAR(180),
    IN p_command TEXT,
    IN p_outcome VARCHAR(30),
    IN p_expected TEXT,
    IN p_actual TEXT,
    IN p_notes TEXT
)
BEGIN
    SET @seq = @seq + 1;

    INSERT INTO test_execution_log (
        run_id, run_marker, test_seq, category, test_code,
        test_title, executed_command, outcome,
        expected_result, actual_result, diagnostic_notes
    ) VALUES (
        p_run_id, p_run_marker, @seq, p_category, p_code,
        p_title, p_command, p_outcome,
        p_expected, p_actual, p_notes
    );
END //

DELIMITER ;

-- ============================================================================
-- SEZIONE 3: TEST DDL INTENSIVO (CREATE, ALTER, RENAME, TRUNCATE, DROP)
-- ============================================================================
CREATE TABLE customers (
    customer_id INT AUTO_INCREMENT PRIMARY KEY,
    customer_code VARCHAR(20) NOT NULL UNIQUE,
    full_name VARCHAR(120) NOT NULL,
    city VARCHAR(80) NOT NULL,
    country CHAR(2) NOT NULL DEFAULT 'IT',
    tier ENUM('BRONZE', 'SILVER', 'GOLD', 'PLATINUM') NOT NULL DEFAULT 'BRONZE',
    credit_limit DECIMAL(12,2) NOT NULL DEFAULT 1000.00 CHECK (credit_limit >= 0),
    is_active TINYINT NOT NULL DEFAULT 1,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_cust_city_tier (city, tier)
);

CREATE TABLE employees (
    emp_id INT AUTO_INCREMENT PRIMARY KEY,
    emp_name VARCHAR(100) NOT NULL,
    role_title VARCHAR(60) NOT NULL,
    manager_id INT NULL,
    base_salary DECIMAL(10,2) NOT NULL CHECK (base_salary > 0),
    commission_pct DECIMAL(5,2) NULL,
    CONSTRAINT fk_emp_manager FOREIGN KEY (manager_id)
        REFERENCES employees(emp_id) ON DELETE SET NULL
);

CREATE TABLE categories (
    category_id INT AUTO_INCREMENT PRIMARY KEY,
    cat_code VARCHAR(20) NOT NULL UNIQUE,
    cat_name VARCHAR(80) NOT NULL,
    vat_rate DECIMAL(5,2) NOT NULL DEFAULT 22.00
);

CREATE TABLE products (
    product_id INT AUTO_INCREMENT PRIMARY KEY,
    sku VARCHAR(30) NOT NULL UNIQUE,
    product_name VARCHAR(120) NOT NULL,
    category_id INT NULL,
    unit_price DECIMAL(10,2) NOT NULL CHECK (unit_price > 0),
    stock_qty INT NOT NULL DEFAULT 0 CHECK (stock_qty >= 0),
    discontinued TINYINT NOT NULL DEFAULT 0,
    INDEX idx_prod_cat (category_id),
    CONSTRAINT fk_prod_cat FOREIGN KEY (category_id)
        REFERENCES categories(category_id) ON DELETE SET NULL
);

CREATE TABLE orders (
    order_id INT AUTO_INCREMENT PRIMARY KEY,
    order_num VARCHAR(30) NOT NULL UNIQUE,
    customer_id INT NOT NULL,
    sales_rep_id INT NULL,
    order_date DATE NOT NULL,
    status ENUM('DRAFT', 'CONFIRMED', 'SHIPPED', 'DELIVERED', 'CANCELLED') NOT NULL DEFAULT 'DRAFT',
    gross_total DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    tax_total DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    net_total DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    notes VARCHAR(255) NULL,
    INDEX idx_ord_cust_status (customer_id, status),
    CONSTRAINT fk_ord_cust FOREIGN KEY (customer_id)
        REFERENCES customers(customer_id) ON DELETE CASCADE,
    CONSTRAINT fk_ord_rep FOREIGN KEY (sales_rep_id)
        REFERENCES employees(emp_id) ON DELETE SET NULL
);

CREATE TABLE order_items (
    item_id INT AUTO_INCREMENT PRIMARY KEY,
    order_id INT NOT NULL,
    product_id INT NOT NULL,
    qty INT NOT NULL CHECK (qty > 0),
    unit_price DECIMAL(10,2) NOT NULL CHECK (unit_price >= 0),
    discount_pct DECIMAL(5,2) NOT NULL DEFAULT 0.00 CHECK (discount_pct BETWEEN 0 AND 100),
    line_subtotal DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    line_tax DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    INDEX idx_oi_order (order_id),
    INDEX idx_oi_product (product_id),
    CONSTRAINT fk_oi_order FOREIGN KEY (order_id)
        REFERENCES orders(order_id) ON DELETE CASCADE,
    CONSTRAINT fk_oi_product FOREIGN KEY (product_id)
        REFERENCES products(product_id) ON DELETE RESTRICT
);

CREATE TABLE shipments (
    shipment_id INT AUTO_INCREMENT PRIMARY KEY,
    order_id INT NOT NULL UNIQUE,
    carrier VARCHAR(60) NOT NULL,
    tracking_code VARCHAR(60) NOT NULL UNIQUE,
    shipped_at DATETIME NULL,
    shipping_cost DECIMAL(8,2) NOT NULL DEFAULT 0.00,
    CONSTRAINT fk_ship_order FOREIGN KEY (order_id)
        REFERENCES orders(order_id) ON DELETE CASCADE
);

CREATE TABLE audit_events (
    event_id INT AUTO_INCREMENT PRIMARY KEY,
    table_name VARCHAR(50) NOT NULL,
    record_pk INT NOT NULL,
    trigger_event VARCHAR(30) NOT NULL,
    old_val VARCHAR(255) NULL,
    new_val VARCHAR(255) NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- DDL-01: Verifica creazione schema principale (8 tabelle)
SET @ddl_tables_cnt = 0;
SELECT COUNT(*) INTO @ddl_tables_cnt
FROM sqlite_master
WHERE type = 'table'
  AND name IN ('customers','employees','categories','products','orders','order_items','shipments','audit_events');

CALL sp_log_test(
    @run_id, @run_marker, 'DDL', 'DDL-01',
    'CREATE TABLE con PK, FK, UNIQUE, CHECK, ENUM, DEFAULT e INDEX',
    'CREATE TABLE customers, employees, categories, products, orders, order_items, shipments, audit_events',
    IF(@ddl_tables_cnt = 8, 'SUPERATO', 'RISULTATO NON ATTESO'),
    '8 tabelle create nel catalogo',
    CONCAT(@ddl_tables_cnt, ' tabelle rilevate'),
    'Verifica struttura relazionale completa a 8 entità'
);

-- DDL-02: ALTER TABLE (ADD COLUMN, MODIFY COLUMN, CHANGE COLUMN, DROP COLUMN)
CREATE TABLE ddl_sandbox (
    id INT AUTO_INCREMENT PRIMARY KEY,
    old_col VARCHAR(20) NOT NULL,
    temp_col INT DEFAULT 99
);
INSERT INTO ddl_sandbox (old_col, temp_col) VALUES ('X1', 10), ('X2', 20);

ALTER TABLE ddl_sandbox ADD COLUMN added_col VARCHAR(50) DEFAULT 'OK';
ALTER TABLE ddl_sandbox MODIFY COLUMN added_col VARCHAR(120) NOT NULL;
ALTER TABLE ddl_sandbox CHANGE COLUMN old_col renamed_col VARCHAR(40) NOT NULL;
ALTER TABLE ddl_sandbox DROP COLUMN temp_col;

SET @sb_cnt = 0;
SET @sb_val = '';
SELECT COUNT(*), MAX(renamed_col) INTO @sb_cnt, @sb_val FROM ddl_sandbox;

CALL sp_log_test(
    @run_id, @run_marker, 'DDL', 'DDL-02',
    'ALTER TABLE: ADD COLUMN, MODIFY COLUMN, CHANGE COLUMN, DROP COLUMN',
    'ALTER TABLE ddl_sandbox ADD/MODIFY/CHANGE/DROP COLUMN',
    IF(@sb_cnt = 2 AND @sb_val = 'X2', 'SUPERATO', 'RISULTATO NON ATTESO'),
    'count=2, max(renamed_col)=X2',
    CONCAT('count=', @sb_cnt, ', max(renamed_col)=', COALESCE(@sb_val, 'NULL')),
    'Verifica integrità righe dopo 4 operazioni ALTER TABLE consecutive'
);

-- DDL-03: RENAME TABLE, TRUNCATE TABLE e DROP TABLE
RENAME TABLE ddl_sandbox TO ddl_sandbox_renamed;
TRUNCATE TABLE ddl_sandbox_renamed;

SET @sb_after_trunc = -1;
SELECT COUNT(*) INTO @sb_after_trunc FROM ddl_sandbox_renamed;

DROP TABLE ddl_sandbox_renamed;

SET @sb_after_drop = -1;
SELECT COUNT(*) INTO @sb_after_drop
FROM sqlite_master WHERE type = 'table' AND name = 'ddl_sandbox_renamed';

CALL sp_log_test(
    @run_id, @run_marker, 'DDL', 'DDL-03',
    'RENAME TABLE, TRUNCATE TABLE e DROP TABLE',
    'RENAME TABLE ddl_sandbox TO ddl_sandbox_renamed; TRUNCATE TABLE ...; DROP TABLE ...;',
    IF(@sb_after_trunc = 0 AND @sb_after_drop = 0, 'SUPERATO', 'RISULTATO NON ATTESO'),
    'rows_after_truncate=0, exists_after_drop=0',
    CONCAT('rows_after_truncate=', @sb_after_trunc, ', exists_after_drop=', @sb_after_drop),
    'Verifica ciclo di vita completo tabella temporanea'
);

-- ============================================================================
-- SEZIONE 4: FUNZIONI UTENTE (UDF) CON PARAMETRI, IF, CASE E CICLO WHILE
-- ============================================================================
DELIMITER //

CREATE FUNCTION fn_calc_tax(p_amount DECIMAL(12,2), p_vat_rate DECIMAL(5,2))
RETURNS DECIMAL(12,2)
DETERMINISTIC
BEGIN
    IF p_amount IS NULL OR p_vat_rate IS NULL THEN
        RETURN 0.00;
    END IF;
    RETURN ROUND(p_amount * (p_vat_rate / 100.0), 2);
END //

CREATE FUNCTION fn_classify_order(p_net_total DECIMAL(12,2), p_tier VARCHAR(20))
RETURNS VARCHAR(30)
DETERMINISTIC
BEGIN
    DECLARE v_label VARCHAR(30);

    IF p_net_total IS NULL OR p_net_total <= 0 THEN
        SET v_label = 'EMPTY_OR_ZERO';
    ELSEIF p_net_total >= 2000.00 AND p_tier IN ('GOLD', 'PLATINUM') THEN
        SET v_label = 'ENTERPRISE_PRIORITY';
    ELSEIF p_net_total >= 1000.00 THEN
        SET v_label = 'HIGH_VALUE';
    ELSE
        SET v_label = CASE p_tier
            WHEN 'PLATINUM' THEN 'VIP_STANDARD'
            WHEN 'GOLD' THEN 'GOLD_STANDARD'
            ELSE 'REGULAR_ORDER'
        END;
    END IF;

    RETURN v_label;
END //

CREATE FUNCTION fn_fibonacci_while(p_n INT)
RETURNS INT
DETERMINISTIC
BEGIN
    DECLARE v_a INT DEFAULT 0;
    DECLARE v_b INT DEFAULT 1;
    DECLARE v_tmp INT DEFAULT 0;
    DECLARE v_i INT DEFAULT 2;

    IF p_n IS NULL OR p_n < 0 THEN
        RETURN NULL;
    ELSEIF p_n = 0 THEN
        RETURN 0;
    ELSEIF p_n = 1 THEN
        RETURN 1;
    END IF;

    WHILE v_i <= p_n DO
        SET v_tmp = v_a + v_b;
        SET v_a = v_b;
        SET v_b = v_tmp;
        SET v_i = v_i + 1;
    END WHILE;

    RETURN v_b;
END //

CREATE FUNCTION fn_safe_ratio(p_num DECIMAL(12,4), p_den DECIMAL(12,4))
RETURNS DECIMAL(12,4)
DETERMINISTIC
BEGIN
    IF p_den IS NULL OR p_den = 0 THEN
        RETURN NULL;
    END IF;
    RETURN ROUND(p_num / p_den, 4);
END //

DELIMITER ;

-- UDF-01: Test fn_calc_tax e fn_safe_ratio (incluso edge case divisione per zero)
SET @t_tax = fn_calc_tax(250.00, 22.00);
SET @t_rat_ok = fn_safe_ratio(15.00, 4.00);
SET @t_rat_null = fn_safe_ratio(15.00, 0.00);

CALL sp_log_test(
    @run_id, @run_marker, 'UDF', 'UDF-01',
    'Funzioni UDF parametriche (fn_calc_tax, fn_safe_ratio con divisione per 0)',
    'SELECT fn_calc_tax(250.00, 22.00), fn_safe_ratio(15.00, 4.00), fn_safe_ratio(15.00, 0.00)',
    IF(@t_tax = 55.00 AND @t_rat_ok = 3.7500 AND @t_rat_null IS NULL, 'SUPERATO', 'RISULTATO NON ATTESO'),
    'tax=55.00, ratio=3.7500, zero_div=NULL',
    CONCAT('tax=', COALESCE(@t_tax, -1), ', ratio=', COALESCE(@t_rat_ok, -1), ', zero_div=', COALESCE(@t_rat_null, 'NULL')),
    'Verifica passaggi parametri DECIMAL e gestione NULL/zero'
);

-- UDF-02: Test fn_classify_order (IF/ELSEIF + CASE) e fn_fibonacci_while (WHILE loop)
SET @t_cls1 = fn_classify_order(2500.00, 'PLATINUM');
SET @t_cls2 = fn_classify_order(450.00, 'GOLD');
SET @t_fib10 = fn_fibonacci_while(10);

CALL sp_log_test(
    @run_id, @run_marker, 'UDF', 'UDF-02',
    'Funzioni UDF con IF/ELSEIF/CASE e ciclo WHILE (fn_classify_order, fn_fibonacci_while)',
    'SELECT fn_classify_order(2500, ''PLATINUM''), fn_classify_order(450, ''GOLD''), fn_fibonacci_while(10)',
    IF(@t_cls1 = 'ENTERPRISE_PRIORITY' AND @t_cls2 = 'GOLD_STANDARD' AND @t_fib10 = 55, 'SUPERATO', 'RISULTATO NON ATTESO'),
    'cls1=ENTERPRISE_PRIORITY, cls2=GOLD_STANDARD, fib(10)=55',
    CONCAT('cls1=', COALESCE(@t_cls1,'NULL'), ', cls2=', COALESCE(@t_cls2,'NULL'), ', fib(10)=', COALESCE(@t_fib10,-1)),
    'Verifica valutazione condizioni annidate e iterazione WHILE in funzione'
);

-- ============================================================================
-- SEZIONE 5: TRIGGER COMPLETI (BEFORE/AFTER INSERT, UPDATE, DELETE + SIGNAL)
-- ============================================================================
DELIMITER //

-- BEFORE INSERT: calcola line_subtotal e line_tax e verifica giacenza magazzino
CREATE TRIGGER trg_oi_before_insert
BEFORE INSERT ON order_items
FOR EACH ROW
BEGIN
    DECLARE v_stock INT DEFAULT 0;
    DECLARE v_vat DECIMAL(5,2) DEFAULT 22.00;

    SELECT p.stock_qty, COALESCE(c.vat_rate, 22.00)
    INTO v_stock, v_vat
    FROM products p
    LEFT JOIN categories c ON c.category_id = p.category_id
    WHERE p.product_id = NEW.product_id;

    IF v_stock < NEW.qty THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Stock insufficiente per inserire la riga ordine';
    END IF;

    SET NEW.line_subtotal = ROUND(NEW.qty * NEW.unit_price * (1 - NEW.discount_pct / 100.0), 2);
    SET NEW.line_tax = fn_calc_tax(NEW.line_subtotal, v_vat);
END //

-- AFTER INSERT: scala stock prodotto, aggiorna totali ordine e logga audit
CREATE TRIGGER trg_oi_after_insert
AFTER INSERT ON order_items
FOR EACH ROW
BEGIN
    UPDATE products
    SET stock_qty = stock_qty - NEW.qty
    WHERE product_id = NEW.product_id;

    UPDATE orders
    SET gross_total = gross_total + NEW.line_subtotal,
        tax_total = tax_total + NEW.line_tax,
        net_total = net_total + NEW.line_subtotal + NEW.line_tax
    WHERE order_id = NEW.order_id;

    INSERT INTO audit_events (table_name, record_pk, trigger_event, old_val, new_val)
    VALUES ('order_items', NEW.item_id, 'AFTER_INSERT', NULL, CONCAT('qty=', NEW.qty, ';sub=', NEW.line_subtotal));
END //

-- BEFORE UPDATE: ricalcola line_subtotal e line_tax se cambiano qty, unit_price o discount_pct
CREATE TRIGGER trg_oi_before_update
BEFORE UPDATE ON order_items
FOR EACH ROW
BEGIN
    DECLARE v_vat DECIMAL(5,2) DEFAULT 22.00;

    SELECT COALESCE(c.vat_rate, 22.00)
    INTO v_vat
    FROM products p
    LEFT JOIN categories c ON c.category_id = p.category_id
    WHERE p.product_id = NEW.product_id;

    SET NEW.line_subtotal = ROUND(NEW.qty * NEW.unit_price * (1 - NEW.discount_pct / 100.0), 2);
    SET NEW.line_tax = fn_calc_tax(NEW.line_subtotal, v_vat);
END //

-- AFTER UPDATE: riallinea differenziale stock e totali ordine
CREATE TRIGGER trg_oi_after_update
AFTER UPDATE ON order_items
FOR EACH ROW
BEGIN
    UPDATE products
    SET stock_qty = stock_qty + (OLD.qty - NEW.qty)
    WHERE product_id = NEW.product_id;

    UPDATE orders
    SET gross_total = gross_total + (NEW.line_subtotal - OLD.line_subtotal),
        tax_total = tax_total + (NEW.line_tax - OLD.line_tax),
        net_total = net_total + ((NEW.line_subtotal + NEW.line_tax) - (OLD.line_subtotal + OLD.line_tax))
    WHERE order_id = NEW.order_id;

    INSERT INTO audit_events (table_name, record_pk, trigger_event, old_val, new_val)
    VALUES ('order_items', NEW.item_id, 'AFTER_UPDATE', CONCAT('sub=', OLD.line_subtotal), CONCAT('sub=', NEW.line_subtotal));
END //

-- BEFORE DELETE: blocca cancellazione righe di ordini già DELIVERED
CREATE TRIGGER trg_oi_before_delete
BEFORE DELETE ON order_items
FOR EACH ROW
BEGIN
    DECLARE v_status VARCHAR(20);
    SELECT status INTO v_status FROM orders WHERE order_id = OLD.order_id;

    IF v_status = 'DELIVERED' THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Impossibile eliminare righe da un ordine DELIVERED';
    END IF;
END //

-- AFTER DELETE: ripristina stock e storna totali ordine
CREATE TRIGGER trg_oi_after_delete
AFTER DELETE ON order_items
FOR EACH ROW
BEGIN
    UPDATE products
    SET stock_qty = stock_qty + OLD.qty
    WHERE product_id = OLD.product_id;

    UPDATE orders
    SET gross_total = gross_total - OLD.line_subtotal,
        tax_total = tax_total - OLD.line_tax,
        net_total = net_total - (OLD.line_subtotal + OLD.line_tax)
    WHERE order_id = OLD.order_id;

    INSERT INTO audit_events (table_name, record_pk, trigger_event, old_val, new_val)
    VALUES ('order_items', OLD.item_id, 'AFTER_DELETE', CONCAT('qty=', OLD.qty, ';sub=', OLD.line_subtotal), NULL);
END //

DELIMITER ;

-- ============================================================================
-- SEZIONE 6: DML INTENSIVO (INSERT, IGNORE, ON DUPLICATE, UPDATE JOIN, DELETE)
-- ============================================================================
INSERT INTO categories (category_id, cat_code, cat_name, vat_rate) VALUES
    (1, 'HW', 'Hardware & Server', 22.00),
    (2, 'SW', 'Licenze Software', 22.00),
    (3, 'BK', 'Manualistica Tecnica', 4.00),
    (4, 'SV', 'Consulenza & Cloud', 22.00),
    (5, 'UNUSED', 'Categoria Vuota Test', 10.00);

INSERT INTO employees (emp_id, emp_name, role_title, manager_id, base_salary, commission_pct) VALUES
    (1, 'Laura Visconti', 'VP Sales', NULL, 6500.00, 5.00),
    (2, 'Andrea Colombo', 'Area Manager Nord', 1, 4200.00, 3.50),
    (3, 'Chiara Moretti', 'Senior Account', 2, 3100.00, 2.50),
    (4, 'Luca Fontana', 'Junior Account', 2, 2300.00, NULL),
    (5, 'Sara Neri', 'Inside Sales', 3, 2100.00, 1.50);

INSERT INTO customers (customer_id, customer_code, full_name, city, country, tier, credit_limit) VALUES
    (1, 'CUST-001', 'Azienda Alfa Srl', 'Milano', 'IT', 'PLATINUM', 50000.00),
    (2, 'CUST-002', 'Beta Tech SpA', 'Torino', 'IT', 'GOLD', 25000.00),
    (3, 'CUST-003', 'Gamma Retail Snc', 'Bologna', 'IT', 'SILVER', 8000.00),
    (4, 'CUST-004', 'Delta Studio', 'Roma', 'IT', 'BRONZE', 3000.00),
    (5, 'CUST-005', 'Epsilon GmbH', 'Monaco', 'DE', 'GOLD', 30000.00),
    (6, 'CUST-006', 'Zeta Dormiente Srl', 'Napoli', 'IT', 'BRONZE', 1500.00);

-- DML-01: INSERT IGNORE + ON DUPLICATE KEY UPDATE
INSERT IGNORE INTO customers (customer_id, customer_code, full_name, city, tier, credit_limit)
VALUES (1, 'CUST-001', 'Ignorato', 'Genova', 'BRONZE', 100.00);

INSERT INTO customers (customer_id, customer_code, full_name, city, tier, credit_limit)
VALUES (4, 'CUST-004', 'Delta Studio Pro', 'Roma', 'SILVER', 6500.00)
ON DUPLICATE KEY UPDATE
    full_name = VALUES(full_name),
    tier = VALUES(tier),
    credit_limit = VALUES(credit_limit);

SET @c4_tier = '';
SET @c4_lim = 0.00;
SELECT tier, credit_limit INTO @c4_tier, @c4_lim FROM customers WHERE customer_id = 4;

CALL sp_log_test(
    @run_id, @run_marker, 'DML', 'DML-01',
    'INSERT IGNORE su chiave duplicata e ON DUPLICATE KEY UPDATE',
    'INSERT IGNORE INTO customers ...; INSERT INTO customers ... ON DUPLICATE KEY UPDATE ...',
    IF(@c4_tier = 'SILVER' AND @c4_lim = 6500.00, 'SUPERATO', 'RISULTATO NON ATTESO'),
    'tier=SILVER, credit_limit=6500.00',
    CONCAT('tier=', @c4_tier, ', credit_limit=', @c4_lim),
    'Verifica mancata sovrascrittura su INSERT IGNORE e aggiornamento su ON DUPLICATE KEY'
);

INSERT INTO products (product_id, sku, product_name, category_id, unit_price, stock_qty) VALUES
    (10, 'SKU-SRV-01', 'Server Rack 2U Xeon', 1, 2400.00, 25),
    (11, 'SKU-LAP-02', 'Workstation Mobile 16"', 1, 1500.00, 40),
    (12, 'SKU-LIC-03', 'Suite Enterprise DB Annual', 2, 800.00, 100),
    (13, 'SKU-BOK-04', 'Guida Architetture SQL', 3, 50.00, 200),
    (14, 'SKU-CLD-05', 'Pacchetto Cloud 10TB', 4, 300.00, 80),
    (15, 'SKU-OLD-99', 'Prodotto Invenduto', NULL, 99.00, 15);

INSERT INTO orders (order_id, order_num, customer_id, sales_rep_id, order_date, status) VALUES
    (101, 'ORD-2026-001', 1, 3, '2026-01-15', 'DELIVERED'),
    (102, 'ORD-2026-002', 1, 3, '2026-02-10', 'SHIPPED'),
    (103, 'ORD-2026-003', 2, 2, '2026-02-18', 'CONFIRMED'),
    (104, 'ORD-2026-004', 3, 4, '2026-03-05', 'CONFIRMED'),
    (105, 'ORD-2026-005', 5, 5, '2026-03-20', 'DRAFT'),
    (106, 'ORD-2026-006', 4, NULL, '2026-04-01', 'CANCELLED');

-- Inserimento righe ordine (attiva BEFORE INSERT + AFTER INSERT trigger)
INSERT INTO order_items (item_id, order_id, product_id, qty, unit_price, discount_pct) VALUES
    (1, 101, 10, 2, 2400.00, 10.00), -- sub: 4320.00, vat 22%: 950.40 -> net: 5270.40
    (2, 101, 13, 4,   50.00,  0.00), -- sub:  200.00, vat  4%:   8.00 -> net:  208.00
    (3, 102, 11, 1, 1500.00,  5.00), -- sub: 1425.00, vat 22%: 313.50 -> net: 1738.50
    (4, 103, 12, 3,  800.00, 15.00), -- sub: 2040.00, vat 22%: 448.80 -> net: 2488.80
    (5, 104, 14, 2,  300.00,  0.00), -- sub:  600.00, vat 22%: 132.00 -> net:  732.00
    (6, 105, 13, 5,   50.00, 10.00); -- sub:  225.00, vat  4%:   9.00 -> net:  234.00

INSERT INTO shipments (shipment_id, order_id, carrier, tracking_code, shipped_at, shipping_cost) VALUES
    (1, 101, 'DHL Express', 'TRK-DHL-101', '2026-01-17 10:30:00', 35.00),
    (2, 102, 'UPS Standard', 'TRK-UPS-102', '2026-02-12 14:15:00', 18.00);

-- TRG-01: Verifica calcolo trigger BEFORE/AFTER INSERT su ordine 101 e stock prodotto 10
SET @ord101_gross = 0.00;
SET @ord101_tax = 0.00;
SET @ord101_net = 0.00;
SET @prod10_stock = 0;
SELECT gross_total, tax_total, net_total INTO @ord101_gross, @ord101_tax, @ord101_net FROM orders WHERE order_id = 101;
SELECT stock_qty INTO @prod10_stock FROM products WHERE product_id = 10;

CALL sp_log_test(
    @run_id, @run_marker, 'TRIGGERS', 'TRG-01',
    'BEFORE/AFTER INSERT trigger su order_items: calcolo IVA, totali ordine e scarico stock',
    'INSERT INTO order_items (item_id 1..6)',
    IF(@ord101_gross = 4520.00 AND @ord101_tax = 958.40 AND @ord101_net = 5478.40 AND @prod10_stock = 23, 'SUPERATO', 'RISULTATO NON ATTESO'),
    'gross=4520.00, tax=958.40, net=5478.40, stock_10=23',
    CONCAT('gross=', @ord101_gross, ', tax=', @ord101_tax, ', net=', @ord101_net, ', stock_10=', @prod10_stock),
    'Verifica catena trigger + UDF fn_calc_tax su aliquote miste (22% e 4%)'
);

-- TRG-02: Verifica BEFORE/AFTER UPDATE trigger (modifica qty su item 6: da 5 a 3)
UPDATE order_items SET qty = 3 WHERE item_id = 6;

SET @ord105_net = 0.00;
SET @prod13_stock = 0;
SELECT net_total INTO @ord105_net FROM orders WHERE order_id = 105;
SELECT stock_qty INTO @prod13_stock FROM products WHERE product_id = 13;
-- Riga 6 ora: qty=3, price=50, disc=10% -> sub=135.00, tax 4%=5.40 -> net=140.40. Stock 13: 200 - 4 - 3 = 193

CALL sp_log_test(
    @run_id, @run_marker, 'TRIGGERS', 'TRG-02',
    'BEFORE/AFTER UPDATE trigger su order_items: ricalcolo differenziale totali e stock',
    'UPDATE order_items SET qty = 3 WHERE item_id = 6',
    IF(@ord105_net = 140.40 AND @prod13_stock = 193, 'SUPERATO', 'RISULTATO NON ATTESO'),
    'ord105_net=140.40, stock_13=193',
    CONCAT('ord105_net=', @ord105_net, ', stock_13=', @prod13_stock),
    'Verifica riallineamento stock (+2) e ricalcolo net_total su ordine 105'
);

-- TRG-03: Verifica AFTER DELETE trigger (inserimento riga temporanea e cancellazione)
INSERT INTO order_items (item_id, order_id, product_id, qty, unit_price, discount_pct)
VALUES (99, 105, 14, 2, 300.00, 0.00);
DELETE FROM order_items WHERE item_id = 99;

SET @ord105_net_after_del = 0.00;
SET @prod14_stock = 0;
SELECT net_total INTO @ord105_net_after_del FROM orders WHERE order_id = 105;
SELECT stock_qty INTO @prod14_stock FROM products WHERE product_id = 14;

CALL sp_log_test(
    @run_id, @run_marker, 'TRIGGERS', 'TRG-03',
    'AFTER DELETE trigger su order_items: storno importi e ripristino giacenza',
    'INSERT INTO order_items (item_id=99...); DELETE FROM order_items WHERE item_id = 99;',
    IF(@ord105_net_after_del = 140.40 AND @prod14_stock = 78, 'SUPERATO', 'RISULTATO NON ATTESO'),
    'ord105_net=140.40, stock_14=78',
    CONCAT('ord105_net=', @ord105_net_after_del, ', stock_14=', @prod14_stock),
    'Verifica storno completo della riga eliminata (stock 14 torna a 80 - 2 = 78)'
);

-- DML-02: UPDATE con JOIN e CASE expression
UPDATE orders o
JOIN customers c ON c.customer_id = o.customer_id
SET o.notes = CASE
    WHEN c.tier = 'PLATINUM' THEN 'PRIORITY_PLATINUM'
    WHEN o.status = 'CANCELLED' THEN 'CLOSED_CANCELLED'
    ELSE 'STANDARD_FLOW'
END;

SET @upd_join_plat = 0;
SELECT COUNT(*) INTO @upd_join_plat FROM orders WHERE notes = 'PRIORITY_PLATINUM';

CALL sp_log_test(
    @run_id, @run_marker, 'DML', 'DML-02',
    'UPDATE con INNER JOIN e blocco CASE WHEN ... END',
    'UPDATE orders o JOIN customers c ON ... SET o.notes = CASE WHEN ... END',
    IF(@upd_join_plat = 2, 'SUPERATO', 'RISULTATO NON ATTESO'),
    '2 ordini marcati PRIORITY_PLATINUM',
    CONCAT(@upd_join_plat, ' ordini marcati PRIORITY_PLATINUM'),
    'Verifica aggiornamento multi-tabella condizionale'
);

-- ============================================================================
-- SEZIONE 7: TEST INTENSIVO SU TUTTI I TIPI DI JOIN
-- ============================================================================
-- JOIN-01: INNER JOIN multiplo a 4 tabelle con alias di tabella e colonna
SET @j_inner_cnt = 0;
SET @j_inner_sum = 0.00;
SELECT COUNT(*), COALESCE(SUM(oi.line_subtotal), 0.00)
INTO @j_inner_cnt, @j_inner_sum
FROM customers c
INNER JOIN orders o ON o.customer_id = c.customer_id
INNER JOIN order_items oi ON oi.order_id = o.order_id
INNER JOIN products p ON p.product_id = oi.product_id
WHERE c.country = 'IT';

CALL sp_log_test(
    @run_id, @run_marker, 'JOINS', 'JOIN-01',
    'INNER JOIN multiplo a 4 tabelle (customers -> orders -> order_items -> products)',
    'SELECT COUNT(*), SUM(oi.line_subtotal) FROM customers c INNER JOIN orders o ... INNER JOIN order_items oi ... INNER JOIN products p ...',
    IF(@j_inner_cnt = 5 AND @j_inner_sum = 8585.00, 'SUPERATO', 'RISULTATO NON ATTESO'),
    'rows=5, sum=8585.00',
    CONCAT('rows=', @j_inner_cnt, ', sum=', @j_inner_sum),
    'Esclude ordine 105 (cliente DE) e cliente 6 senza ordini'
);

-- JOIN-02: LEFT JOIN + Anti-Join (IS NULL) per trovare clienti senza ordini e prodotti invenduti
SET @j_left_no_orders = 0;
SELECT COUNT(*) INTO @j_left_no_orders
FROM customers c
LEFT JOIN orders o ON o.customer_id = c.customer_id
WHERE o.order_id IS NULL;

CALL sp_log_test(
    @run_id, @run_marker, 'JOINS', 'JOIN-02',
    'LEFT JOIN con filtro Anti-Join (WHERE right_table.pk IS NULL)',
    'SELECT COUNT(*) FROM customers c LEFT JOIN orders o ON o.customer_id = c.customer_id WHERE o.order_id IS NULL',
    IF(@j_left_no_orders = 1, 'SUPERATO', 'RISULTATO NON ATTESO'),
    '1 cliente senza ordini (Zeta Dormiente Srl)',
    CONCAT(@j_left_no_orders, ' clienti senza ordini'),
    'Verifica preservazione righe sinistra senza corrispondenza'
);

-- JOIN-03: RIGHT JOIN (categories RIGHT JOIN products per includere prodotti senza categoria)
SET @j_right_total = 0;
SET @j_right_uncat = 0;
SELECT
    COUNT(*),
    COALESCE(SUM(CASE WHEN c.category_id IS NULL THEN 1 ELSE 0 END), 0)
INTO @j_right_total, @j_right_uncat
FROM categories c
RIGHT JOIN products p ON p.category_id = c.category_id;

CALL sp_log_test(
    @run_id, @run_marker, 'JOINS', 'JOIN-03',
    'RIGHT JOIN tra categories e products (inclusione prodotto con category_id NULL)',
    'SELECT COUNT(*), SUM(CASE WHEN c.category_id IS NULL THEN 1 ELSE 0 END) FROM categories c RIGHT JOIN products p ON ...',
    IF(@j_right_total = 6 AND @j_right_uncat = 1, 'SUPERATO', 'RISULTATO NON ATTESO'),
    'total_products=6, uncategorized=1',
    CONCAT('total_products=', @j_right_total, ', uncategorized=', @j_right_uncat),
    'Verifica RIGHT JOIN con preservazione prodotto SKU-OLD-99'
);

-- JOIN-04: FULL OUTER JOIN (emulato con LEFT JOIN UNION RIGHT JOIN) tra categories e products
SET @j_full_cnt = 0;
SELECT COUNT(*) INTO @j_full_cnt
FROM (
    SELECT c.cat_code, p.sku
    FROM categories c
    LEFT JOIN products p ON p.category_id = c.category_id
    UNION
    SELECT c.cat_code, p.sku
    FROM categories c
    RIGHT JOIN products p ON p.category_id = c.category_id
) full_u;

CALL sp_log_test(
    @run_id, @run_marker, 'JOINS', 'JOIN-04',
    'FULL OUTER JOIN (LEFT JOIN UNION RIGHT JOIN) tra categories e products',
    'SELECT COUNT(*) FROM (SELECT ... LEFT JOIN ... UNION SELECT ... RIGHT JOIN ...) full_u',
    IF(@j_full_cnt = 7, 'SUPERATO', 'RISULTATO NON ATTESO'),
    '7 righe distinte (5 con match + 1 cat vuota + 1 prod senza cat)',
    CONCAT(@j_full_cnt, ' righe distinte'),
    'Verifica unione completa di entrambi i lati orfani'
);

-- JOIN-05: SELF JOIN gerarchico su employees (dipendente -> manager -> director)
SET @j_self_cnt = 0;
SELECT COUNT(*) INTO @j_self_cnt
FROM employees e
LEFT JOIN employees m ON m.emp_id = e.manager_id
LEFT JOIN employees d ON d.emp_id = m.manager_id
WHERE d.emp_id = 1;

CALL sp_log_test(
    @run_id, @run_marker, 'JOINS', 'JOIN-05',
    'SELF JOIN multi-livello su tabella gerarchica employees',
    'SELECT COUNT(*) FROM employees e LEFT JOIN employees m ... LEFT JOIN employees d ... WHERE d.emp_id = 1',
    IF(@j_self_cnt = 2, 'SUPERATO', 'RISULTATO NON ATTESO'),
    '2 riporti di secondo livello sotto Laura Visconti (emp_id=1)',
    CONCAT(@j_self_cnt, ' riporti di secondo livello'),
    'Verifica aliasing multiplo sulla stessa tabella (e, m, d)'
);

-- JOIN-06: CROSS JOIN (prodotto cartesiano controllato)
SET @j_cross_cnt = 0;
SELECT COUNT(*) INTO @j_cross_cnt
FROM categories c
CROSS JOIN (SELECT 'Q1' AS q UNION ALL SELECT 'Q2' AS q) quarters;

CALL sp_log_test(
    @run_id, @run_marker, 'JOINS', 'JOIN-06',
    'CROSS JOIN tra categories (5 righe) e tabella derivata quarters (2 righe)',
    'SELECT COUNT(*) FROM categories c CROSS JOIN (SELECT ''Q1'' UNION ALL SELECT ''Q2'') quarters',
    IF(@j_cross_cnt = 10, 'SUPERATO', 'RISULTATO NON ATTESO'),
    '10 combinazioni (5 x 2)',
    CONCAT(@j_cross_cnt, ' combinazioni'),
    'Verifica prodotto cartesiano esplicito'
);

-- ============================================================================
-- SEZIONE 8: GROUP BY, HAVING, AGGREGAZIONI, ORDER BY, LIMIT/OFFSET
-- ============================================================================
-- GRP-01: GROUP BY multi-colonna + COUNT(DISTINCT) + HAVING + ORDER BY complesso
SET @grp_top_city = '';
SET @grp_rows = 0;

SELECT COUNT(*) INTO @grp_rows
FROM (
    SELECT
        c.city,
        c.tier,
        COUNT(DISTINCT o.order_id) AS num_orders,
        SUM(o.net_total) AS total_spent,
        AVG(o.net_total) AS avg_order
    FROM customers c
    JOIN orders o ON o.customer_id = c.customer_id
    GROUP BY c.city, c.tier
    HAVING SUM(o.net_total) > 500.00
) grp_sub;

SELECT c.city INTO @grp_top_city
FROM customers c
JOIN orders o ON o.customer_id = c.customer_id
GROUP BY c.city, c.tier
HAVING SUM(o.net_total) > 500.00
ORDER BY SUM(o.net_total) DESC, c.city ASC
LIMIT 1;

CALL sp_log_test(
    @run_id, @run_marker, 'GROUP_ORDER', 'GRP-01',
    'GROUP BY multi-colonna, COUNT(DISTINCT), SUM, AVG, HAVING e ORDER BY DESC/ASC + LIMIT',
    'SELECT c.city, c.tier, COUNT(DISTINCT o.order_id), SUM(o.net_total) ... GROUP BY c.city, c.tier HAVING SUM(o.net_total) > 500 ORDER BY SUM(o.net_total) DESC LIMIT 1',
    IF(@grp_rows = 3 AND @grp_top_city = 'Milano', 'SUPERATO', 'RISULTATO NON ATTESO'),
    'groups=3, top_city=Milano',
    CONCAT('groups=', @grp_rows, ', top_city=', COALESCE(@grp_top_city, 'NULL')),
    'Verifica raggruppamento, filtro post-aggregazione HAVING e ordinamento su espressione aggregata'
);

-- GRP-02: ORDER BY con gestione NULL (COALESCE / IS NULL) e LIMIT ... OFFSET
SET @ord_second_emp = '';
SELECT emp_name INTO @ord_second_emp
FROM employees
ORDER BY COALESCE(commission_pct, -1) DESC, base_salary DESC
LIMIT 1 OFFSET 1;

CALL sp_log_test(
    @run_id, @run_marker, 'GROUP_ORDER', 'GRP-02',
    'ORDER BY con espressione COALESCE su NULL e paginazione LIMIT 1 OFFSET 1',
    'SELECT emp_name FROM employees ORDER BY COALESCE(commission_pct, -1) DESC, base_salary DESC LIMIT 1 OFFSET 1',
    IF(@ord_second_emp = 'Andrea Colombo', 'SUPERATO', 'RISULTATO NON ATTESO'),
    'Andrea Colombo (secondo per commission_pct: 3.50%)',
    COALESCE(@ord_second_emp, 'NULL'),
    'Verifica ordinamento deterministico con valori NULL e offset'
);

-- ============================================================================
-- SEZIONE 9: SOTTOQUERY, CTE, CTE RICORSIVE E WINDOW FUNCTIONS
-- ============================================================================
-- SUB-01: Subquery scalare, IN, NOT IN (sicuro da NULL), EXISTS, ALL
SET @sub_above_avg_cnt = 0;
SELECT COUNT(*) INTO @sub_above_avg_cnt
FROM orders o
WHERE o.net_total > (
    SELECT AVG(o2.net_total)
    FROM orders o2
    WHERE o2.net_total > 0
)
AND EXISTS (
    SELECT 1
    FROM order_items oi
    WHERE oi.order_id = o.order_id
      AND oi.unit_price >= ALL (
          SELECT p.unit_price
          FROM products p
          WHERE p.category_id = 1
            AND p.product_id = oi.product_id
      )
);

CALL sp_log_test(
    @run_id, @run_marker, 'SUBQUERIES', 'SUB-01',
    'Sottoquery scalare in WHERE + EXISTS correlata + operatore ALL',
    'SELECT COUNT(*) FROM orders o WHERE o.net_total > (SELECT AVG...) AND EXISTS (SELECT 1 FROM order_items oi WHERE ... AND oi.unit_price >= ALL (...))',
    IF(@sub_above_avg_cnt = 2, 'SUPERATO', 'RISULTATO NON ATTESO'),
    '2 ordini sopra la media (ORD-001 e ORD-003)',
    CONCAT(@sub_above_avg_cnt, ' ordini rilevati'),
    'Verifica sottoquery annidate su 3 livelli di profondità'
);

-- SUB-02: CTE concatenate + Window Functions (RANK, DENSE_RANK, LAG, SUM OVER)
SET @cte_win_leader = '';
SET @cte_win_running = 0.00;

WITH order_enriched AS (
    SELECT
        o.order_id,
        o.order_num,
        c.full_name,
        o.net_total,
        DENSE_RANK() OVER (ORDER BY o.net_total DESC) AS rnk,
        SUM(o.net_total) OVER (ORDER BY o.order_id ASC) AS running_net,
        LAG(o.net_total, 1, 0.00) OVER (ORDER BY o.order_id ASC) AS prev_order_net
    FROM orders o
    JOIN customers c ON c.customer_id = o.customer_id
    WHERE o.net_total > 0
)
SELECT full_name, MAX(running_net)
INTO @cte_win_leader, @cte_win_running
FROM order_enriched
WHERE rnk = 1
GROUP BY full_name;

CALL sp_log_test(
    @run_id, @run_marker, 'SUBQUERIES', 'SUB-02',
    'CTE + Window Functions (DENSE_RANK, SUM OVER, LAG)',
    'WITH order_enriched AS (SELECT ..., DENSE_RANK() OVER (...), SUM() OVER (...), LAG() OVER (...)) SELECT ...',
    IF(@cte_win_leader = 'Azienda Alfa Srl' AND @cte_win_running = 5478.40, 'SUPERATO', 'RISULTATO NON ATTESO'),
    'leader=Azienda Alfa Srl, running_net_at_rank1=5478.40',
    CONCAT('leader=', COALESCE(@cte_win_leader,'NULL'), ', running_net_at_rank1=', @cte_win_running),
    'Verifica partizionamento e frame finestra su CTE'
);

-- SUB-03: WITH RECURSIVE per esplosione albero gerarchico employees
SET @rec_max_depth = 0;
SET @rec_nodes = 0;

WITH RECURSIVE org_tree AS (
    SELECT emp_id, emp_name, manager_id, 1 AS lvl
    FROM employees
    WHERE manager_id IS NULL
    UNION ALL
    SELECT e.emp_id, e.emp_name, e.manager_id, ot.lvl + 1
    FROM employees e
    JOIN org_tree ot ON e.manager_id = ot.emp_id
)
SELECT COUNT(*), MAX(lvl)
INTO @rec_nodes, @rec_max_depth
FROM org_tree;

CALL sp_log_test(
    @run_id, @run_marker, 'SUBQUERIES', 'SUB-03',
    'WITH RECURSIVE CTE su gerarchia aziendale (5 nodi, 4 livelli)',
    'WITH RECURSIVE org_tree AS (SELECT ... WHERE manager_id IS NULL UNION ALL SELECT ... JOIN org_tree ...) SELECT COUNT(*), MAX(lvl) FROM org_tree',
    IF(@rec_nodes = 5 AND @rec_max_depth = 4, 'SUPERATO', 'RISULTATO NON ATTESO'),
    'nodes=5, max_depth=4',
    CONCAT('nodes=', @rec_nodes, ', max_depth=', @rec_max_depth),
    'Verifica ricorsione gerarchica fino al livello 4 (Sara Neri)'
);

-- ============================================================================
-- SEZIONE 10: VISTE (VIEW) COMPLESSE
-- ============================================================================
CREATE VIEW v_order_full_analytics AS
SELECT
    o.order_id,
    o.order_num,
    o.order_date,
    o.status,
    c.customer_code,
    c.full_name AS customer_name,
    c.tier AS customer_tier,
    COALESCE(e.emp_name, 'UNASSIGNED') AS sales_rep,
    o.gross_total,
    o.tax_total,
    o.net_total,
    fn_classify_order(o.net_total, c.tier) AS order_class,
    COALESCE(s.carrier, 'NOT_SHIPPED') AS carrier
FROM orders o
JOIN customers c ON c.customer_id = o.customer_id
LEFT JOIN employees e ON e.emp_id = o.sales_rep_id
LEFT JOIN shipments s ON s.order_id = o.order_id;

CREATE VIEW v_product_performance AS
SELECT
    p.product_id,
    p.sku,
    p.product_name,
    COALESCE(cat.cat_name, 'Senza Categoria') AS category_name,
    p.unit_price,
    p.stock_qty,
    COALESCE(SUM(oi.qty), 0) AS units_sold,
    COALESCE(SUM(oi.line_subtotal), 0.00) AS net_revenue
FROM products p
LEFT JOIN categories cat ON cat.category_id = p.category_id
LEFT JOIN order_items oi ON oi.product_id = p.product_id
GROUP BY p.product_id, p.sku, p.product_name, cat.cat_name, p.unit_price, p.stock_qty;

SET @vw_ent_cnt = 0;
SET @vw_top_sku = '';
SELECT COUNT(*) INTO @vw_ent_cnt FROM v_order_full_analytics WHERE order_class = 'ENTERPRISE_PRIORITY';
SELECT sku INTO @vw_top_sku FROM v_product_performance ORDER BY net_revenue DESC LIMIT 1;

CALL sp_log_test(
    @run_id, @run_marker, 'VIEWS', 'VW-01',
    'Creazione e interrogazione Viste (JOIN multipli, LEFT JOIN, GROUP BY e UDF)',
    'SELECT COUNT(*) FROM v_order_full_analytics WHERE order_class = ''ENTERPRISE_PRIORITY''; SELECT sku FROM v_product_performance ORDER BY net_revenue DESC LIMIT 1;',
    IF(@vw_ent_cnt = 2 AND @vw_top_sku = 'SKU-SRV-01', 'SUPERATO', 'RISULTATO NON ATTESO'),
    'enterprise_orders=2, top_sku=SKU-SRV-01',
    CONCAT('enterprise_orders=', @vw_ent_cnt, ', top_sku=', COALESCE(@vw_top_sku, 'NULL')),
    'Verifica viste analitiche con funzione utente integrata'
);

-- ============================================================================
-- SEZIONE 11: STORED PROCEDURE (IN, OUT, INOUT), CURSORI E ITERAZIONI RECORD
-- ============================================================================
DELIMITER //

-- SP 1: Parametri IN, OUT, INOUT
CREATE PROCEDURE sp_apply_discount_inout(
    IN p_order_id INT,
    INOUT io_bonus_pct DECIMAL(5,2),
    OUT p_new_net DECIMAL(12,2),
    OUT p_status_msg VARCHAR(60)
)
BEGIN
    DECLARE v_cur_status VARCHAR(20);

    SELECT status INTO v_cur_status FROM orders WHERE order_id = p_order_id;

    IF v_cur_status IS NULL THEN
        SET p_status_msg = 'ORDER_NOT_FOUND';
        SET p_new_net = 0.00;
    ELSEIF v_cur_status IN ('DELIVERED', 'CANCELLED') THEN
        SET io_bonus_pct = 0.00;
        SELECT net_total INTO p_new_net FROM orders WHERE order_id = p_order_id;
        SET p_status_msg = 'LOCKED_STATUS_NO_DISCOUNT';
    ELSE
        IF io_bonus_pct > 25.00 THEN
            SET io_bonus_pct = 25.00;
        END IF;

        UPDATE order_items
        SET discount_pct = LEAST(100.00, discount_pct + io_bonus_pct)
        WHERE order_id = p_order_id;

        SELECT net_total INTO p_new_net FROM orders WHERE order_id = p_order_id;
        SET p_status_msg = 'DISCOUNT_APPLIED';
    END IF;
END //

-- SP 2: Cursore con iterazione su tutti gli ordini + handler NOT FOUND + controllo coerenza
CREATE PROCEDURE sp_cursor_audit_orders(
    OUT p_scanned_orders INT,
    OUT p_discrepancies INT,
    OUT p_grand_net_sum DECIMAL(12,2)
)
BEGIN
    DECLARE v_done INT DEFAULT 0;
    DECLARE v_oid INT;
    DECLARE v_hdr_net DECIMAL(12,2);
    DECLARE v_rows_net DECIMAL(12,2);

    DECLARE cur_ord CURSOR FOR
        SELECT order_id, net_total FROM orders ORDER BY order_id ASC;

    DECLARE CONTINUE HANDLER FOR NOT FOUND SET v_done = 1;

    SET p_scanned_orders = 0;
    SET p_discrepancies = 0;
    SET p_grand_net_sum = 0.00;

    OPEN cur_ord;

    audit_loop: LOOP
        FETCH cur_ord INTO v_oid, v_hdr_net;
        IF v_done = 1 THEN
            LEAVE audit_loop;
        END IF;

        SET p_scanned_orders = p_scanned_orders + 1;
        SET p_grand_net_sum = p_grand_net_sum + v_hdr_net;

        SELECT COALESCE(SUM(line_subtotal + line_tax), 0.00)
        INTO v_rows_net
        FROM order_items
        WHERE order_id = v_oid;

        IF ROUND(v_hdr_net - v_rows_net, 2) <> 0.00 THEN
            SET p_discrepancies = p_discrepancies + 1;
        END IF;
    END LOOP audit_loop;

    CLOSE cur_ord;
END //

-- SP 3: Stress su tutti i costrutti iterativi (WHILE, REPEAT...UNTIL, LOOP + LEAVE/ITERATE + CASE)
CREATE PROCEDURE sp_loop_repeat_while_stress(
    IN p_n INT,
    OUT p_while_sum INT,
    OUT p_repeat_sum INT,
    OUT p_case_summary VARCHAR(40)
)
BEGIN
    DECLARE v_i INT DEFAULT 0;
    DECLARE v_j INT DEFAULT 0;

    SET p_while_sum = 0;
    SET p_repeat_sum = 0;

    -- 1. Ciclo WHILE con ITERATE sui numeri pari e LEAVE oltre p_n
    w_lbl: WHILE v_i < (p_n * 2) DO
        SET v_i = v_i + 1;
        IF v_i > p_n THEN
            LEAVE w_lbl;
        END IF;
        IF (v_i % 2) = 0 THEN
            ITERATE w_lbl;
        END IF;
        SET p_while_sum = p_while_sum + v_i;
    END WHILE w_lbl;

    -- 2. Ciclo REPEAT ... UNTIL
    REPEAT
        SET v_j = v_j + 1;
        SET p_repeat_sum = p_repeat_sum + v_j;
    UNTIL v_j >= p_n END REPEAT;

    -- 3. Simple CASE statement
    CASE p_n
        WHEN 5 THEN SET p_case_summary = 'N_IS_FIVE';
        WHEN 10 THEN SET p_case_summary = 'N_IS_TEN';
        ELSE SET p_case_summary = 'N_OTHER';
    END CASE;
END //

-- SP 4: Chiamata annidata tra Stored Procedure + generazione righe con WHILE
CREATE PROCEDURE sp_bulk_seed_orders(
    IN p_order_id INT,
    IN p_count INT
)
BEGIN
    DECLARE v_k INT DEFAULT 1;
    WHILE v_k <= p_count DO
        INSERT INTO order_items (order_id, product_id, qty, unit_price, discount_pct)
        VALUES (p_order_id, 13, 1, 50.00, 0.00);
        SET v_k = v_k + 1;
    END WHILE;
END //

CREATE PROCEDURE sp_nested_caller(
    IN p_order_id INT,
    OUT p_items_after INT
)
BEGIN
    CALL sp_bulk_seed_orders(p_order_id, 5);
    SELECT COUNT(*) INTO p_items_after FROM order_items WHERE order_id = p_order_id;
END //

DELIMITER ;

-- SP-01: Test parametri IN, OUT, INOUT (clamping del parametro INOUT da 40.00 a 25.00)
SET @bonus_in_out = 40.00;
SET @new_net_105 = 0.00;
SET @sp_msg_105 = '';
CALL sp_apply_discount_inout(105, @bonus_in_out, @new_net_105, @sp_msg_105);
-- Ordine 105 aveva qty=3, price=50, discount era 10% + 25% = 35% -> sub=97.50, tax 4%=3.90 -> net=101.40

CALL sp_log_test(
    @run_id, @run_marker, 'PROCEDURES', 'SP-01',
    'Stored Procedure con parametri IN, OUT e INOUT mutabile + trigger AFTER UPDATE',
    'SET @bonus=40.00; CALL sp_apply_discount_inout(105, @bonus, @new_net, @msg);',
    IF(@bonus_in_out = 25.00 AND @new_net_105 = 101.40 AND @sp_msg_105 = 'DISCOUNT_APPLIED', 'SUPERATO', 'RISULTATO NON ATTESO'),
    'inout_bonus=25.00, new_net=101.40, msg=DISCOUNT_APPLIED',
    CONCAT('inout_bonus=', @bonus_in_out, ', new_net=', @new_net_105, ', msg=', @sp_msg_105),
    'Verifica mutazione parametro INOUT e propagazione sconto tramite trigger'
);

-- SP-02: Test chiamata annidata tra Stored Procedure (sp_nested_caller -> sp_bulk_seed_orders)
SET @nested_cnt = 0;
CALL sp_nested_caller(105, @nested_cnt);

CALL sp_log_test(
    @run_id, @run_marker, 'PROCEDURES', 'SP-02',
    'Chiamata annidata tra Stored Procedure con ciclo WHILE e 5 INSERT + trigger',
    'CALL sp_nested_caller(105, @nested_cnt)',
    IF(@nested_cnt = 6, 'SUPERATO', 'RISULTATO NON ATTESO'),
    '6 righe su ordine 105 (1 iniziale + 5 generate)',
    CONCAT(@nested_cnt, ' righe su ordine 105'),
    'Verifica stack di esecuzione nidificato tra procedure'
);

-- CUR-01: Test Cursore di audit su tutti gli ordini
SET @cur_scanned = 0;
SET @cur_diff = -1;
SET @cur_grand = 0.00;
CALL sp_cursor_audit_orders(@cur_scanned, @cur_diff, @cur_grand);

CALL sp_log_test(
    @run_id, @run_marker, 'CURSORS', 'CUR-01',
    'Cursore con DECLARE CURSOR, CONTINUE HANDLER FOR NOT FOUND, OPEN/FETCH/CLOSE',
    'CALL sp_cursor_audit_orders(@cur_scanned, @cur_diff, @cur_grand)',
    IF(@cur_scanned = 6 AND @cur_diff = 0 AND @cur_grand > 0, 'SUPERATO', 'RISULTATO NON ATTESO'),
    'scanned=6, discrepancies=0, grand_net>0',
    CONCAT('scanned=', @cur_scanned, ', discrepancies=', @cur_diff, ', grand_net=', @cur_grand),
    'Verifica iterazione record-by-record e riconciliazione testate/righe ordini'
);

-- FLW-01: Test WHILE + ITERATE + LEAVE + REPEAT...UNTIL + Simple CASE
SET @w_sum = 0;
SET @r_sum = 0;
SET @c_tag = '';
CALL sp_loop_repeat_while_stress(10, @w_sum, @r_sum, @c_tag);
-- Somma dispari 1..10 = 1+3+5+7+9 = 25; somma 1..10 = 55; tag = N_IS_TEN

CALL sp_log_test(
    @run_id, @run_marker, 'FLOW_CONTROL', 'FLW-01',
    'Cicli WHILE (ITERATE/LEAVE), REPEAT...UNTIL e Simple CASE statement',
    'CALL sp_loop_repeat_while_stress(10, @w_sum, @r_sum, @c_tag)',
    IF(@w_sum = 25 AND @r_sum = 55 AND @c_tag = 'N_IS_TEN', 'SUPERATO', 'RISULTATO NON ATTESO'),
    'while_odd_sum=25, repeat_sum=55, case=N_IS_TEN',
    CONCAT('while_odd_sum=', @w_sum, ', repeat_sum=', @r_sum, ', case=', @c_tag),
    'Verifica combinata di tutti i costrutti iterativi e condizionali procedurali'
);

-- ============================================================================
-- SEZIONE 12: TRANSAZIONI (START TRANSACTION, SAVEPOINT, ROLLBACK TO, COMMIT)
-- ============================================================================
SET @cust6_lim_before = 0.00;
SELECT credit_limit INTO @cust6_lim_before FROM customers WHERE customer_id = 6;

START TRANSACTION;

UPDATE customers SET credit_limit = 5000.00 WHERE customer_id = 6;
SAVEPOINT sp_step_1;

UPDATE customers SET credit_limit = 99999.00, tier = 'PLATINUM' WHERE customer_id = 6;
ROLLBACK TO SAVEPOINT sp_step_1;

COMMIT;

SET @cust6_lim_after = 0.00;
SET @cust6_tier_after = '';
SELECT credit_limit, tier INTO @cust6_lim_after, @cust6_tier_after FROM customers WHERE customer_id = 6;

CALL sp_log_test(
    @run_id, @run_marker, 'TRANSACTIONS', 'TX-01',
    'START TRANSACTION + SAVEPOINT + ROLLBACK TO SAVEPOINT + COMMIT',
    'START TRANSACTION; UPDATE ... 5000; SAVEPOINT sp_step_1; UPDATE ... 99999; ROLLBACK TO sp_step_1; COMMIT;',
    IF(@cust6_lim_after = 5000.00 AND @cust6_tier_after = 'BRONZE', 'SUPERATO', 'RISULTATO NON ATTESO'),
    'credit_limit=5000.00, tier=BRONZE',
    CONCAT('credit_limit=', @cust6_lim_after, ', tier=', @cust6_tier_after),
    'Verifica persistenza modifiche pre-savepoint e annullamento modifiche post-savepoint'
);

START TRANSACTION;
DELETE FROM shipments;
ROLLBACK;

SET @ship_cnt_rb = 0;
SELECT COUNT(*) INTO @ship_cnt_rb FROM shipments;

CALL sp_log_test(
    @run_id, @run_marker, 'TRANSACTIONS', 'TX-02',
    'ROLLBACK completo dopo DELETE su tabella shipments',
    'START TRANSACTION; DELETE FROM shipments; ROLLBACK;',
    IF(@ship_cnt_rb = 2, 'SUPERATO', 'RISULTATO NON ATTESO'),
    '2 righe ripristinate in shipments',
    CONCAT(@ship_cnt_rb, ' righe in shipments'),
    'Verifica atomicità e rollback integrale'
);

-- ============================================================================
-- SEZIONE 13: CHIUSURA RUN E REPORT TABULARI FINALI
-- ============================================================================
SET @tot = 0;
SET @ok_cnt = 0;
SET @unexp_cnt = 0;
SET @err_cnt = 0;

SELECT
    COUNT(*),
    COALESCE(SUM(CASE WHEN outcome = 'SUPERATO' THEN 1 ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN outcome = 'RISULTATO NON ATTESO' THEN 1 ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN outcome = 'ERRORE' THEN 1 ELSE 0 END), 0)
INTO @tot, @ok_cnt, @unexp_cnt, @err_cnt
FROM test_execution_log
WHERE run_id = @run_id;

UPDATE test_execution_runs
SET finished_at = CURRENT_TIMESTAMP,
    total_tests = @tot,
    passed_tests = @ok_cnt,
    failed_tests = (@unexp_cnt + @err_cnt),
    unexpected_tests = @unexp_cnt,
    error_tests = @err_cnt,
    pass_rate_pct = ROUND((@ok_cnt * 100.0) / NULLIF(@tot, 0), 2)
WHERE run_id = @run_id;

-- REPORT 1: Storico di tutte le esecuzioni con marcatore progressivo + datetime
SELECT
    run_id AS `ID Progressivo`,
    run_marker AS `Marcatore Esecuzione`,
    started_at AS `Avvio`,
    finished_at AS `Fine`,
    total_tests AS `Test Totali`,
    passed_tests AS `Superati`,
    unexpected_tests AS `Risultati Non Attesi`,
    error_tests AS `Errori`,
    CONCAT(pass_rate_pct, '%') AS `Tasso Successo`
FROM test_execution_runs
ORDER BY run_id DESC;

-- REPORT 2: Registro dettagliato di ogni singolo test della run corrente
SELECT
    l.run_marker AS `Marcatore`,
    l.test_seq AS `#`,
    l.category AS `Categoria`,
    l.test_code AS `Codice`,
    l.outcome AS `Esito`,
    l.test_title AS `Descrizione Test`,
    l.executed_command AS `Comando Eseguito`,
    l.expected_result AS `Risultato Atteso`,
    l.actual_result AS `Risultato Rilevato`,
    l.diagnostic_notes AS `Note Diagnostiche`
FROM test_execution_log l
WHERE l.run_id = @run_id
ORDER BY l.test_seq ASC;
