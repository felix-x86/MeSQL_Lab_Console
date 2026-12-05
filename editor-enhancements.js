// =========================================================================
// EDITOR ENHANCEMENTS: SYNTAX HIGHLIGHTING + INTELLISENSE (SQL/MYSQL)
// =========================================================================

const SQL_KEYWORDS = [
  'SELECT', 'DISTINCT', 'FROM', 'WHERE', 'AND', 'OR', 'NOT', 'IN', 'BETWEEN', 'LIKE', 'IS', 'NULL',
  'AS', 'JOIN', 'INNER JOIN', 'LEFT JOIN', 'RIGHT JOIN', 'ON', 'USING',
  'GROUP BY', 'HAVING', 'ORDER BY', 'ASC', 'DESC', 'LIMIT', 'OFFSET', 'UNION', 'UNION ALL',
  'INSERT INTO', 'VALUES', 'UPDATE', 'SET', 'DELETE FROM', 'TRUNCATE TABLE',
  'CREATE DATABASE', 'DROP DATABASE', 'USE', 'SHOW DATABASES', 'SHOW TABLES', 'SHOW FULL TABLES',
  'CREATE TABLE', 'IF NOT EXISTS', 'IF EXISTS', 'ALTER TABLE', 'ADD COLUMN', 'DROP COLUMN', 'DROP TABLE',
  'CREATE VIEW', 'DROP VIEW', 'CREATE INDEX', 'DROP INDEX', 'DESCRIBE', 'SHOW CREATE TABLE',
  'PRIMARY KEY', 'FOREIGN KEY', 'REFERENCES', 'ON DELETE CASCADE', 'AUTO_INCREMENT', 'UNIQUE', 'DEFAULT', 'CHECK', 'ENUM',
  'INT', 'INTEGER', 'UNSIGNED', 'VARCHAR', 'TEXT', 'DECIMAL', 'FLOAT', 'BOOLEAN', 'DATE', 'DATETIME', 'TIMESTAMP',
  'COUNT', 'SUM', 'AVG', 'MIN', 'MAX', 'ROUND', 'COALESCE', 'IFNULL', 'IF',
  'NOW', 'CURDATE', 'CURTIME', 'YEAR', 'MONTH', 'DAY', 'DATEDIFF', 'DATE_FORMAT', 'DATE_ADD', 'DATE_SUB',
  'WITH', 'RECURSIVE', 'TOP(100)'
];

class SqlEditorEnhancer {
  constructor(textareaEl, highlightCodeEl, autocompleteBoxEl, getSchemaFn) {
    this.textarea = textareaEl;
    this.codeEl = highlightCodeEl;
    this.preEl = highlightCodeEl.parentElement;
    this.acBox = autocompleteBoxEl;
    this.getSchema = getSchemaFn;

    this.suggestions = [];
    this.selectedIndex = 0;
    this.currentWordRange = { start: 0, end: 0 };

    this.bindEvents();
    this.updateHighlight();
  }

  bindEvents() {
    this.textarea.addEventListener('input', () => {
      this.updateHighlight();
      this.updateAutocomplete();
    });

    this.textarea.addEventListener('scroll', () => {
      this.preEl.scrollTop = this.textarea.scrollTop;
      this.preEl.scrollLeft = this.textarea.scrollLeft;
      this.hideAutocomplete();
    });

    this.textarea.addEventListener('keydown', (e) => {
      if (!this.acBox.classList.contains('hidden')) {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          this.selectedIndex = (this.selectedIndex + 1) % this.suggestions.length;
          this.renderAutocomplete();
          return;
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          this.selectedIndex = (this.selectedIndex - 1 + this.suggestions.length) % this.suggestions.length;
          this.renderAutocomplete();
          return;
        }
        if (e.key === 'Enter' || e.key === 'Tab') {
          if (!e.ctrlKey && !e.metaKey) {
            e.preventDefault();
            this.applySuggestion(this.suggestions[this.selectedIndex]);
            return;
          }
        }
        if (e.key === 'Escape') {
          e.preventDefault();
          this.hideAutocomplete();
          return;
        }
      }

      if (e.key === 'Tab' && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        const start = this.textarea.selectionStart;
        const end = this.textarea.selectionEnd;
        this.textarea.value = this.textarea.value.substring(0, start) + '  ' + this.textarea.value.substring(end);
        this.textarea.selectionStart = this.textarea.selectionEnd = start + 2;
        this.updateHighlight();
      }
    });

    document.addEventListener('click', (e) => {
      if (e.target !== this.textarea && !this.acBox.contains(e.target)) {
        this.hideAutocomplete();
      }
    });
  }

  updateHighlight() {
    let text = this.textarea.value;
    if (text.endsWith('\n')) text += ' ';
    this.codeEl.innerHTML = this.tokenizeAndHighlight(text);
  }

  tokenizeAndHighlight(sql) {
    const tokenRegex = /(--[^\n]*|\/\*[\s\S]*?\*\/)|('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`[^`]*`)|(@[a-zA-Z0-9_.$]+)|\b(\d+(?:\.\d+)?)\b|\b([a-zA-Z_][a-zA-Z0-9_]*)\b/g;

    const kwSet = new Set([
      'SELECT', 'DISTINCT', 'FROM', 'WHERE', 'AND', 'OR', 'NOT', 'IN', 'BETWEEN', 'LIKE', 'IS', 'NULL',
      'AS', 'JOIN', 'INNER', 'LEFT', 'RIGHT', 'OUTER', 'ON', 'USING', 'GROUP', 'BY', 'HAVING', 'ORDER',
      'ASC', 'DESC', 'LIMIT', 'OFFSET', 'UNION', 'ALL', 'INSERT', 'INTO', 'VALUES', 'UPDATE', 'SET',
      'DELETE', 'TRUNCATE', 'TABLE', 'CREATE', 'DATABASE', 'SCHEMA', 'IF', 'EXISTS', 'DROP', 'USE',
      'ALTER', 'ADD', 'COLUMN', 'VIEW', 'INDEX', 'KEY', 'PRIMARY', 'FOREIGN', 'REFERENCES', 'CASCADE',
      'AUTO_INCREMENT', 'AUTOINCREMENT', 'UNIQUE', 'DEFAULT', 'CHECK', 'ENUM', 'SHOW', 'FULL', 'TABLES',
      'DATABASES', 'DESCRIBE', 'DESC', 'COLUMNS', 'WITH', 'RECURSIVE', 'INT', 'INTEGER', 'UNSIGNED',
      'VARCHAR', 'TEXT', 'DECIMAL', 'FLOAT', 'REAL', 'BOOLEAN', 'DATE', 'DATETIME', 'TIMESTAMP',
      'ENGINE', 'CHARSET', 'TOP', 'INTERVAL'
    ]);

    const fnSet = new Set([
      'COUNT', 'SUM', 'AVG', 'MIN', 'MAX', 'ROUND', 'COALESCE', 'IFNULL',
      'NOW', 'SYSDATE', 'CURDATE', 'CURTIME', 'YEAR', 'MONTH', 'DAY', 'HOUR', 'MINUTE', 'SECOND',
      'DATEDIFF', 'DATE_FORMAT', 'DATE_ADD', 'DATE_SUB', 'RAND', 'UPPER', 'LOWER', 'LENGTH', 'SUBSTR'
    ]);

    let result = '';
    let lastIndex = 0;
    let match;

    while ((match = tokenRegex.exec(sql)) !== null) {
      result += this.escapeHtml(sql.slice(lastIndex, match.index));
      const [full, comment, str, sessionVar, num, word] = match;

      if (comment) {
        result += `<span class="tok-comment">${this.escapeHtml(comment)}</span>`;
      } else if (str) {
        result += `<span class="tok-string">${this.escapeHtml(str)}</span>`;
      } else if (sessionVar) {
        result += `<span class="tok-var">${this.escapeHtml(sessionVar)}</span>`;
      } else if (num) {
        result += `<span class="tok-number">${this.escapeHtml(num)}</span>`;
      } else if (word) {
        const upper = word.toUpperCase();
        if (kwSet.has(upper)) {
          result += `<span class="tok-keyword">${this.escapeHtml(word)}</span>`;
        } else if (fnSet.has(upper)) {
          result += `<span class="tok-func">${this.escapeHtml(word)}</span>`;
        } else {
          result += this.escapeHtml(word);
        }
      }

      lastIndex = tokenRegex.lastIndex;
    }

    result += this.escapeHtml(sql.slice(lastIndex));
    return result;
  }

  updateAutocomplete() {
    const pos = this.textarea.selectionStart;
    const textBefore = this.textarea.value.slice(0, pos);

    const wordMatch = textBefore.match(/([@a-zA-Z_][a-zA-Z0-9_]*)$/);
    if (!wordMatch || wordMatch[1].length < 2) {
      this.hideAutocomplete();
      return;
    }

    const prefix = wordMatch[1];
    const upperPrefix = prefix.toUpperCase();
    this.currentWordRange = { start: pos - prefix.length, end: pos };

    const schema = this.getSchema ? this.getSchema() : { tables: [], columns: [], vars: [] };
    const candidates = [];

    schema.tables.forEach(t => candidates.push({ label: t, type: 'Tabella' }));
    schema.columns.forEach(c => candidates.push({ label: c, type: 'Colonna' }));
    schema.vars.forEach(v => candidates.push({ label: `@${v}`, type: 'Variabile' }));
    SQL_KEYWORDS.forEach(kw => candidates.push({ label: kw, type: 'SQL' }));

    const seen = new Set();
    this.suggestions = candidates.filter(item => {
      const upperLabel = item.label.toUpperCase();
      if (seen.has(upperLabel)) return false;
      if (upperLabel === upperPrefix) return false;
      if (upperLabel.startsWith(upperPrefix)) {
        seen.add(upperLabel);
        return true;
      }
      return false;
    }).slice(0, 8);

    if (this.suggestions.length === 0) {
      this.hideAutocomplete();
      return;
    }

    this.selectedIndex = 0;
    this.positionAutocomplete(pos);
    this.renderAutocomplete();
  }

  renderAutocomplete() {
    this.acBox.innerHTML = '';
    this.suggestions.forEach((item, idx) => {
      const div = document.createElement('div');
      div.className = `ac-item ${idx === this.selectedIndex ? 'active' : ''}`;
      div.innerHTML = `
        <span class="ac-label">${this.escapeHtml(item.label)}</span>
        <span class="ac-type">${item.type}</span>
      `;
      div.addEventListener('mousedown', (e) => {
        e.preventDefault();
        this.applySuggestion(item);
      });
      this.acBox.appendChild(div);
    });
    this.acBox.classList.remove('hidden');
  }

  applySuggestion(item) {
    if (!item) return;
    const before = this.textarea.value.slice(0, this.currentWordRange.start);
    const after = this.textarea.value.slice(this.currentWordRange.end);
    this.textarea.value = before + item.label + after;

    const newCursorPos = this.currentWordRange.start + item.label.length;
    this.textarea.selectionStart = this.textarea.selectionEnd = newCursorPos;
    this.textarea.focus();

    this.hideAutocomplete();
    this.updateHighlight();
  }

  hideAutocomplete() {
    this.acBox.classList.add('hidden');
  }

  positionAutocomplete(cursorPos) {
    const textUpToCursor = this.textarea.value.slice(0, cursorPos);
    const lines = textUpToCursor.split('\n');
    const currentLineIdx = lines.length - 1;
    const currentColIdx = lines[currentLineIdx].length;

    const lineHeight = 22.1;
    const charWidth = 8.4;
    const padding = 15;

    let top = padding + (currentLineIdx + 1) * lineHeight - this.textarea.scrollTop;
    let left = padding + currentColIdx * charWidth - this.textarea.scrollLeft;

    const maxTop = this.textarea.clientHeight - 40;
    const maxLeft = this.textarea.clientWidth - 220;
    top = Math.max(10, Math.min(top, maxTop));
    left = Math.max(10, Math.min(left, maxLeft));

    this.acBox.style.top = `${top}px`;
    this.acBox.style.left = `${left}px`;
  }

  escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }
}