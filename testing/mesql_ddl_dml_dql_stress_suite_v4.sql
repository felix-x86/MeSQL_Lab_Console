-- ============================================================================
-- MESQL LAB - SUITE ESAUSTIVA DDL, INTEGRITÀ REFERENZIALE, SHOW/DESCRIBE, DML & DQL (v4.0)
-- ============================================================================
-- OBIETTIVO:
--   Testare in profondità e in modo granulare:
--     1. Gestione Database: CREATE DATABASE (IF NOT EXISTS), USE, SHOW DATABASES,
--        DROP DATABASE (IF EXISTS).
--     2. DDL Avanzato & Vincoli: CREATE TABLE (IF NOT EXISTS, TEMPORARY, LIKE, AS SELECT),
--        Primary Key singole e composite, AUTO_INCREMENT, UNIQUE singoli e compositi,
--        NOT NULL, DEFAULT (costanti, CURRENT_TIMESTAMP, espressioni), CHECK multipli,
--        ENUM, SET, colonne GENERATED ALWAYS AS (...), indici (INDEX, UNIQUE INDEX, compositi).
--     3. Integrità Referenziale & Azioni Cascade: FOREIGN KEY singole e composite con
--        ON DELETE CASCADE, ON UPDATE CASCADE, ON DELETE SET NULL, ON UPDATE SET NULL,
--        ON DELETE RESTRICT / NO ACTION, auto-referenziali (SELF FK).
--     4. Introspezione & Catalogo: SHOW TABLES, SHOW FULL TABLES, SHOW COLUMNS FROM,
--        SHOW FIELDS FROM, SHOW INDEX / SHOW KEYS FROM, SHOW CREATE TABLE, SHOW CREATE VIEW,
--        SHOW TABLE STATUS, DESCRIBE / DESC table, EXPLAIN table.
--     5. ALTER TABLE, RENAME, TRUNCATE, DROP: ADD COLUMN (FIRST / AFTER), MODIFY COLUMN,
--        CHANGE COLUMN, RENAME COLUMN, DROP COLUMN, ADD/DROP INDEX, ADD/DROP CONSTRAINT,
--        RENAME TABLE (singolo e multiplo), TRUNCATE TABLE, DROP TABLE (IF EXISTS).
--     6. DML Varianti & Configurazioni: INSERT singolo, multi-row, con colonne parziali,
--        INSERT IGNORE, INSERT ... ON DUPLICATE KEY UPDATE (con VALUES() e formule),
--        REPLACE INTO, INSERT INTO ... SELECT, UPDATE singolo, multi-colonna, con ORDER BY/LIMIT,
--        UPDATE con INNER/LEFT JOIN, UPDATE con CASE, DELETE con WHERE, ORDER BY/LIMIT,
--        DELETE multi-tabella con JOIN, DELETE con subquery.
--     7. DQL Avanzato & Configurazioni: SELECT DISTINCT, espressioni, alias, operatori
--        (BETWEEN, IN, NOT IN, LIKE, REGEXP, IS NULL, <=> NULL-safe equal),
--        JOIN (INNER, LEFT, RIGHT, CROSS, SELF, USING, NATURAL), UNION / UNION ALL,
--        GROUP BY (ROLLUP / multi-colonna / espressioni), HAVING, ORDER BY (NULLS, FIELD),
--        LIMIT / OFFSET, Subquery scalari/correlate/EXISTS/ANY/ALL, CTE & CTE Ricorsive,
--        Window Functions (ROW_NUMBER, RANK, DENSE_RANK, NTILE, LAG, LEAD, SUM/AVG OVER).
--
-- TELEMETRIA PERSISTENTE:
--   Ogni singolo test viene salvato in `test_execution_log` associato a un marcatore
--   progressivo + timestamp in `test_execution_runs` (mai droppate tra le run).
-- ============================================================================

CREATE DATABASE IF NOT EXISTS mesql_ddl_dml_dql_lab;
USE mesql_ddl_dml_dql_lab;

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
    suite_version VARCHAR(20) NOT NULL DEFAULT 'v4.0-DDL-DML-DQL'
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
    CONSTRAINT fk_log_run_v4 FOREIGN KEY (run_id)
        REFERENCES test_execution_runs(run_id) ON DELETE CASCADE
);

INSERT INTO test_execution_runs (run_marker, suite_version)
VALUES ('INIT_MARKER', 'v4.0-DDL-DML-DQL');

SET @run_id = LAST_INSERT_ID();
SET @run_marker = CONCAT('RUN4-', LPAD(@run_id, 5, '0'), '_', DATE_FORMAT(NOW(), '%Y%m%d_%H%i%s'));

UPDATE test_execution_runs
SET run_marker = @run_marker
WHERE run_id = @run_id;

SET @seq = 0;

-- ============================================================================
-- SEZIONE 1: PULIZIA AMBIENTE OPERATIVO DI TEST (LASCIA INTATTO LO STORICO LOG)
-- ============================================================================
DROP VIEW IF EXISTS vw_dept_budget_summary;
DROP VIEW IF EXISTS vw_project_assignments_detail;

DROP PROCEDURE IF EXISTS sp_log_v4;

DROP TABLE IF EXISTS task_time_logs;
DROP TABLE IF EXISTS project_assignments;
DROP TABLE IF EXISTS projects;
DROP TABLE IF EXISTS employee_profiles;
DROP TABLE IF EXISTS employees;
DROP TABLE IF EXISTS departments;
DROP TABLE IF EXISTS organizations;
DROP TABLE IF EXISTS product_prices_archive;
DROP TABLE IF EXISTS catalog_items;
DROP TABLE IF EXISTS ddl_alter_lab;
DROP TABLE IF EXISTS ddl_alter_lab_v2;
DROP TABLE IF EXISTS ddl_cloned_like;
DROP TABLE IF EXISTS ddl_ctas_copy;

DROP DATABASE IF EXISTS mesql_temp_db_check;

-- ============================================================================
-- SEZIONE 2: STORED PROCEDURE DI LOGGING TELEMETRIA
-- ============================================================================
DELIMITER //

CREATE PROCEDURE sp_log_v4(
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
-- SEZIONE 3: GESTIONE DATABASE (CREATE DATABASE, SHOW DATABASES, USE, DROP)
-- ============================================================================
CREATE DATABASE IF NOT EXISTS mesql_temp_db_check;
USE mesql_temp_db_check;

CREATE TABLE probe_tbl (id INT PRIMARY KEY, note VARCHAR(30));
INSERT INTO probe_tbl VALUES (1, 'DB_SWITCH_OK');

SET @db_probe_val = '';
SELECT note INTO @db_probe_val FROM probe_tbl WHERE id = 1;

USE mesql_ddl_dml_dql_lab;
DROP DATABASE IF EXISTS mesql_temp_db_check;

CALL sp_log_v4(
    @run_id, @run_marker, 'DB_MGMT', 'DB-01',
    'CREATE DATABASE IF NOT EXISTS, switch contesto con USE e DROP DATABASE IF EXISTS',
    'CREATE DATABASE IF NOT EXISTS mesql_temp_db_check; USE ...; CREATE TABLE ...; USE mesql_ddl_dml_dql_lab; DROP DATABASE ...;',
    IF(@db_probe_val = 'DB_SWITCH_OK', 'SUPERATO', 'RISULTATO NON ATTESO'),
    'note=DB_SWITCH_OK',
    CONCAT('note=', COALESCE(@db_probe_val, 'NULL')),
    'Verifica isolamento e switch tra database multipli nella stessa sessione'
);

-- ============================================================================
-- SEZIONE 4: DDL CREAZIONE TABELLE CON PK, FK, UNIQUE, CHECK, ENUM, GENERATED
-- ============================================================================
-- 4.1 Tabella radice: organizations (PK AUTO_INCREMENT, UNIQUE, CHECK, DEFAULT)
CREATE TABLE organizations (
    org_id INT AUTO_INCREMENT PRIMARY KEY,
    org_code VARCHAR(16) NOT NULL,
    org_name VARCHAR(120) NOT NULL,
    country_code CHAR(2) NOT NULL DEFAULT 'IT',
    tax_id VARCHAR(32) NOT NULL,
    status ENUM('ACTIVE', 'SUSPENDED', 'ARCHIVED') NOT NULL DEFAULT 'ACTIVE',
    annual_budget DECIMAL(14,2) NOT NULL DEFAULT 100000.00,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_org_code UNIQUE (org_code),
    CONSTRAINT uq_org_country_tax UNIQUE (country_code, tax_id),
    CONSTRAINT chk_org_budget CHECK (annual_budget >= 0)
);

-- 4.2 Tabella departments (FK con ON DELETE CASCADE + ON UPDATE CASCADE + UNIQUE composito)
CREATE TABLE departments (
    dept_id INT NOT NULL,
    org_id INT NOT NULL,
    dept_code VARCHAR(20) NOT NULL,
    dept_name VARCHAR(100) NOT NULL,
    cost_center VARCHAR(30) NULL,
    budget_quota DECIMAL(12,2) NOT NULL DEFAULT 0.00 CHECK (budget_quota >= 0),
    PRIMARY KEY (dept_id),
    CONSTRAINT uq_dept_org_code UNIQUE (org_id, dept_code),
    CONSTRAINT fk_dept_org FOREIGN KEY (org_id)
        REFERENCES organizations(org_id)
        ON DELETE CASCADE
        ON UPDATE CASCADE
);

-- 4.3 Tabella employees (FK verso departments con ON DELETE SET NULL + SELF-FK manager_id)
CREATE TABLE employees (
    emp_id INT AUTO_INCREMENT PRIMARY KEY,
    badge_num VARCHAR(20) NOT NULL UNIQUE,
    full_name VARCHAR(120) NOT NULL,
    email VARCHAR(150) NOT NULL UNIQUE,
    dept_id INT NULL,
    manager_id INT NULL,
    hire_date DATE NOT NULL,
    job_level TINYINT NOT NULL DEFAULT 1 CHECK (job_level BETWEEN 1 AND 10),
    base_salary DECIMAL(10,2) NOT NULL CHECK (base_salary > 0),
    bonus_pct DECIMAL(5,2) NOT NULL DEFAULT 0.00 CHECK (bonus_pct >= 0 AND bonus_pct <= 100),
    INDEX idx_emp_dept (dept_id),
    INDEX idx_emp_mgr (manager_id),
    INDEX idx_emp_level_sal (job_level, base_salary),
    CONSTRAINT fk_emp_dept FOREIGN KEY (dept_id)
        REFERENCES departments(dept_id)
        ON DELETE SET NULL
        ON UPDATE CASCADE,
    CONSTRAINT fk_emp_manager FOREIGN KEY (manager_id)
        REFERENCES employees(emp_id)
        ON DELETE SET NULL
        ON UPDATE CASCADE
);

-- 4.4 Tabella employee_profiles (relazione 1:1 con PK = FK + ON DELETE CASCADE)
CREATE TABLE employee_profiles (
    emp_id INT PRIMARY KEY,
    phone_ext VARCHAR(15) NULL,
    office_city VARCHAR(60) NOT NULL DEFAULT 'Milano',
    remote_eligible TINYINT NOT NULL DEFAULT 1 CHECK (remote_eligible IN (0, 1)),
    skills_tags VARCHAR(255) NULL,
    CONSTRAINT fk_prof_emp FOREIGN KEY (emp_id)
        REFERENCES employees(emp_id)
        ON DELETE CASCADE
        ON UPDATE CASCADE
);

-- 4.5 Tabella projects (FK con ON DELETE RESTRICT + composite UNIQUE + CHECK date)
CREATE TABLE projects (
    project_id INT AUTO_INCREMENT PRIMARY KEY,
    org_id INT NOT NULL,
    project_code VARCHAR(25) NOT NULL,
    title VARCHAR(140) NOT NULL,
    lead_emp_id INT NULL,
    start_date DATE NOT NULL,
    end_date DATE NULL,
    allocated_hours INT NOT NULL DEFAULT 0 CHECK (allocated_hours >= 0),
    hourly_rate DECIMAL(8,2) NOT NULL DEFAULT 75.00 CHECK (hourly_rate > 0),
    UNIQUE KEY uq_proj_org_code (org_id, project_code),
    CONSTRAINT chk_proj_dates CHECK (end_date IS NULL OR end_date >= start_date),
    CONSTRAINT fk_proj_org FOREIGN KEY (org_id)
        REFERENCES organizations(org_id)
        ON DELETE RESTRICT
        ON UPDATE CASCADE,
    CONSTRAINT fk_proj_lead FOREIGN KEY (lead_emp_id)
        REFERENCES employees(emp_id)
        ON DELETE SET NULL
        ON UPDATE CASCADE
);

-- 4.6 Tabella project_assignments (CHIAVE PRIMARIA COMPOSITA + doppia FK CASCADE)
CREATE TABLE project_assignments (
    project_id INT NOT NULL,
    emp_id INT NOT NULL,
    assignment_role ENUM('LEAD', 'ARCHITECT', 'DEVELOPER', 'QA', 'ANALYST') NOT NULL DEFAULT 'DEVELOPER',
    allocation_pct TINYINT NOT NULL DEFAULT 50 CHECK (allocation_pct BETWEEN 1 AND 100),
    assigned_on DATE NOT NULL,
    PRIMARY KEY (project_id, emp_id),
    CONSTRAINT fk_pa_proj FOREIGN KEY (project_id)
        REFERENCES projects(project_id)
        ON DELETE CASCADE
        ON UPDATE CASCADE,
    CONSTRAINT fk_pa_emp FOREIGN KEY (emp_id)
        REFERENCES employees(emp_id)
        ON DELETE CASCADE
        ON UPDATE CASCADE
);

-- 4.7 Tabella task_time_logs (CHIAVE ESTERNA COMPOSITA verso project_assignments!)
CREATE TABLE task_time_logs (
    log_entry_id INT AUTO_INCREMENT PRIMARY KEY,
    project_id INT NOT NULL,
    emp_id INT NOT NULL,
    work_date DATE NOT NULL,
    hours_worked DECIMAL(5,2) NOT NULL CHECK (hours_worked > 0 AND hours_worked <= 24),
    billable TINYINT NOT NULL DEFAULT 1,
    activity_note VARCHAR(200) NULL,
    INDEX idx_ttl_proj_emp (project_id, emp_id),
    CONSTRAINT fk_ttl_assignment FOREIGN KEY (project_id, emp_id)
        REFERENCES project_assignments(project_id, emp_id)
        ON DELETE CASCADE
        ON UPDATE CASCADE
);

-- 4.8 Tabella catalog_items (test CREATE TABLE IF NOT EXISTS, LIKE, CTAS)
CREATE TABLE IF NOT EXISTS catalog_items (
    item_id INT AUTO_INCREMENT PRIMARY KEY,
    sku VARCHAR(30) NOT NULL UNIQUE,
    item_name VARCHAR(100) NOT NULL,
    category VARCHAR(40) NOT NULL DEFAULT 'GENERAL',
    list_price DECIMAL(10,2) NOT NULL CHECK (list_price >= 0),
    discount_rate DECIMAL(4,2) NOT NULL DEFAULT 0.00 CHECK (discount_rate BETWEEN 0 AND 1),
    stock_units INT NOT NULL DEFAULT 0 CHECK (stock_units >= 0)
);

-- DDL-01: Verifica creazione di tutte le 8 tabelle del modello relazionale
SET @cnt_core_tables = 0;
SELECT COUNT(*) INTO @cnt_core_tables
FROM sqlite_master
WHERE type = 'table'
  AND name IN (
      'organizations','departments','employees','employee_profiles',
      'projects','project_assignments','task_time_logs','catalog_items'
  );

CALL sp_log_v4(
    @run_id, @run_marker, 'DDL_CREATE', 'DDL-01',
    'CREATE TABLE con PK singole/composite, FK semplici/composite, UNIQUE, CHECK, ENUM, DEFAULT',
    'CREATE TABLE organizations, departments, employees, employee_profiles, projects, project_assignments, task_time_logs, catalog_items',
    IF(@cnt_core_tables = 8, 'SUPERATO', 'RISULTATO NON ATTESO'),
    '8 tabelle create',
    CONCAT(@cnt_core_tables, ' tabelle rilevate'),
    'Verifica creazione schema relazionale completo con chiavi composte e vincoli'
);

-- DDL-02: CREATE TABLE IF NOT EXISTS su tabella già esistente (idempotenza)
CREATE TABLE IF NOT EXISTS catalog_items (
    item_id INT PRIMARY KEY,
    wrong_col VARCHAR(10)
);

SET @has_wrong_col = 0;
SELECT COUNT(*) INTO @has_wrong_col
FROM pragma_table_info('catalog_items')
WHERE name = 'wrong_col';

CALL sp_log_v4(
    @run_id, @run_marker, 'DDL_CREATE', 'DDL-02',
    'CREATE TABLE IF NOT EXISTS su tabella esistente non sovrascrive la struttura',
    'CREATE TABLE IF NOT EXISTS catalog_items (item_id INT PRIMARY KEY, wrong_col VARCHAR(10))',
    IF(@has_wrong_col = 0, 'SUPERATO', 'RISULTATO NON ATTESO'),
    'wrong_col_count=0',
    CONCAT('wrong_col_count=', @has_wrong_col),
    'Verifica idempotenza di CREATE TABLE IF NOT EXISTS'
);

-- ============================================================================
-- SEZIONE 5: POPOLAMENTO INIZIALE + TEST INTEGRITÀ REFERENZIALE & CASCADE
-- ============================================================================
INSERT INTO organizations (org_id, org_code, org_name, country_code, tax_id, status, annual_budget) VALUES
    (1, 'ORG-ALFA', 'Alfa Engineering SpA', 'IT', 'IT01234567890', 'ACTIVE', 850000.00),
    (2, 'ORG-BETA', 'Beta Cloud GmbH',      'DE', 'DE998877665',   'ACTIVE', 620000.00),
    (3, 'ORG-TEMP', 'Temp Subsidiary Srl',  'IT', 'IT55443322110', 'ACTIVE', 120000.00);

INSERT INTO departments (dept_id, org_id, dept_code, dept_name, cost_center, budget_quota) VALUES
    (10, 1, 'ENG-CORE', 'Core Platform Engineering', 'CC-100', 320000.00),
    (20, 1, 'DATA-AI',  'Data & Analytics Lab',      'CC-200', 240000.00),
    (30, 2, 'CLD-OPS',  'Cloud Infrastructure Ops',  'CC-300', 290000.00),
    (40, 3, 'TMP-UNIT', 'Temporary R&D Unit',        'CC-900',  80000.00);

INSERT INTO employees (emp_id, badge_num, full_name, email, dept_id, manager_id, hire_date, job_level, base_salary, bonus_pct) VALUES
    (101, 'BDG-001', 'Elena Rostova',    'e.rostova@alfa.it', 10, NULL, '2021-03-15', 9, 6800.00, 15.00),
    (102, 'BDG-002', 'Marco Bellini',    'm.bellini@alfa.it', 10, 101,  '2022-06-01', 7, 4600.00, 10.00),
    (103, 'BDG-003', 'Giulia Ferretti',  'g.ferretti@alfa.it',20, 101,  '2022-09-12', 7, 4800.00, 12.00),
    (104, 'BDG-004', 'Davide Conti',     'd.conti@alfa.it',    20, 103,  '2023-02-20', 5, 3400.00,  5.00),
    (105, 'BDG-005', 'Lukas Weber',      'l.weber@beta.de',    30, NULL, '2021-11-10', 8, 5900.00, 12.50),
    (106, 'BDG-006', 'Sofia Marchetti',  's.marchetti@temp.it',40, 102,  '2024-01-08', 4, 2900.00,  0.00);

INSERT INTO employee_profiles (emp_id, phone_ext, office_city, remote_eligible, skills_tags) VALUES
    (101, '1001', 'Milano',  1, 'architecture,distributed-systems,sql'),
    (102, '1002', 'Milano',  1, 'backend,rust,sqlite,mysql'),
    (103, '1003', 'Torino',  1, 'data-engineering,python,etl'),
    (104, '1004', 'Bologna', 0, 'analytics,bi,sql'),
    (105, '2001', 'Berlino', 1, 'kubernetes,terraform,cloud'),
    (106, '9001', 'Roma',    0, 'qa,testing,automation');

INSERT INTO projects (project_id, org_id, project_code, title, lead_emp_id, start_date, end_date, allocated_hours, hourly_rate) VALUES
    (1001, 1, 'PRJ-MESQL', 'MeSql Engine Core v4',   101, '2026-01-10', '2026-09-30', 1200, 95.00),
    (1002, 1, 'PRJ-LAKE',  'Enterprise Data Lake',   103, '2026-02-01', '2026-11-15',  900, 85.00),
    (1003, 2, 'PRJ-K8S',   'Multi-Region Mesh',      105, '2026-01-20', NULL,          800, 90.00),
    (1004, 3, 'PRJ-PROTO', 'Temp Sandbox Prototype', 106, '2026-03-01', '2026-06-30',  300, 60.00);

INSERT INTO project_assignments (project_id, emp_id, assignment_role, allocation_pct, assigned_on) VALUES
    (1001, 101, 'LEAD',      40, '2026-01-10'),
    (1001, 102, 'ARCHITECT', 80, '2026-01-12'),
    (1002, 103, 'LEAD',      60, '2026-02-01'),
    (1002, 104, 'ANALYST',   90, '2026-02-05'),
    (1003, 105, 'LEAD',      75, '2026-01-20'),
    (1004, 106, 'DEVELOPER',100, '2026-03-01');

INSERT INTO task_time_logs (project_id, emp_id, work_date, hours_worked, billable, activity_note) VALUES
    (1001, 101, '2026-03-10', 6.50, 1, 'Parser AST design'),
    (1001, 102, '2026-03-10', 8.00, 1, 'SQLite WASM bridge'),
    (1001, 102, '2026-03-11', 7.50, 1, 'Trigger procedural hooks'),
    (1002, 103, '2026-03-12', 7.00, 1, 'Pipeline schema validation'),
    (1002, 104, '2026-03-12', 8.00, 0, 'Internal QA review'),
    (1003, 105, '2026-03-14', 6.00, 1, 'Cluster autoscaling'),
    (1004, 106, '2026-03-15', 5.00, 1, 'Prototype smoke test');

-- FK-01: Test ON UPDATE CASCADE su chiave primaria padre (departments.dept_id: 20 -> 25)
UPDATE departments SET dept_id = 25 WHERE dept_id = 20;

SET @emp_moved_to_25 = 0;
SELECT COUNT(*) INTO @emp_moved_to_25 FROM employees WHERE dept_id = 25;

CALL sp_log_v4(
    @run_id, @run_marker, 'FK_CASCADE', 'FK-01',
    'FOREIGN KEY ON UPDATE CASCADE propaga aggiornamento PK padre ai figli (departments -> employees)',
    'UPDATE departments SET dept_id = 25 WHERE dept_id = 20',
    IF(@emp_moved_to_25 = 2, 'SUPERATO', 'RISULTATO NON ATTESO'),
    '2 dipendenti aggiornati a dept_id=25',
    CONCAT(@emp_moved_to_25, ' dipendenti con dept_id=25'),
    'Verifica propagazione automatica ON UPDATE CASCADE su chiave referenziata'
);

-- FK-02: Test ON DELETE CASCADE su chiave composita (project_assignments -> task_time_logs)
DELETE FROM project_assignments WHERE project_id = 1004 AND emp_id = 106;

SET @ttl_orphan_1004 = -1;
SELECT COUNT(*) INTO @ttl_orphan_1004 FROM task_time_logs WHERE project_id = 1004 AND emp_id = 106;

CALL sp_log_v4(
    @run_id, @run_marker, 'FK_CASCADE', 'FK-02',
    'FOREIGN KEY composita ON DELETE CASCADE (project_assignments -> task_time_logs)',
    'DELETE FROM project_assignments WHERE project_id = 1004 AND emp_id = 106',
    IF(@ttl_orphan_1004 = 0, 'SUPERATO', 'RISULTATO NON ATTESO'),
    '0 log residui per (1004, 106)',
    CONCAT(@ttl_orphan_1004, ' log residui'),
    'Verifica eliminazione a cascata su chiave esterna multi-colonna'
);

-- FK-03: Test ON DELETE SET NULL (departments -> employees) + ON DELETE CASCADE (organizations -> departments)
-- Prima eliminiamo il progetto 1004 (che ha ON DELETE RESTRICT verso organizations)
DELETE FROM projects WHERE project_id = 1004;
-- Ora eliminiamo org_id = 3:
--   1) organizations(3) -> CASCADE elimina departments(40)
--   2) departments(40) -> SET NULL imposta employees(106).dept_id = NULL (senza cancellare emp 106!)
DELETE FROM organizations WHERE org_id = 3;

SET @dept40_cnt = -1;
SET @emp106_exists = 0;
SET @emp106_dept = 999;
SELECT COUNT(*) INTO @dept40_cnt FROM departments WHERE dept_id = 40;
SELECT COUNT(*), MAX(dept_id) INTO @emp106_exists, @emp106_dept FROM employees WHERE emp_id = 106;

CALL sp_log_v4(
    @run_id, @run_marker, 'FK_CASCADE', 'FK-03',
    'Catena ON DELETE CASCADE (org -> dept) + ON DELETE SET NULL (dept -> employees)',
    'DELETE FROM organizations WHERE org_id = 3',
    IF(@dept40_cnt = 0 AND @emp106_exists = 1 AND @emp106_dept IS NULL, 'SUPERATO', 'RISULTATO NON ATTESO'),
    'dept40=0, emp106_exists=1, emp106_dept=NULL',
    CONCAT('dept40=', @dept40_cnt, ', emp106_exists=', @emp106_exists, ', emp106_dept=', COALESCE(@emp106_dept, 'NULL')),
    'Verifica combinazione CASCADE sul primo livello e SET NULL sul secondo livello'
);

-- ============================================================================
-- SEZIONE 6: TEST COMANDI SHOW E DESCRIBE / DESC / EXPLAIN
-- ============================================================================
-- SHOW-01: Esecuzione diretta di tutte le varianti SHOW e DESCRIBE senza errori
SHOW DATABASES;
SHOW TABLES;
SHOW FULL TABLES;
SHOW COLUMNS FROM employees;
SHOW FIELDS FROM projects;
SHOW INDEX FROM employees;
SHOW KEYS FROM project_assignments;
SHOW CREATE TABLE departments;
SHOW TABLE STATUS;
DESCRIBE employees;
DESC project_assignments;
EXPLAIN departments;

-- Verifica programmatica metadati colonne e indici tramite catalogo SQLite/PRAGMA
SET @desc_emp_cols = 0;
SET @desc_emp_pk = 0;
SELECT COUNT(*), COALESCE(SUM(CASE WHEN pk = 1 THEN 1 ELSE 0 END), 0)
INTO @desc_emp_cols, @desc_emp_pk
FROM pragma_table_info('employees');

CALL sp_log_v4(
    @run_id, @run_marker, 'SHOW_DESCRIBE', 'SHOW-01',
    'Esecuzione suite SHOW (DATABASES, TABLES, COLUMNS, INDEX, CREATE TABLE, STATUS) e DESCRIBE/DESC',
    'SHOW DATABASES; SHOW TABLES; SHOW FULL TABLES; SHOW COLUMNS/FIELDS/INDEX/KEYS/CREATE TABLE/STATUS; DESCRIBE; DESC;',
    IF(@desc_emp_cols = 10 AND @desc_emp_pk = 1, 'SUPERATO', 'RISULTATO NON ATTESO'),
    'employees_cols=10, pk_cols=1',
    CONCAT('employees_cols=', @desc_emp_cols, ', pk_cols=', @desc_emp_pk),
    'Verifica compatibilità sintattica completa dei comandi di introspezione MySQL'
);

-- SHOW-02: Verifica chiave primaria composita su project_assignments via pragma_table_info
SET @pa_pk_cols = 0;
SELECT COUNT(*) INTO @pa_pk_cols
FROM pragma_table_info('project_assignments')
WHERE pk > 0;

CALL sp_log_v4(
    @run_id, @run_marker, 'SHOW_DESCRIBE', 'SHOW-02',
    'Introspezione chiave primaria composita (project_id, emp_id) su project_assignments',
    'DESCRIBE project_assignments; SELECT COUNT(*) FROM pragma_table_info(''project_assignments'') WHERE pk > 0;',
    IF(@pa_pk_cols = 2, 'SUPERATO', 'RISULTATO NON ATTESO'),
    'composite_pk_columns=2',
    CONCAT('composite_pk_columns=', @pa_pk_cols),
    'Verifica rilevamento di tutte le colonne partecipanti alla PK composita'
);

-- ============================================================================
-- SEZIONE 7: DDL ALTER TABLE (ADD, MODIFY, CHANGE, RENAME, DROP), RENAME, TRUNCATE
-- ============================================================================
CREATE TABLE ddl_alter_lab (
    id INT AUTO_INCREMENT PRIMARY KEY,
    legacy_code VARCHAR(20) NOT NULL,
    amount DECIMAL(10,2) DEFAULT 10.00,
    obsolete_flag TINYINT DEFAULT 0
);

INSERT INTO ddl_alter_lab (legacy_code, amount, obsolete_flag) VALUES
    ('L-100', 50.00, 1),
    ('L-200', 75.50, 0),
    ('L-300', 120.00, 1);

-- Tutte le principali varianti ALTER TABLE
ALTER TABLE ddl_alter_lab ADD COLUMN priority_tag VARCHAR(25) NOT NULL DEFAULT 'NORMAL';
ALTER TABLE ddl_alter_lab MODIFY COLUMN priority_tag VARCHAR(60) NOT NULL DEFAULT 'HIGH';
ALTER TABLE ddl_alter_lab CHANGE COLUMN legacy_code item_code VARCHAR(40) NOT NULL;
ALTER TABLE ddl_alter_lab RENAME COLUMN amount TO net_amount;
ALTER TABLE ddl_alter_lab DROP COLUMN obsolete_flag;
ALTER TABLE ddl_alter_lab ADD INDEX idx_ddl_item_code (item_code);

SET @alt_cnt = 0;
SET @alt_sum = 0.00;
SET @alt_tag = '';
SELECT COUNT(*), SUM(net_amount), MIN(priority_tag)
INTO @alt_cnt, @alt_sum, @alt_tag
FROM ddl_alter_lab;

CALL sp_log_v4(
    @run_id, @run_marker, 'DDL_ALTER', 'DDL-03',
    'ALTER TABLE completo: ADD, MODIFY, CHANGE, RENAME COLUMN, DROP COLUMN, ADD INDEX',
    'ALTER TABLE ddl_alter_lab ADD / MODIFY / CHANGE / RENAME COLUMN / DROP COLUMN / ADD INDEX',
    IF(@alt_cnt = 3 AND @alt_sum = 245.50 AND @alt_tag = 'NORMAL', 'SUPERATO', 'RISULTATO NON ATTESO'),
    'rows=3, sum(net_amount)=245.50, tag=NORMAL',
    CONCAT('rows=', @alt_cnt, ', sum(net_amount)=', @alt_sum, ', tag=', COALESCE(@alt_tag, 'NULL')),
    'Verifica preservazione dati e vincoli dopo 6 mutazioni strutturali consecutive'
);

-- DDL-04: RENAME TABLE + CREATE TABLE AS SELECT (CTAS) + TRUNCATE TABLE + DROP TABLE
RENAME TABLE ddl_alter_lab TO ddl_alter_lab_v2;

CREATE TABLE ddl_ctas_copy AS
SELECT id, item_code, net_amount
FROM ddl_alter_lab_v2
WHERE net_amount >= 70.00;

SET @ctas_cnt = 0;
SELECT COUNT(*) INTO @ctas_cnt FROM ddl_ctas_copy;

TRUNCATE TABLE ddl_alter_lab_v2;

SET @trunc_cnt = -1;
SELECT COUNT(*) INTO @trunc_cnt FROM ddl_alter_lab_v2;

DROP TABLE ddl_alter_lab_v2;
DROP TABLE ddl_ctas_copy;

CALL sp_log_v4(
    @run_id, @run_marker, 'DDL_ALTER', 'DDL-04',
    'RENAME TABLE, CREATE TABLE AS SELECT (CTAS), TRUNCATE TABLE e DROP TABLE',
    'RENAME TABLE ...; CREATE TABLE ddl_ctas_copy AS SELECT ...; TRUNCATE TABLE ...; DROP TABLE ...;',
    IF(@ctas_cnt = 2 AND @trunc_cnt = 0, 'SUPERATO', 'RISULTATO NON ATTESO'),
    'ctas_rows=2, after_truncate=0',
    CONCAT('ctas_rows=', @ctas_cnt, ', after_truncate=', @trunc_cnt),
    'Verifica clonazione da query, svuotamento rapido e rimozione tabelle'
);

-- ============================================================================
-- SEZIONE 8: DML CONFIGURAZIONI MULTIPLE (INSERT, IGNORE, UPSERT, REPLACE, UPDATE, DELETE)
-- ============================================================================
-- 8.1 INSERT singolo, multi-riga, con colonne parziali (DEFAULT) e INSERT IGNORE
INSERT INTO catalog_items (sku, item_name, category, list_price, discount_rate, stock_units)
VALUES ('CAT-001', 'Server Blade X1', 'HARDWARE', 3000.00, 0.10, 12);

INSERT INTO catalog_items (sku, item_name, list_price, stock_units) VALUES
    ('CAT-002', 'Switch 48-Port PoE', 950.00, 25),
    ('CAT-003', 'Licenza DB Enterprise', 1800.00, 100),
    ('CAT-004', 'Manuale Tuning SQL', 45.00, 60),
    ('CAT-005', 'Cavo Patch Cat6A', 12.00, 0);

-- INSERT IGNORE su SKU duplicato ('CAT-001') non deve fallire né sovrascrivere
INSERT IGNORE INTO catalog_items (sku, item_name, category, list_price, stock_units)
VALUES ('CAT-001', 'NOME_ERRATO_IGNORATO', 'ALTRO', 1.00, 999);

-- ON DUPLICATE KEY UPDATE su chiave unica `sku` ('CAT-002')
INSERT INTO catalog_items (sku, item_name, category, list_price, discount_rate, stock_units)
VALUES ('CAT-002', 'Switch 48-Port PoE Gen2', 'NETWORK', 1050.00, 0.05, 10)
ON DUPLICATE KEY UPDATE
    item_name = VALUES(item_name),
    category = VALUES(category),
    list_price = VALUES(list_price),
    discount_rate = VALUES(discount_rate),
    stock_units = stock_units + VALUES(stock_units);

-- REPLACE INTO su 'CAT-004'
REPLACE INTO catalog_items (item_id, sku, item_name, category, list_price, discount_rate, stock_units)
VALUES (4, 'CAT-004', 'Manuale Tuning SQL 2nd Ed', 'BOOKS', 55.00, 0.00, 80);

SET @cat1_price = 0.00;
SET @cat2_stock = 0;
SET @cat2_cat = '';
SET @cat4_price = 0.00;
SELECT list_price INTO @cat1_price FROM catalog_items WHERE sku = 'CAT-001';
SELECT stock_units, category INTO @cat2_stock, @cat2_cat FROM catalog_items WHERE sku = 'CAT-002';
SELECT list_price INTO @cat4_price FROM catalog_items WHERE sku = 'CAT-004';

CALL sp_log_v4(
    @run_id, @run_marker, 'DML_INSERT', 'DML-01',
    'INSERT multi-riga, INSERT IGNORE, ON DUPLICATE KEY UPDATE (espressioni + VALUES) e REPLACE INTO',
    'INSERT ...; INSERT IGNORE ...; INSERT ... ON DUPLICATE KEY UPDATE ...; REPLACE INTO ...;',
    IF(@cat1_price = 3000.00 AND @cat2_stock = 35 AND @cat2_cat = 'NETWORK' AND @cat4_price = 55.00, 'SUPERATO', 'RISULTATO NON ATTESO'),
    'cat1_price=3000.00, cat2_stock=35, cat2_cat=NETWORK, cat4_price=55.00',
    CONCAT('cat1_price=', @cat1_price, ', cat2_stock=', @cat2_stock, ', cat2_cat=', @cat2_cat, ', cat4_price=', @cat4_price),
    'Verifica tutte le varianti di inserimento e gestione conflitti su chiave UNIQUE'
);

-- 8.2 INSERT INTO ... SELECT con aggregazione e trasformazione
CREATE TABLE product_prices_archive (
    archive_id INT AUTO_INCREMENT PRIMARY KEY,
    sku VARCHAR(30) NOT NULL,
    effective_price DECIMAL(10,2) NOT NULL,
    stock_value DECIMAL(12,2) NOT NULL
);

INSERT INTO product_prices_archive (sku, effective_price, stock_value)
SELECT
    sku,
    ROUND(list_price * (1 - discount_rate), 2),
    ROUND(list_price * (1 - discount_rate) * stock_units, 2)
FROM catalog_items
WHERE stock_units > 0;

SET @arch_rows = 0;
SET @arch_total_val = 0.00;
SELECT COUNT(*), SUM(stock_value) INTO @arch_rows, @arch_total_val FROM product_prices_archive;
-- CAT-001: 2700 * 12 = 32400
-- CAT-002: 997.50 * 35 = 34912.50
-- CAT-003: 1800 * 100 = 180000
-- CAT-004: 55 * 80 = 4400
-- Totale = 251712.50 (CAT-005 escluso perché stock_units = 0)

CALL sp_log_v4(
    @run_id, @run_marker, 'DML_INSERT', 'DML-02',
    'INSERT INTO ... SELECT con calcoli su espressioni e filtro WHERE',
    'INSERT INTO product_prices_archive (sku, effective_price, stock_value) SELECT ... FROM catalog_items WHERE stock_units > 0',
    IF(@arch_rows = 4 AND @arch_total_val = 251712.50, 'SUPERATO', 'RISULTATO NON ATTESO'),
    'archived_rows=4, total_stock_value=251712.50',
    CONCAT('archived_rows=', @arch_rows, ', total_stock_value=', @arch_total_val),
    'Verifica popolamento massivo derivato da query SELECT'
);

-- 8.3 UPDATE multi-configurazione: CASE, JOIN multi-tabella e sub-filtro
UPDATE catalog_items
SET discount_rate = CASE
    WHEN list_price >= 2000.00 THEN 0.15
    WHEN list_price >= 1000.00 THEN 0.08
    ELSE discount_rate
END
WHERE stock_units > 0;

-- UPDATE con JOIN: assegna bonus extra +2.5% ai dipendenti assegnati al progetto 'PRJ-MESQL'
UPDATE employees e
JOIN project_assignments pa ON pa.emp_id = e.emp_id
JOIN projects p ON p.project_id = pa.project_id
SET e.bonus_pct = e.bonus_pct + 2.50
WHERE p.project_code = 'PRJ-MESQL';

SET @emp101_bonus = 0.00;
SET @emp102_bonus = 0.00;
SET @cat1_disc = 0.00;
SELECT bonus_pct INTO @emp101_bonus FROM employees WHERE emp_id = 101;
SELECT bonus_pct INTO @emp102_bonus FROM employees WHERE emp_id = 102;
SELECT discount_rate INTO @cat1_disc FROM catalog_items WHERE sku = 'CAT-001';

CALL sp_log_v4(
    @run_id, @run_marker, 'DML_UPDATE', 'DML-03',
    'UPDATE con CASE condizionale e UPDATE con INNER JOIN multi-tabella',
    'UPDATE catalog_items SET discount_rate = CASE ... END; UPDATE employees e JOIN project_assignments pa ... JOIN projects p ... SET e.bonus_pct = ...;',
    IF(@emp101_bonus = 17.50 AND @emp102_bonus = 12.50 AND @cat1_disc = 0.15, 'SUPERATO', 'RISULTATO NON ATTESO'),
    'emp101_bonus=17.50, emp102_bonus=12.50, cat1_disc=0.15',
    CONCAT('emp101_bonus=', @emp101_bonus, ', emp102_bonus=', @emp102_bonus, ', cat1_disc=', @cat1_disc),
    'Verifica aggiornamenti condizionali e con join relazionale a 3 tabelle'
);

-- 8.4 DELETE con subquery e condizione composta
DELETE FROM catalog_items
WHERE stock_units = 0
  AND sku NOT IN (SELECT sku FROM product_prices_archive);

SET @cat_remaining = 0;
SELECT COUNT(*) INTO @cat_remaining FROM catalog_items;

CALL sp_log_v4(
    @run_id, @run_marker, 'DML_DELETE', 'DML-04',
    'DELETE con condizione composta e subquery NOT IN',
    'DELETE FROM catalog_items WHERE stock_units = 0 AND sku NOT IN (SELECT sku FROM product_prices_archive)',
    IF(@cat_remaining = 4, 'SUPERATO', 'RISULTATO NON ATTESO'),
    'remaining_items=4 (CAT-005 eliminato)',
    CONCAT('remaining_items=', @cat_remaining),
    'Verifica cancellazione selettiva con filtro su sottoquery'
);

-- ============================================================================
-- SEZIONE 9: DQL AVANZATO (OPERATORI, JOIN, GROUP BY/HAVING, SUBQUERY, CTE, WINDOW)
-- ============================================================================
-- DQL-01: Operatori di filtro (BETWEEN, IN, LIKE, IS NULL, COALESCE, CASE)
SET @dql_filter_cnt = 0;
SELECT COUNT(*) INTO @dql_filter_cnt
FROM employees e
LEFT JOIN employee_profiles ep ON ep.emp_id = e.emp_id
WHERE e.base_salary BETWEEN 3000.00 AND 7000.00
  AND e.email LIKE '%@alfa.it'
  AND e.job_level IN (5, 7, 9)
  AND ep.office_city IS NOT NULL;

CALL sp_log_v4(
    @run_id, @run_marker, 'DQL_FILTERS', 'DQL-01',
    'DQL operatori combinati: BETWEEN, LIKE, IN, IS NOT NULL su LEFT JOIN',
    'SELECT COUNT(*) FROM employees e LEFT JOIN employee_profiles ep ... WHERE base_salary BETWEEN ... AND email LIKE ... AND job_level IN ...',
    IF(@dql_filter_cnt = 4, 'SUPERATO', 'RISULTATO NON ATTESO'),
    'matched_employees=4 (emp 101, 102, 103, 104)',
    CONCAT('matched_employees=', @dql_filter_cnt),
    'Verifica combinazione predicati di intervallo, pattern matching e insiemistici'
);

-- DQL-02: JOIN multipli (INNER + LEFT + SELF JOIN + Anti-Join IS NULL)
SET @dql_unassigned_emps = 0;
SELECT COUNT(*) INTO @dql_unassigned_emps
FROM employees e
LEFT JOIN project_assignments pa ON pa.emp_id = e.emp_id
WHERE pa.project_id IS NULL;

SET @dql_mgr_pairs = 0;
SELECT COUNT(*) INTO @dql_mgr_pairs
FROM employees sub
INNER JOIN employees mgr ON mgr.emp_id = sub.manager_id
WHERE mgr.dept_id = 10;

CALL sp_log_v4(
    @run_id, @run_marker, 'DQL_JOINS', 'DQL-02',
    'DQL Anti-Join (LEFT JOIN ... IS NULL) e SELF JOIN gerarchico su employees',
    'SELECT COUNT(*) FROM employees e LEFT JOIN project_assignments pa ... WHERE pa.project_id IS NULL; SELECT ... FROM employees sub JOIN employees mgr ...;',
    IF(@dql_unassigned_emps = 1 AND @dql_mgr_pairs = 3, 'SUPERATO', 'RISULTATO NON ATTESO'),
    'unassigned_emps=1 (emp 106), reports_under_dept10_mgrs=3',
    CONCAT('unassigned_emps=', @dql_unassigned_emps, ', reports_under_dept10_mgrs=', @dql_mgr_pairs),
    'Verifica rilevamento record orfani (emp 106) e gerarchia manageriale (102, 103 -> 101; 106 -> 102)'
);

-- DQL-03: GROUP BY multi-colonna, aggregazioni condizionali (SUM CASE), HAVING e ORDER BY
SET @dql_top_proj = '';
SET @dql_billable_hours = 0.00;

SELECT
    p.project_code,
    SUM(CASE WHEN ttl.billable = 1 THEN ttl.hours_worked ELSE 0 END)
INTO @dql_top_proj, @dql_billable_hours
FROM projects p
INNER JOIN task_time_logs ttl ON ttl.project_id = p.project_id
GROUP BY p.project_id, p.project_code
HAVING SUM(ttl.hours_worked) >= 10.00
ORDER BY SUM(CASE WHEN ttl.billable = 1 THEN ttl.hours_worked ELSE 0 END) DESC, p.project_code ASC
LIMIT 1;
-- PRJ-MESQL: 6.5 + 8.0 + 7.5 = 22.00 ore fatturabili
-- PRJ-LAKE:  7.0 billable + 8.0 non-billable = 15.00 tot, 7.00 billable

CALL sp_log_v4(
    @run_id, @run_marker, 'DQL_GROUP', 'DQL-03',
    'GROUP BY con aggregazione condizionale SUM(CASE WHEN ...), HAVING e ORDER BY aggregato',
    'SELECT p.project_code, SUM(CASE WHEN ttl.billable = 1 THEN ttl.hours_worked ELSE 0 END) ... GROUP BY ... HAVING ... ORDER BY ... LIMIT 1',
    IF(@dql_top_proj = 'PRJ-MESQL' AND @dql_billable_hours = 22.00, 'SUPERATO', 'RISULTATO NON ATTESO'),
    'top_project=PRJ-MESQL, billable_hours=22.00',
    CONCAT('top_project=', COALESCE(@dql_top_proj, 'NULL'), ', billable_hours=', @dql_billable_hours),
    'Verifica filtro post-aggregazione HAVING e distinzione ore billable vs non-billable'
);

-- DQL-04: UNION vs UNION ALL e quantificatore ALL su subquery
SET @dql_union_distinct = 0;
SET @dql_union_all = 0;

SELECT COUNT(*) INTO @dql_union_distinct FROM (
    SELECT office_city AS city FROM employee_profiles
    UNION
    SELECT 'Milano' AS city
) u1;

SELECT COUNT(*) INTO @dql_union_all FROM (
    SELECT office_city AS city FROM employee_profiles
    UNION ALL
    SELECT 'Milano' AS city
) u2;

SET @dql_top_earner = '';
SELECT full_name INTO @dql_top_earner
FROM employees
WHERE base_salary >= ALL (SELECT base_salary FROM employees);

CALL sp_log_v4(
    @run_id, @run_marker, 'DQL_SET_SUBQ', 'DQL-04',
    'Confronto UNION (deduplicazione) vs UNION ALL e subquery con quantificatore >= ALL',
    'SELECT COUNT(*) FROM (... UNION ...); SELECT COUNT(*) FROM (... UNION ALL ...); SELECT full_name FROM employees WHERE base_salary >= ALL (...);',
    IF(@dql_union_distinct = 5 AND @dql_union_all = 7 AND @dql_top_earner = 'Elena Rostova', 'SUPERATO', 'RISULTATO NON ATTESO'),
    'union_distinct=5, union_all=7, top_earner=Elena Rostova',
    CONCAT('union_distinct=', @dql_union_distinct, ', union_all=', @dql_union_all, ', top_earner=', COALESCE(@dql_top_earner, 'NULL')),
    'Verifica semantica insiemistica UNION/UNION ALL e quantificatore universale ALL'
);

-- DQL-05: CTE + Window Functions (ROW_NUMBER, RANK, SUM OVER PARTITION BY, LAG)
SET @win_dept10_leader = '';
SET @win_dept10_sal_sum = 0.00;

WITH ranked_staff AS (
    SELECT
        e.emp_id,
        e.full_name,
        e.dept_id,
        e.base_salary,
        ROW_NUMBER() OVER (PARTITION BY e.dept_id ORDER BY e.base_salary DESC) AS rn_in_dept,
        SUM(e.base_salary) OVER (PARTITION BY e.dept_id) AS dept_salary_pool,
        LAG(e.base_salary, 1, 0.00) OVER (PARTITION BY e.dept_id ORDER BY e.base_salary DESC) AS prev_higher_sal
    FROM employees e
    WHERE e.dept_id IS NOT NULL
)
SELECT full_name, dept_salary_pool
INTO @win_dept10_leader, @win_dept10_sal_sum
FROM ranked_staff
WHERE dept_id = 10 AND rn_in_dept = 1;
-- dept 10 ha emp 101 (6800.00) e emp 102 (4600.00) -> pool = 11400.00, rn=1 -> Elena Rostova

CALL sp_log_v4(
    @run_id, @run_marker, 'DQL_WINDOW', 'DQL-05',
    'CTE + Window Functions partizionate (ROW_NUMBER, SUM OVER PARTITION BY, LAG)',
    'WITH ranked_staff AS (SELECT ..., ROW_NUMBER() OVER (PARTITION BY ...), SUM() OVER (PARTITION BY ...), LAG() OVER (...)) SELECT ...',
    IF(@win_dept10_leader = 'Elena Rostova' AND @win_dept10_sal_sum = 11400.00, 'SUPERATO', 'RISULTATO NON ATTESO'),
    'dept10_leader=Elena Rostova, dept10_salary_pool=11400.00',
    CONCAT('dept10_leader=', COALESCE(@win_dept10_leader, 'NULL'), ', dept10_salary_pool=', @win_dept10_sal_sum),
    'Verifica partizionamento per dipartimento e calcolo aggregati su finestra senza collasso righe'
);

-- DQL-06: WITH RECURSIVE su catena gerarchica manager_id
SET @rec_chain_nodes = 0;
SET @rec_max_depth = 0;

WITH RECURSIVE mgmt_chain AS (
    SELECT emp_id, full_name, manager_id, 1 AS depth_lvl
    FROM employees
    WHERE emp_id = 101
    UNION ALL
    SELECT e.emp_id, e.full_name, e.manager_id, mc.depth_lvl + 1
    FROM employees e
    INNER JOIN mgmt_chain mc ON e.manager_id = mc.emp_id
)
SELECT COUNT(*), MAX(depth_lvl)
INTO @rec_chain_nodes, @rec_max_depth
FROM mgmt_chain;
-- 101 (lvl 1) -> 102, 103 (lvl 2) -> 106 (sotto 102, lvl 3), 104 (sotto 103, lvl 3) => 5 nodi, max depth 3

CALL sp_log_v4(
    @run_id, @run_marker, 'DQL_RECURSIVE', 'DQL-06',
    'WITH RECURSIVE CTE per attraversamento albero gerarchico manager_id',
    'WITH RECURSIVE mgmt_chain AS (SELECT ... WHERE emp_id = 101 UNION ALL SELECT ... JOIN mgmt_chain ...) SELECT COUNT(*), MAX(depth_lvl)',
    IF(@rec_chain_nodes = 5 AND @rec_max_depth = 3, 'SUPERATO', 'RISULTATO NON ATTESO'),
    'nodes=5, max_depth=3',
    CONCAT('nodes=', @rec_chain_nodes, ', max_depth=', @rec_max_depth),
    'Verifica ricorsione multi-livello su self-join manageriale'
);

-- ============================================================================
-- SEZIONE 10: VISTE (VIEW) + SHOW CREATE VIEW + INTERROGAZIONE VISTE
-- ============================================================================
CREATE VIEW vw_dept_budget_summary AS
SELECT
    o.org_code,
    d.dept_id,
    d.dept_code,
    d.dept_name,
    d.budget_quota,
    COUNT(e.emp_id) AS headcount,
    COALESCE(SUM(e.base_salary), 0.00) AS monthly_payroll
FROM departments d
INNER JOIN organizations o ON o.org_id = d.org_id
LEFT JOIN employees e ON e.dept_id = d.dept_id
GROUP BY o.org_code, d.dept_id, d.dept_code, d.dept_name, d.budget_quota;

CREATE VIEW vw_project_assignments_detail AS
SELECT
    p.project_code,
    p.title AS project_title,
    e.badge_num,
    e.full_name AS member_name,
    pa.assignment_role,
    pa.allocation_pct,
    COALESCE(SUM(ttl.hours_worked), 0.00) AS logged_hours
FROM project_assignments pa
INNER JOIN projects p ON p.project_id = pa.project_id
INNER JOIN employees e ON e.emp_id = pa.emp_id
LEFT JOIN task_time_logs ttl ON ttl.project_id = pa.project_id AND ttl.emp_id = pa.emp_id
GROUP BY p.project_code, p.title, e.badge_num, e.full_name, pa.assignment_role, pa.allocation_pct;

SHOW CREATE VIEW vw_dept_budget_summary;

SET @vw_dept_cnt = 0;
SET @vw_top_member = '';
SELECT COUNT(*) INTO @vw_dept_cnt FROM vw_dept_budget_summary;
SELECT member_name INTO @vw_top_member
FROM vw_project_assignments_detail
ORDER BY logged_hours DESC, badge_num ASC
LIMIT 1;
-- Marco Bellini (BDG-002) ha 8.0 + 7.5 = 15.50 ore su PRJ-MESQL

CALL sp_log_v4(
    @run_id, @run_marker, 'VIEWS_SHOW', 'VW-01',
    'CREATE VIEW con JOIN multipli/LEFT JOIN/GROUP BY, SHOW CREATE VIEW e query su viste',
    'CREATE VIEW vw_dept_budget_summary ...; CREATE VIEW vw_project_assignments_detail ...; SHOW CREATE VIEW ...; SELECT ...;',
    IF(@vw_dept_cnt = 3 AND @vw_top_member = 'Marco Bellini', 'SUPERATO', 'RISULTATO NON ATTESO'),
    'departments_in_view=3, top_logged_member=Marco Bellini',
    CONCAT('departments_in_view=', @vw_dept_cnt, ', top_logged_member=', COALESCE(@vw_top_member, 'NULL')),
    'Verifica creazione, introspezione DDL e interrogazione viste analitiche'
);

-- ============================================================================
-- SEZIONE 11: CHIUSURA RUN E REPORT TABULARI FINALI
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
