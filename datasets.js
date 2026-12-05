// =========================================================================
// DATASET DIDATTICI PRECARICATI (ESTENSIBILE)
// =========================================================================

const DIDACTIC_DATASETS = [
  {
    id: "scuola_db",
    label: "🎓 Scuola (Studenti & Voti)",
    description: "Anagrafica studenti con indirizzi ENUM e registro valutazioni con chiave esterna.",
    setupSql: `
CREATE TABLE studenti (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  matricola VARCHAR(10) NOT NULL UNIQUE,
  nome VARCHAR(50) NOT NULL,
  cognome VARCHAR(50) NOT NULL,
  indirizzo ENUM('Informatica', 'Elettronica', 'Meccanica') DEFAULT 'Informatica',
  data_iscrizione DATE NOT NULL,
  PRIMARY KEY (id)
);

CREATE TABLE voti (
  id INT AUTO_INCREMENT PRIMARY KEY,
  studente_id INT UNSIGNED NOT NULL,
  materia VARCHAR(40) NOT NULL,
  voto DECIMAL(4,2) NOT NULL,
  data_prova DATE NOT NULL,
  FOREIGN KEY (studente_id) REFERENCES studenti(id) ON DELETE CASCADE ON UPDATE CASCADE
);

INSERT INTO studenti (matricola, nome, cognome, indirizzo, data_iscrizione) VALUES
  ('MAT001', 'Luca', 'Bianchi', 'Informatica', '2025-09-12'),
  ('MAT002', 'Giulia', 'Verdi', 'Elettronica', '2025-09-14'),
  ('MAT003', 'Marco', 'Rossi', 'Informatica', '2025-09-15'),
  ('MAT004', 'Sara', 'Neri', 'Meccanica', '2025-09-20');

INSERT INTO voti (studente_id, materia, voto, data_prova) VALUES
  (1, 'Basi di Dati', 8.50, '2026-02-10'),
  (1, 'Sistemi e Reti', 7.75, '2026-02-18'),
  (2, 'Elettrotecnica', 9.00, '2026-02-12'),
  (3, 'Basi di Dati', 6.25, '2026-02-10'),
  (3, 'Informatica', 8.00, '2026-03-01');
    `.trim(),
    starterQuery: `-- Scenario Scuola caricato! Prova ad eseguire questa query:
SELECT s.matricola,
       CONCAT(s.nome, ' ', s.cognome) AS studente,
       s.indirizzo,
       COUNT(v.id) AS num_prove,
       ROUND(AVG(v.voto), 2) AS media_voti
FROM studenti s
LEFT JOIN voti v ON s.id = v.studente_id
GROUP BY s.id, s.matricola, s.nome, s.cognome, s.indirizzo
ORDER BY media_voti DESC;`
  },
  {
    id: "ecommerce_db",
    label: "🛒 E-Commerce (Ordini & Prodotti)",
    description: "Clienti, catalogo prodotti, ordini e righe ordine (relazione N:M).",
    setupSql: `
CREATE TABLE clienti (
  id INT AUTO_INCREMENT PRIMARY KEY,
  nome VARCHAR(60) NOT NULL,
  email VARCHAR(100) NOT NULL UNIQUE,
  citta VARCHAR(50) NOT NULL
);

CREATE TABLE prodotti (
  id INT AUTO_INCREMENT PRIMARY KEY,
  codice VARCHAR(15) NOT NULL UNIQUE,
  descrizione VARCHAR(100) NOT NULL,
  categoria VARCHAR(40) NOT NULL,
  prezzo_unitario DECIMAL(8,2) NOT NULL,
  giacenza INT NOT NULL DEFAULT 0
);

CREATE TABLE ordini (
  id INT AUTO_INCREMENT PRIMARY KEY,
  cliente_id INT NOT NULL,
  data_ordine DATETIME NOT NULL,
  stato ENUM('In lavorazione', 'Spedito', 'Consegnato') DEFAULT 'In lavorazione',
  FOREIGN KEY (cliente_id) REFERENCES clienti(id) ON DELETE RESTRICT
);

CREATE TABLE dettagli_ordine (
  ordine_id INT NOT NULL,
  prodotto_id INT NOT NULL,
  quantita INT NOT NULL,
  prezzo_applicato DECIMAL(8,2) NOT NULL,
  PRIMARY KEY (ordine_id, prodotto_id),
  FOREIGN KEY (ordine_id) REFERENCES ordini(id) ON DELETE CASCADE,
  FOREIGN KEY (prodotto_id) REFERENCES prodotti(id) ON DELETE RESTRICT
);

INSERT INTO clienti (nome, email, citta) VALUES
  ('Elena Conti', 'elena.conti@example.it', 'Milano'),
  ('Davide Gallo', 'd.gallo@example.it', 'Torino'),
  ('Chiara Fontana', 'c.fontana@example.it', 'Bologna');

INSERT INTO prodotti (codice, descrizione, categoria, prezzo_unitario, giacenza) VALUES
  ('PRD-01', 'Tastiera Meccanica RGB', 'Periferiche', 89.90, 25),
  ('PRD-02', 'Monitor 27 pollici IPS', 'Monitor', 249.00, 12),
  ('PRD-03', 'Mouse Wireless Ergonomico', 'Periferiche', 45.50, 40),
  ('PRD-04', 'Hub USB-C 7-in-1', 'Accessori', 34.00, 30);

INSERT INTO ordini (cliente_id, data_ordine, stato) VALUES
  (1, '2026-03-10 10:30:00', 'Consegnato'),
  (1, '2026-03-18 16:15:00', 'Spedito'),
  (2, '2026-03-19 09:45:00', 'In lavorazione');

INSERT INTO dettagli_ordine (ordine_id, prodotto_id, quantita, prezzo_applicato) VALUES
  (1, 1, 1, 89.90),
  (1, 3, 2, 45.50),
  (2, 2, 1, 249.00),
  (3, 1, 1, 89.90),
  (3, 4, 3, 34.00);
    `.trim(),
    starterQuery: `-- Scenario E-Commerce caricato! Calcolo totale per ogni ordine:
SELECT o.id AS num_ordine,
       c.nome AS cliente,
       DATE_FORMAT(o.data_ordine, '%d/%m/%Y') AS data,
       o.stato,
       SUM(d.quantita * d.prezzo_applicato) AS totale_euro
FROM ordini o
JOIN clienti c ON o.cliente_id = c.id
JOIN dettagli_ordine d ON o.id = d.ordine_id
GROUP BY o.id, c.nome, o.data_ordine, o.stato;`
  },
  {
    id: "azienda_db",
    label: "🏢 Azienda (Dipartimenti & Dipendenti)",
    description: "Struttura aziendale con autorelazione (manager) e stipendi.",
    setupSql: `
CREATE TABLE dipartimenti (
  id INT AUTO_INCREMENT PRIMARY KEY,
  nome VARCHAR(50) NOT NULL UNIQUE,
  sede VARCHAR(50) NOT NULL,
  budget DECIMAL(12,2) NOT NULL
);

CREATE TABLE dipendenti (
  id INT AUTO_INCREMENT PRIMARY KEY,
  nome VARCHAR(50) NOT NULL,
  cognome VARCHAR(50) NOT NULL,
  ruolo VARCHAR(60) NOT NULL,
  stipendio DECIMAL(9,2) NOT NULL,
  data_assunzione DATE NOT NULL,
  dipartimento_id INT NOT NULL,
  manager_id INT NULL,
  FOREIGN KEY (dipartimento_id) REFERENCES dipartimenti(id) ON UPDATE CASCADE,
  FOREIGN KEY (manager_id) REFERENCES dipendenti(id) ON DELETE SET NULL
);

INSERT INTO dipartimenti (nome, sede, budget) VALUES
  ('Sviluppo Software', 'Milano', 450000.00),
  ('Infrastrutture Cloud', 'Roma', 320000.00),
  ('Risorse Umane', 'Milano', 150000.00);

INSERT INTO dipendenti (nome, cognome, ruolo, stipendio, data_assunzione, dipartimento_id, manager_id) VALUES
  ('Roberto', 'Ferri', 'CTO', 5200.00, '2021-01-15', 1, NULL),
  ('Alessia', 'Marini', 'Tech Lead', 3900.00, '2022-04-01', 1, 1),
  ('Simone', 'Riva', 'Backend Developer', 2850.00, '2024-09-10', 1, 2),
  ('Valentina', 'Moretti', 'Cloud Architect', 4100.00, '2022-06-20', 2, 1),
  ('Federica', 'Costa', 'HR Manager', 3400.00, '2023-02-01', 3, NULL);
    `.trim(),
    starterQuery: `-- Scenario Azienda caricato! Dipendenti con relativo dipartimento e responsabile (Self-Join):
SELECT CONCAT(d.nome, ' ', d.cognome) AS dipendente,
       d.ruolo,
       dip.nome AS dipartimento,
       IFNULL(CONCAT(m.nome, ' ', m.cognome), 'Nessuno (Top Management)') AS responsabile
FROM dipendenti d
JOIN dipartimenti dip ON d.dipartimento_id = dip.id
LEFT JOIN dipendenti m ON d.manager_id = m.id;`
  },
  {
    id: "biblioteca_db",
    label: "📚 Biblioteca (Libri & Prestiti)",
    description: "Catalogo libri, autori, utenti e storico prestiti con date.",
    setupSql: `
CREATE TABLE libri (
  isbn VARCHAR(17) PRIMARY KEY,
  titolo VARCHAR(120) NOT NULL,
  autore VARCHAR(80) NOT NULL,
  anno_pubblicazione INT NOT NULL,
  copie_disponibili INT NOT NULL DEFAULT 1
);

CREATE TABLE utenti_biblio (
  id INT AUTO_INCREMENT PRIMARY KEY,
  tessera VARCHAR(12) NOT NULL UNIQUE,
  nominativo VARCHAR(80) NOT NULL,
  telefono VARCHAR(20)
);

CREATE TABLE prestiti (
  id INT AUTO_INCREMENT PRIMARY KEY,
  libro_isbn VARCHAR(17) NOT NULL,
  utente_id INT NOT NULL,
  data_prestito DATE NOT NULL,
  data_restituzione DATE NULL,
  FOREIGN KEY (libro_isbn) REFERENCES libri(isbn) ON UPDATE CASCADE,
  FOREIGN KEY (utente_id) REFERENCES utenti_biblio(id) ON DELETE CASCADE
);

INSERT INTO libri VALUES
  ('978-8804668237', '1984', 'George Orwell', 1949, 3),
  ('978-8807900426', 'Il nome della rosa', 'Umberto Eco', 1980, 2),
  ('978-8806219338', 'Se questo è un uomo', 'Primo Levi', 1947, 4);

INSERT INTO utenti_biblio (tessera, nominativo, telefono) VALUES
  ('BIB-101', 'Matteo Villa', '333-1122334'),
  ('BIB-102', 'Laura Colombo', '339-9988776');

INSERT INTO prestiti (libro_isbn, utente_id, data_prestito, data_restituzione) VALUES
  ('978-8804668237', 1, '2026-02-01', '2026-02-15'),
  ('978-8807900426', 2, '2026-03-05', NULL);
    `.trim(),
    starterQuery: `-- Scenario Biblioteca caricato! Prestiti ancora in corso (non restituiti):
SELECT u.tessera, u.nominativo, l.titolo, p.data_prestito,
       DATEDIFF(CURDATE(), p.data_prestito) AS giorni_trascorsi
FROM prestiti p
JOIN utenti_biblio u ON p.utente_id = u.id
JOIN libri l ON p.libro_isbn = l.isbn
WHERE p.data_restituzione IS NULL;`
  }
];