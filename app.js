let SQL = null;

// Registro multi-database: { "nome_db": istanza_SQL_Database }
const databases = {};
let activeDbName = "test_db";

// Registro variabili di sessione stile MySQL (@nome_variabile)
const sessionVars = {};
/* [PATCH: MYSQL_LAST_INSERT_ID_V1] */
const sessionLastInsertIds = {};
let triggerInsertDepth = 0;

function getLastInsertIdForDb(dbName = activeDbName) {
  return Object.prototype.hasOwnProperty.call(sessionLastInsertIds, dbName)
    ? sessionLastInsertIds[dbName]
    : 0;
}

function setLastInsertIdForDb(val, dbName = activeDbName) {
  const num = Number(val);
  sessionLastInsertIds[dbName] = Number.isFinite(num) ? Math.trunc(num) : 0;
  return sessionLastInsertIds[dbName];
}

function tableHasAutoIncrement(dbInstance, tableName) {
  if (!dbInstance || !tableName) return false;
  try {
    const cleanTbl = String(tableName).replace(/[`"']/g, '').split('.').pop();
    const res = dbInstance.exec(`SELECT sql FROM sqlite_master WHERE type = 'table' AND lower(name) = lower('${cleanTbl.replace(/'/g, "''")}');`);
    if (res.length && res[0].values.length > 0 && res[0].values[0][0]) {
      return /\bAUTOINCREMENT\b/i.test(String(res[0].values[0][0]));
    }
  } catch (_) {}
  return false;
}

function updateLastInsertIdAfterInsert(dbInstance, sqlText, insertedCount) {
  if (triggerInsertDepth > 0 || !insertedCount || insertedCount <= 0) return;
  const m = String(sqlText || '').trim().match(/^INSERT\s+(?:OR\s+IGNORE\s+|OR\s+REPLACE\s+|IGNORE\s+)?INTO\s+[`"']?([a-zA-Z0-9_.-]+)[`"']?/i);
  if (!m) return;
  const tblName = m[1];
  if (!tableHasAutoIncrement(dbInstance, tblName)) return;
  try {
    const res = dbInstance.exec("SELECT last_insert_rowid();");
    if (res.length && res[0].values.length > 0) {
      const lastRowId = Number(res[0].values[0][0]) || 0;
      if (lastRowId > 0) {
        // MySQL restituisce il primo ID generato nello statement INSERT (anche se multi-riga)
        setLastInsertIdForDb(Math.max(1, lastRowId - insertedCount + 1));
      }
    }
  } catch (_) {}
}

// Stato interattivo Schema Relazionale per ogni DB: { "nome_db": { positions: { tbl: {x,y} }, zoom: 1.0 } }
const schemaLayoutState = {};

// Motore procedurale (Procedure, UDF, Trigger, DELIMITER)
let routinesEngine = null;

// Istanza per Syntax Highlighting e IntelliSense
let editorEnhancer = null;

// Riferimenti DOM
const sqlInput = document.getElementById('sqlInput');
const resultsContainer = document.getElementById('resultsContainer');
const erDiagramWrapper = document.getElementById('erDiagramWrapper');
const erDiagramContainer = document.getElementById('erDiagramContainer');
const schemaTree = document.getElementById('schemaTree');
const varsList = document.getElementById('varsList');
const engineStatus = document.getElementById('engineStatus');
const dbSelect = document.getElementById('dbSelect');
const datasetSelect = document.getElementById('datasetSelect');
const execTime = document.getElementById('execTime');
const btnRun = document.getElementById('btnRun');

// Tracking rigoroso del focus per inserimento tramite doppio click dalla sidebar:
// vale SE E SOLO SE l'ultimo controllo che aveva focus prima della sidebar è #sqlInput
let editorHadLastFocus = false;
let lastEditorCursor = { start: 0, end: 0 };

function saveEditorCursorState() {
  lastEditorCursor = {
    start: sqlInput.selectionStart ?? sqlInput.value.length,
    end: sqlInput.selectionEnd ?? sqlInput.value.length
  };
}

sqlInput.addEventListener('focus', () => {
  editorHadLastFocus = true;
  saveEditorCursorState();
});

sqlInput.addEventListener('click', saveEditorCursorState);
sqlInput.addEventListener('keyup', saveEditorCursorState);
sqlInput.addEventListener('select', saveEditorCursorState);

document.addEventListener('focusin', (e) => {
  if (e.target === sqlInput) {
    editorHadLastFocus = true;
  } else if (!e.target.closest('aside')) {
    // Se il focus passa a un altro controllo fuori dalla sidebar (select, input, bottoni header), invalida
    editorHadLastFocus = false;
  }
});

function insertSidebarTokenAtEditorCursor(tokenText, cursorOffsetFromEnd = 0) {
  if (!editorHadLastFocus) return;

  const val = sqlInput.value;
  let start = Math.min(lastEditorCursor.start, val.length);
  let end = Math.min(lastEditorCursor.end, val.length);

  // Aggiunge automaticamente uno spazio separatore se prima del cursore c'è un carattere non separatore
  const prevChar = start > 0 ? val[start - 1] : '';
  const needsLeadingSpace = prevChar !== '' && !/[\s(,;+\-*/=<>]/.test(prevChar);
  const finalInsert = (needsLeadingSpace ? ' ' : '') + tokenText;

  sqlInput.value = val.slice(0, start) + finalInsert + val.slice(end);

  const newCaretPos = start + finalInsert.length + cursorOffsetFromEnd;
  sqlInput.focus();
  sqlInput.setSelectionRange(newCaretPos, newCaretPos);
  saveEditorCursorState();
  updateRunButtonLabel();
  if (editorEnhancer) editorEnhancer.updateHighlight();
}

function createConfiguredDatabase(binaryData = null) {
  const instance = binaryData ? new SQL.Database(binaryData) : new SQL.Database();
  instance.run("PRAGMA foreign_keys = ON;");
  instance.create_function('DATABASE', () => activeDbName || null);
  instance.create_function('SCHEMA', () => activeDbName || null);
  instance.create_function('VERSION', () => '8.0.36-MeSql-Lab-SQLiteWASM');
  /* [PATCH: MYSQL_VARIADIC_UDFS_V1] */
  /* [PATCH: MYSQL_FIX_LAST_INSERT_ID_0ARG_V1] */
  instance.create_function('LAST_INSERT_ID', () => getLastInsertIdForDb());
  instance.create_function('LPAD', (str, len, pad) => {
    if (str === null || str === undefined || len === null || pad === null || pad === undefined) return null;
    const s = String(str);
    const targetLen = Number(len);
    if (!Number.isFinite(targetLen) || targetLen < 0) return null;
    if (s.length >= targetLen) return s.slice(0, targetLen);
    const p = String(pad);
    if (p.length === 0) return '';
    return p.repeat(Math.ceil((targetLen - s.length) / p.length)).slice(0, targetLen - s.length) + s;
  });
  instance.create_function('RPAD', (str, len, pad) => {
    if (str === null || str === undefined || len === null || pad === null || pad === undefined) return null;
    const s = String(str);
    const targetLen = Number(len);
    if (!Number.isFinite(targetLen) || targetLen < 0) return null;
    if (s.length >= targetLen) return s.slice(0, targetLen);
    const p = String(pad);
    if (p.length === 0) return '';
    return s + p.repeat(Math.ceil((targetLen - s.length) / p.length)).slice(0, targetLen - s.length);
  });
  const evalLeast = (...args) => {
    if (args.some(a => a === null || a === undefined)) return null;
    return args.reduce((m, v) => (v < m ? v : m));
  };
  const evalGreatest = (...args) => {
    if (args.some(a => a === null || a === undefined)) return null;
    return args.reduce((m, v) => (v > m ? v : m));
  };
  instance.create_function('LEAST', (a, b) => evalLeast(a, b));
  instance.create_function('GREATEST', (a, b) => evalGreatest(a, b));
  return instance;
}

function getActiveDb() {
  return databases[activeDbName];
}

function getActiveDiagramState() {
  if (!schemaLayoutState[activeDbName]) {
    schemaLayoutState[activeDbName] = { positions: {}, zoom: 1.0 };
  }
  return schemaLayoutState[activeDbName];
}

// =========================================================================
// 1. INIZIALIZZAZIONE MOTORE WASM, ROUTINES ENGINE, DATASET & EDITOR
// =========================================================================
async function initDatabase() {
  try {
    SQL = await initSqlJs();
    databases[activeDbName] = createConfiguredDatabase();

    if (typeof MySqlRoutinesEngine === 'function') {
      routinesEngine = new MySqlRoutinesEngine({
        getActiveDb: () => getActiveDb(),
        getActiveDbName: () => activeDbName,
        setActiveDbName: (name) => { activeDbName = name; },
        sessionVars,
        normalizeSql: (s) => normalizeGeneralMySqlSyntax(s),
        splitTopLevelCommas: (s) => splitTopLevelCommas(s),
        toSqlLiteral: (v) => toSqlLiteral(v),
        renderStatusBadge: (msg, err, sqlSrc) => renderStatusBadge(msg, err, sqlSrc),
        renderResultTable: (cols, rows) => renderResultTable(cols, rows),
        executeDmlWithTriggers: (dbInst, sqlText, cmdKw, insideTx = false) =>
          executeDmlWithProceduralTriggers(dbInst, sqlText, cmdKw, 0, sqlText, { insideTransaction: insideTx, silent: true })
      });
    }

    engineStatus.classList.remove('loading', 'error');
    engineStatus.classList.add('ready');
    engineStatus.textContent = '?';
    engineStatus.title = 'Console Pronta — Clicca per guida e informazioni sull\'ambiente MeSql Lab';
    populateDatasetSelector();
    syncDbSelector();
    refreshSchemaSidebar();
    refreshVarsSidebar();
    renderSchemaDiagram();

    if (typeof SqlEditorEnhancer === 'function') {
      editorEnhancer = new SqlEditorEnhancer(
        sqlInput,
        document.getElementById('sqlHighlightCode'),
        document.getElementById('autocompleteBox'),
        () => {
          const dbInstance = getActiveDb();
          const tables = [];
          const columns = [];
          if (dbInstance) {
            const tRes = dbInstance.exec(
              "SELECT name FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%';"
            );
            if (tRes.length) {
              tRes[0].values.forEach(r => {
                const tName = r[0];
                tables.push(tName);
                const cRes = dbInstance.exec(`PRAGMA table_info("${tName}");`);
                if (cRes.length) {
                  cRes[0].values.forEach(c => columns.push(c[1]));
                }
              });
            }
          }
          return {
            tables,
            columns,
            vars: Object.keys(sessionVars)
          };
        }
      );
    }
  } catch (err) {
    engineStatus.classList.remove('loading', 'ready');
    engineStatus.classList.add('error');
    engineStatus.textContent = '!';
    engineStatus.title = `Errore Motore SQL: ${err.message} (clicca per dettagli)`;
    renderStatusBadge(`Impossibile inizializzare il motore SQL: ${err.message}`, true);
  }
}

function populateDatasetSelector() {
  if (typeof DIDACTIC_DATASETS === 'undefined' || !Array.isArray(DIDACTIC_DATASETS)) return;
  DIDACTIC_DATASETS.forEach(ds => {
    const opt = document.createElement('option');
    opt.value = ds.id;
    opt.textContent = ds.label;
    opt.title = ds.description || ds.label;
    datasetSelect.appendChild(opt);
  });
}

function loadDidacticDataset(datasetId) {
  if (!datasetId || typeof DIDACTIC_DATASETS === 'undefined') return;
  const ds = DIDACTIC_DATASETS.find(d => d.id === datasetId);
  if (!ds) return;

  if (databases[ds.id]) {
    const overwrite = confirm(`Il database "${ds.id}" è già aperto. Vuoi ricaricarlo allo stato iniziale?`);
    if (!overwrite) {
      datasetSelect.value = '';
      return;
    }
    databases[ds.id].close();
  }

  databases[ds.id] = createConfiguredDatabase();
  delete schemaLayoutState[ds.id];
  if (routinesEngine) routinesEngine.deleteDbStore(ds.id);
  activeDbName = ds.id;
  syncDbSelector();

  const setupStatements = splitSqlStatements(ds.setupSql);
  setupStatements.forEach(stmt => {
    const clean = stmt.replace(/^(\s*--[^\n]*\n)+/g, '').trim();
    if (!clean) return;
    if (/^CREATE\s+(?:TEMPORARY\s+)?TABLE\b/i.test(clean)) {
      transpileCreateTable(clean).forEach(s => databases[ds.id].run(s));
    } else {
      databases[ds.id].run(normalizeGeneralMySqlSyntax(clean));
    }
  });

  if (ds.starterQuery) {
    sqlInput.value = ds.starterQuery;
    updateRunButtonLabel();
    if (editorEnhancer) editorEnhancer.updateHighlight();
  }

  refreshSchemaSidebar();
  renderSchemaDiagram();
  switchResultsTab('output');
  resultsContainer.innerHTML = '';
  renderStatusBadge(`Dataset didattico "${ds.label}" caricato nel database '${ds.id}'. ${ds.description || ''}`, false);
  datasetSelect.value = '';
}

function syncDbSelector() {
  dbSelect.innerHTML = '';
  Object.keys(databases).forEach(dbName => {
    const opt = document.createElement('option');
    opt.value = dbName;
    opt.textContent = dbName;
    if (dbName === activeDbName) opt.selected = true;
    dbSelect.appendChild(opt);
  });
}

// =========================================================================
// 2. AGGIORNAMENTO SIDEBAR (SCHEMA DB + ROUTINE/TRIGGER + VARIABILI)
// =========================================================================
function refreshSchemaSidebar() {
  schemaTree.innerHTML = '';

  Object.keys(databases).forEach(dbName => {
    const dbInstance = databases[dbName];
    const isCurrent = (dbName === activeDbName);

    const dbNode = document.createElement('div');
    dbNode.className = `db-node ${isCurrent ? 'active-db' : ''}`;

    const dbHeader = document.createElement('div');
    dbHeader.className = 'db-node-header';
    dbHeader.title = `Clicca per attivare questo database (USE ${dbName})`;
    dbHeader.innerHTML = `
      <span>🗄️ ${escapeHtml(dbName)}</span>
      ${isCurrent ? '<span class="active-tag">ATTIVO</span>' : ''}
    `;

    dbHeader.addEventListener('click', () => {
      activeDbName = dbName;
      syncDbSelector();
      refreshSchemaSidebar();
      renderSchemaDiagram();
    });

    dbHeader.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      insertSidebarTokenAtEditorCursor(dbName);
    });

    dbNode.appendChild(dbHeader);

    const tablesRes = dbInstance.exec(`
      SELECT name, type FROM sqlite_master 
      WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%' 
      ORDER BY name;
    `);

    if (!tablesRes.length || tablesRes[0].values.length === 0) {
      const emptyMsg = document.createElement('div');
      emptyMsg.style.cssText = "color: var(--text-muted); font-size: 0.82rem; padding-left: 8px;";
      emptyMsg.textContent = "Nessuna tabella presente.";
      dbNode.appendChild(emptyMsg);
    } else {
      tablesRes[0].values.forEach(tRow => {
        const tableName = tRow[0];
        const tableType = tRow[1];
        const tableCard = buildTableStructureCard(dbInstance, dbName, tableName, tableType);
        dbNode.appendChild(tableCard);
      });
    }

    // Sezione Routine (Stored Procedure, UDF, Trigger) per questo DB
    const dbStore = routinesEngine ? routinesEngine.getDbStore(dbName) : { procedures: {}, functions: {}, triggers: {} };
    const procs = Object.values(dbStore.procedures || {});
    const funcs = Object.values(dbStore.functions || {});
    const procTrigs = Object.values(dbStore.triggers || {}).map(t => [t.name, t.tableName]);
    const trigRes = dbInstance.exec(`SELECT name, tbl_name FROM sqlite_master WHERE type = 'trigger' ORDER BY name;`);
    const nativeTrigs = trigRes.length ? trigRes[0].values : [];
    const trigs = [
      ...procTrigs,
      ...nativeTrigs.filter(nt => !dbStore.triggers || !dbStore.triggers[String(nt[0]).toLowerCase()])
    ];

    if (procs.length > 0 || funcs.length > 0 || trigs.length > 0) {
      const rGroup = document.createElement('div');
      rGroup.className = 'routines-group';
      rGroup.innerHTML = `<div class="routines-group-title">Routine &amp; Trigger</div>`;

      procs.forEach(p => {
        const item = document.createElement('div');
        item.className = 'routine-item';
        const procTip = `PROCEDURE: ${p.name}() — Doppio click per inserire CALL`;
        item.title = procTip;
        item.innerHTML = `
          <span class="routine-item-left" title="${escapeHtml(procTip)}">
            <span class="obj-left-icon" title="${escapeHtml(procTip)}">⚙️</span>
            <span class="obj-name-text" title="${escapeHtml(procTip)}">${escapeHtml(p.name)}()</span>
          </span>
          <div class="routine-item-actions">
            <span class="routine-badge">PROC</span>
            <button type="button" class="btn-show-ddl" title="Mostra SHOW CREATE PROCEDURE ${escapeHtml(p.name)}" aria-label="Mostra codice creazione procedura">📄</button>
          </div>
        `;
        item.querySelector('.btn-show-ddl').addEventListener('click', (e) => {
          e.stopPropagation();
          showObjectCreateSql(dbName, 'PROCEDURE', p.name);
        });
        item.addEventListener('dblclick', () => {
          insertSidebarTokenAtEditorCursor(`CALL ${p.name}()`, -1);
        });
        rGroup.appendChild(item);
      });

      funcs.forEach(f => {
        const item = document.createElement('div');
        item.className = 'routine-item';
        const funcTip = `FUNCTION: ${f.name}() — Doppio click per inserire`;
        item.title = funcTip;
        item.innerHTML = `
          <span class="routine-item-left" title="${escapeHtml(funcTip)}">
            <span class="obj-left-icon" title="${escapeHtml(funcTip)}">ƒ</span>
            <span class="obj-name-text" title="${escapeHtml(funcTip)}">${escapeHtml(f.name)}()</span>
          </span>
          <div class="routine-item-actions">
            <span class="routine-badge">FUNC</span>
            <button type="button" class="btn-show-ddl" title="Mostra SHOW CREATE FUNCTION ${escapeHtml(f.name)}" aria-label="Mostra codice creazione funzione">📄</button>
          </div>
        `;
        item.querySelector('.btn-show-ddl').addEventListener('click', (e) => {
          e.stopPropagation();
          showObjectCreateSql(dbName, 'FUNCTION', f.name);
        });
        item.addEventListener('dblclick', () => {
          insertSidebarTokenAtEditorCursor(`${f.name}()`, -1);
        });
        rGroup.appendChild(item);
      });

      trigs.forEach(([tName, tblName]) => {
        const item = document.createElement('div');
        item.className = 'routine-item';
        const trigTip = `TRIGGER: ${tName} (su tabella '${tblName}') — Doppio click per inserire`;
        item.title = trigTip;
        item.innerHTML = `
          <span class="routine-item-left" title="${escapeHtml(trigTip)}">
            <span class="obj-left-icon" title="${escapeHtml(trigTip)}">⚡</span>
            <span class="obj-name-text" title="${escapeHtml(trigTip)}">${escapeHtml(tName)}</span>
          </span>
          <div class="routine-item-actions">
            <span class="routine-badge">TRIG</span>
            <button type="button" class="btn-show-ddl" title="Mostra SHOW CREATE TRIGGER ${escapeHtml(tName)}" aria-label="Mostra codice creazione trigger">📄</button>
          </div>
        `;
        item.querySelector('.btn-show-ddl').addEventListener('click', (e) => {
          e.stopPropagation();
          showObjectCreateSql(dbName, 'TRIGGER', tName);
        });
        item.addEventListener('dblclick', () => {
          insertSidebarTokenAtEditorCursor(tName);
        });
        rGroup.appendChild(item);
      });

      dbNode.appendChild(rGroup);
    }

    schemaTree.appendChild(dbNode);
  });
}

function buildTableStructureCard(dbInstance, dbName, tableName, tableType) {
  const card = document.createElement('div');
  card.className = 'table-card';

  const colsRes = dbInstance.exec(`PRAGMA table_info("${tableName}");`);
  const fkMap = {};
  try {
    const fkRes = dbInstance.exec(`PRAGMA foreign_key_list("${tableName}");`);
    if (fkRes.length) {
      fkRes[0].values.forEach(fk => {
        fkMap[String(fk[3]).toLowerCase()] = `${fk[2]}(${fk[4] || 'id'})`;
      });
    }
  } catch (_) {}

  let rowCount = 0;
  try {
    const countRes = dbInstance.exec(`SELECT COUNT(*) FROM "${tableName}";`);
    rowCount = countRes.length ? countRes[0].values[0][0] : 0;
  } catch (e) {
    rowCount = '?';
  }

  const header = document.createElement('div');
  header.className = 'table-header';
  const objLabel = tableType === 'view' ? 'VIEW' : 'TABLE';
  const objIcon = tableType === 'view' ? '👁️' : '📋';
  const objTooltip = `${objLabel}: ${tableName} (${rowCount} rec) — DB: ${dbName}`;

  header.innerHTML = `
    <span class="table-title-span" title="${escapeHtml(objTooltip)}">
      <span class="obj-left-icon" title="${escapeHtml(objTooltip)}">${objIcon}</span>
      <span class="obj-name-text" title="${escapeHtml(objTooltip)}">${escapeHtml(tableName)}</span>
    </span>
    <div class="table-actions">
      <small title="${rowCount} record">${rowCount} rec</small>
      <button type="button" class="btn-show-ddl" title="Mostra SHOW CREATE ${objLabel} ${escapeHtml(tableName)}" aria-label="Mostra codice SQL di creazione">📄</button>
      <button type="button" class="btn-table-query" title="Accoda SELECT TOP(100) * FROM ${escapeHtml(tableName)}; se non presente">⚡ 100</button>
    </div>
  `;

  const btnShowDdl = header.querySelector('.btn-show-ddl');
  if (btnShowDdl) {
    btnShowDdl.addEventListener('click', (e) => {
      e.stopPropagation();
      showObjectCreateSql(dbName, tableType === 'view' ? 'VIEW' : 'TABLE', tableName);
    });
  }

  header.addEventListener('click', () => {
    activeDbName = dbName;
    syncDbSelector();
    refreshSchemaSidebar();
    renderSchemaDiagram();
  });

  const titleSpan = header.querySelector('.table-title-span');
  if (titleSpan) {
    titleSpan.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      insertSidebarTokenAtEditorCursor(tableName);
    });
  }

  const btnQuickSelect = header.querySelector('.btn-table-query');
  btnQuickSelect.addEventListener('click', (e) => {
    e.stopPropagation();
    activeDbName = dbName;
    syncDbSelector();
    refreshSchemaSidebar();
    renderSchemaDiagram();

    const targetCmd = `SELECT TOP(100) * FROM ${tableName};`;
    const currentScript = sqlInput.value;
    const escapedTable = tableName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const alreadyExistsRegex = new RegExp(`SELECT\\s+TOP\\s*\\(\\s*100\\s*\\)\\s*\\*\\s*FROM\\s+[\`"']?${escapedTable}[\`"']?\\s*;?`, 'i');

    if (!alreadyExistsRegex.test(currentScript)) {
      const separator = currentScript.trim().length > 0
        ? (currentScript.endsWith('\n') ? '\n' : '\n\n')
        : '';
      sqlInput.value = currentScript + separator + targetCmd;
      if (editorEnhancer) editorEnhancer.updateHighlight();
    }

    sqlInput.focus();
    sqlInput.selectionStart = sqlInput.selectionEnd = sqlInput.value.length;
    sqlInput.scrollTop = sqlInput.scrollHeight;
  });

  const ul = document.createElement('ul');
  ul.className = 'column-list';

  if (colsRes.length) {
    colsRes[0].values.forEach(col => {
      const colName = col[1];
      const colType = col[2] || 'ANY';
      const isNotNull = col[3] === 1;
      const isPk = col[5] > 0;
      const fkTarget = fkMap[String(colName).toLowerCase()] || null;

      const li = document.createElement('li');
      li.title = `Doppio click per inserire '${colName}' nell'editor${fkTarget ? ` | Foreign Key -> ${fkTarget}` : ''}`;
      li.innerHTML = `
        <span>
          ${isPk ? '<span class="col-pk" title="Primary Key">🔑</span>' : ''}${fkTarget ? `<span class="col-fk" title="Foreign Key -> ${escapeHtml(fkTarget)}">🔑</span>` : ''}${escapeHtml(colName)}
        </span>
        <span class="col-type">${escapeHtml(colType)}${isNotNull ? ' NN' : ''}</span>
      `;
      li.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        insertSidebarTokenAtEditorCursor(colName);
      });
      ul.appendChild(li);
    });
  }

  card.appendChild(header);
  card.appendChild(ul);
  return card;
}

function refreshVarsSidebar() {
  const keys = Object.keys(sessionVars);
  if (keys.length === 0) {
    varsList.innerHTML = '<div class="empty-hint">Nessuna variabile attiva.</div>';
    return;
  }

  varsList.innerHTML = '';
  keys.forEach(k => {
    const val = sessionVars[k];
    const displayVal = val === null ? 'NULL' : (typeof val === 'string' ? `'${val}'` : String(val));

    const item = document.createElement('div');
    item.className = 'var-item';
    item.title = `@${k} = ${displayVal} (doppio click per inserire @${k})`;
    item.innerHTML = `
      <span class="var-name">@${escapeHtml(k)}</span>
      <span class="var-value ${val === null ? 'null-val' : ''}">${escapeHtml(displayVal)}</span>
    `;
    item.addEventListener('dblclick', () => {
      insertSidebarTokenAtEditorCursor(`@${k}`);
    });
    varsList.appendChild(item);
  });
}

// =========================================================================
// 3. SCHEMA RELAZIONALE INTERATTIVO (DRAG & DROP, ZOOM, PAN X/Y, PNG/SVG)
// =========================================================================
const DIAGRAM_PALETTES = {
  classic: {
    bgCanvas: '#f4f6f9', gridDot: '#cbd5e1', cardBg: '#ffffff', cardBorder: '#94a3b8',
    headerBg: '#00618a', headerText: '#ffffff', rowAltBg: '#f8fafc', rowDivider: '#e2e8f0',
    colText: '#1e293b', typeText: '#64748b', pkColor: '#d97706', fkColor: '#0f766e', relLine: '#00618a'
  },
  blueprint: {
    bgCanvas: '#0b2545', gridDot: '#1d4e89', cardBg: '#13315c', cardBorder: '#5da9e9',
    headerBg: '#1d4ed8', headerText: '#ffffff', rowAltBg: '#0f294e', rowDivider: '#274c77',
    colText: '#e0f2fe', typeText: '#93c5fd', pkColor: '#fde047', fkColor: '#67e8f9', relLine: '#7dd3fc'
  },
  midnight: {
    bgCanvas: '#090d16', gridDot: '#1e293b', cardBg: '#111827', cardBorder: '#38bdf8',
    headerBg: '#0284c7', headerText: '#f8fafc', rowAltBg: '#0d1320', rowDivider: '#1f2937',
    colText: '#f1f5f9', typeText: '#94a3b8', pkColor: '#fbbf24', fkColor: '#2dd4bf', relLine: '#38bdf8'
  },
  forest: {
    bgCanvas: '#09130f', gridDot: '#1b332a', cardBg: '#13241e', cardBorder: '#2d5748',
    headerBg: '#059669', headerText: '#ecfdf5', rowAltBg: '#0f1d18', rowDivider: '#234237',
    colText: '#ecfdf5', typeText: '#86efac', pkColor: '#fbbf24', fkColor: '#5eead4', relLine: '#34d399'
  },
  dracula: {
    bgCanvas: '#1e1f29', gridDot: '#343746', cardBg: '#282a36', cardBorder: '#6272a4',
    headerBg: '#7c3aed', headerText: '#f8f8f2', rowAltBg: '#232530', rowDivider: '#44475a',
    colText: '#f8f8f2', typeText: '#bd93f9', pkColor: '#f1fa8c', fkColor: '#8be9fd', relLine: '#ff79c6'
  },
  nord: {
    bgCanvas: '#242933', gridDot: '#3b4252', cardBg: '#2e3440', cardBorder: '#4c566a',
    headerBg: '#5e81ac', headerText: '#eceff4', rowAltBg: '#292e39', rowDivider: '#3b4252',
    colText: '#eceff4', typeText: '#88c0d0', pkColor: '#ebcb8b', fkColor: '#a3be8c', relLine: '#81a1c1'
  },
  solarized: {
    bgCanvas: '#fdf6e3', gridDot: '#dfd6be', cardBg: '#fffdf7', cardBorder: '#b58900',
    headerBg: '#b58900', headerText: '#ffffff', rowAltBg: '#f5eedc', rowDivider: '#e6dec8',
    colText: '#073642', typeText: '#586e75', pkColor: '#cb4b16', fkColor: '#2aa198', relLine: '#268bd2'
  },
  sunset: {
    bgCanvas: '#1c1210', gridDot: '#3b231e', cardBg: '#291a17', cardBorder: '#7c3f32',
    headerBg: '#c2410c', headerText: '#fff7ed', rowAltBg: '#221512', rowDivider: '#4a2c25',
    colText: '#ffedd5', typeText: '#fdba74', pkColor: '#facc15', fkColor: '#fb7185', relLine: '#fb923c'
  },
  slate: {
    bgCanvas: '#e2e8f0', gridDot: '#cbd5e1', cardBg: '#f8fafc', cardBorder: '#64748b',
    headerBg: '#334155', headerText: '#f8fafc', rowAltBg: '#f1f5f9', rowDivider: '#cbd5e1',
    colText: '#0f172a', typeText: '#475569', pkColor: '#b45309', fkColor: '#0369a1', relLine: '#334155'
  },
  contrast: {
    bgCanvas: '#ffffff', gridDot: '#d4d4d4', cardBg: '#ffffff', cardBorder: '#111827',
    headerBg: '#111827', headerText: '#ffffff', rowAltBg: '#f3f4f6', rowDivider: '#9ca3af',
    colText: '#000000', typeText: '#374151', pkColor: '#b91c1c', fkColor: '#1d4ed8', relLine: '#111827'
  }
};

let currentDiagramPaletteKey = localStorage.getItem('mysql_lab_diagram_palette') || 'classic';

// Opzioni visive del diagramma ER (controllate dai 5 pulsanti nella diagram-toolbar)
const schemaDiagramOptions = {
  showUnique: true,
  showIndexes: true,
  showTypes: true,
  showNullable: true,
  gridStyle: 'dots' // 'dots' | 'lines' | 'none'
};

function getSchemaDiagramPalette() {
  return DIAGRAM_PALETTES[currentDiagramPaletteKey] || DIAGRAM_PALETTES.classic;
}

function buildRelationPathSvg(rel, positions, headerHeight, rowHeight, lineColor) {
  const src = positions[rel.fromTable];
  const dst = positions[rel.toTable];
  if (!src || !dst) return '';

  const srcColIdx = Math.max(0, src.cols.findIndex(c => c.name === rel.fromCol));
  const dstColIdx = Math.max(0, dst.cols.findIndex(c => c.name === rel.toCol));

  const y1 = src.y + headerHeight + srcColIdx * rowHeight + rowHeight / 2;
  const y2 = dst.y + headerHeight + dstColIdx * rowHeight + rowHeight / 2;

  let x1, x2, dir1, dir2, pathD;

  if (src.x + src.w + 24 <= dst.x) {
    x1 = src.x + src.w;
    x2 = dst.x;
    dir1 = 1;
    dir2 = -1;
    const midX = (x1 + x2) / 2;
    pathD = `M ${x1 + 12} ${y1} C ${midX} ${y1}, ${midX} ${y2}, ${x2 - 12} ${y2}`;
  } else if (dst.x + dst.w + 24 <= src.x) {
    x1 = src.x;
    x2 = dst.x + dst.w;
    dir1 = -1;
    dir2 = 1;
    const midX = (x1 + x2) / 2;
    pathD = `M ${x1 - 12} ${y1} C ${midX} ${y1}, ${midX} ${y2}, ${x2 + 12} ${y2}`;
  } else {
    x1 = src.x + src.w;
    x2 = dst.x + dst.w;
    dir1 = 1;
    dir2 = 1;
    const loopX = Math.max(x1, x2) + 46;
    pathD = `M ${x1 + 12} ${y1} C ${loopX} ${y1}, ${loopX} ${y2}, ${x2 + 12} ${y2}`;
  }

  let out = `<path d="${pathD}" fill="none" stroke="${lineColor}" stroke-width="1.8" />`;

  const crowTipX = x1;
  const crowBaseX = x1 + dir1 * 12;
  out += `<line x1="${crowBaseX}" y1="${y1}" x2="${crowTipX}" y2="${y1}" stroke="${lineColor}" stroke-width="1.8" />`;
  out += `<line x1="${crowBaseX}" y1="${y1}" x2="${crowTipX}" y2="${y1 - 6}" stroke="${lineColor}" stroke-width="1.8" />`;
  out += `<line x1="${crowBaseX}" y1="${y1}" x2="${crowTipX}" y2="${y1 + 6}" stroke="${lineColor}" stroke-width="1.8" />`;

  const oneTipX = x2;
  const oneBaseX = x2 + dir2 * 12;
  const tickX = x2 + dir2 * 6;
  out += `<line x1="${oneBaseX}" y1="${y2}" x2="${oneTipX}" y2="${y2}" stroke="${lineColor}" stroke-width="1.8" />`;
  out += `<line x1="${tickX}" y1="${y2 - 6}" x2="${tickX}" y2="${y2 + 6}" stroke="${lineColor}" stroke-width="1.8" />`;

  return out;
}

function renderSchemaDiagram() {
  if (!erDiagramContainer) return;
  const dbInstance = getActiveDb();
  if (!dbInstance) return;

  const pal = getSchemaDiagramPalette();
  const state = getActiveDiagramState();
  const zoomLabel = document.getElementById('diagramZoomLabel');
  if (zoomLabel) zoomLabel.textContent = `${Math.round(state.zoom * 100)}%`;

  const tablesRes = dbInstance.exec(`
    SELECT name, sql FROM sqlite_master 
    WHERE type = 'table' AND name NOT LIKE 'sqlite_%' 
    ORDER BY name;
  `);

  if (!tablesRes.length || tablesRes[0].values.length === 0) {
    erDiagramContainer.innerHTML = `<div class="empty-hint" style="padding: 15px;">Nessuna tabella presente in <strong>${escapeHtml(activeDbName)}</strong> per generare lo schema relazionale.</div>`;
    return;
  }

  const tables = [];
  const relations = [];

  tablesRes[0].values.forEach(([tName, ddlSql]) => {
    const colsRes = dbInstance.exec(`PRAGMA table_info("${tName}");`);
    const fkRes = dbInstance.exec(`PRAGMA foreign_key_list("${tName}");`);

    const fkCols = new Set();
    if (fkRes.length) {
      fkRes[0].values.forEach(fk => {
        fkCols.add(fk[3]);
        relations.push({
          fromTable: tName,
          fromCol: fk[3],
          toTable: fk[2],
          toCol: fk[4]
        });
      });
    }

    const uxCols = new Set();
    const ixCols = new Set();
    try {
      const idxListRes = dbInstance.exec(`PRAGMA index_list("${tName}");`);
      if (idxListRes.length) {
        idxListRes[0].values.forEach(ir => {
          const idxName = ir[1];
          const isUnique = ir[2] === 1;
          const origin = ir[3];
          if (!idxName) return;
          const escapedIdx = String(idxName).split('"').join('""');
          const idxInfoRes = dbInstance.exec(`PRAGMA index_info("${escapedIdx}");`);
          if (idxInfoRes.length) {
            idxInfoRes[0].values.forEach(ii => {
              const cName = String(ii[2] || '').toLowerCase();
              if (isUnique && origin !== 'pk') uxCols.add(cName);
              if (origin === 'c' || !isUnique) ixCols.add(cName);
            });
          }
        });
      }
    } catch (_) {}

    if (ddlSql) {
      const uqInlineRx = /[`"]?([a-zA-Z0-9_]+)[`"]?\s+[a-zA-Z0-9_(),\s]+?\bUNIQUE\b/gi;
      let m;
      while ((m = uqInlineRx.exec(String(ddlSql))) !== null) {
        uxCols.add(m[1].toLowerCase());
      }
    }

    const cols = colsRes.length
      ? colsRes[0].values.map(c => {
          const lowName = String(c[1]).toLowerCase();
          return {
            name: c[1],
            type: c[2] || 'ANY',
            notNull: c[3] === 1,
            isPk: c[5] > 0,
            isFk: fkCols.has(c[1]),
            isUx: c[5] === 0 && uxCols.has(lowName),
            isIx: ixCols.has(lowName)
          };
        })
      : [];

    tables.push({ name: tName, cols });
  });

  const boxWidth = (schemaDiagramOptions.showTypes || schemaDiagramOptions.showNullable) ? 275 : 215;
  const headerHeight = 32;
  const rowHeight = 25;
  const gapX = 110;
  const gapY = 55;
  const colsPerRow = Math.max(2, Math.min(4, Math.ceil(Math.sqrt(tables.length))));

  let defaultY = 35;
  for (let i = 0; i < tables.length; i += colsPerRow) {
    const rowSlice = tables.slice(i, i + colsPerRow);
    let maxRowH = 0;

    rowSlice.forEach((tbl, colIdx) => {
      const boxHeight = headerHeight + Math.max(1, tbl.cols.length) * rowHeight + 4;
      if (!state.positions[tbl.name]) {
        state.positions[tbl.name] = {
          x: 40 + colIdx * (boxWidth + gapX),
          y: defaultY
        };
      }
      maxRowH = Math.max(maxRowH, boxHeight);
    });
    defaultY += maxRowH + gapY;
  }

  const positions = {};
  let baseW = 1400;
  let baseH = 900;

  tables.forEach(tbl => {
    const boxHeight = headerHeight + Math.max(1, tbl.cols.length) * rowHeight + 4;
    const saved = state.positions[tbl.name];
    positions[tbl.name] = { x: saved.x, y: saved.y, w: boxWidth, h: boxHeight, cols: tbl.cols };
    baseW = Math.max(baseW, saved.x + boxWidth + 220);
    baseH = Math.max(baseH, saved.y + boxHeight + 220);
  });

  const scaledW = Math.round(baseW * state.zoom);
  const scaledH = Math.round(baseH * state.zoom);

  let gridDefs = '';
  let gridRect = '';
  if (schemaDiagramOptions.gridStyle === 'dots') {
    gridDefs = `
      <defs>
        <pattern id="schema-grid" width="20" height="20" patternUnits="userSpaceOnUse">
          <circle cx="2" cy="2" r="1.15" fill="${pal.gridDot}" />
        </pattern>
      </defs>`;
    gridRect = `<rect width="100%" height="100%" fill="url(#schema-grid)" />`;
  } else if (schemaDiagramOptions.gridStyle === 'lines') {
    gridDefs = `
      <defs>
        <pattern id="schema-grid" width="24" height="24" patternUnits="userSpaceOnUse">
          <path d="M 24 0 L 0 0 0 24" fill="none" stroke="${pal.gridDot}" stroke-width="0.9" />
        </pattern>
      </defs>`;
    gridRect = `<rect width="100%" height="100%" fill="url(#schema-grid)" />`;
  }

  let svg = `<svg id="activeSchemaSvg" width="${scaledW}" height="${scaledH}" viewBox="0 0 ${baseW} ${baseH}" xmlns="http://www.w3.org/2000/svg" style="display:block; background-color:${pal.bgCanvas}; font-family: 'Fira Code', 'Consolas', monospace;">`;
  svg += `${gridDefs}${gridRect}<g id="schemaRelationsLayer">`;

  relations.forEach(rel => {
    svg += buildRelationPathSvg(rel, positions, headerHeight, rowHeight, pal.relLine);
  });

  svg += `</g><g id="schemaTablesLayer">`;

  tables.forEach(tbl => {
    const pos = positions[tbl.name];
    svg += `<g class="schema-table-node" data-table="${escapeHtml(tbl.name)}" transform="translate(${pos.x}, ${pos.y})" style="cursor: move;">`;

    svg += `<rect x="2" y="3" width="${pos.w}" height="${pos.h}" rx="6" fill="rgba(0,0,0,0.12)" />`;
    svg += `<rect x="0" y="0" width="${pos.w}" height="${pos.h}" rx="6" fill="${pal.cardBg}" stroke="${pal.cardBorder}" stroke-width="1.5" />`;

    svg += `<path d="M 6 0 L ${pos.w - 6} 0 Q ${pos.w} 0 ${pos.w} 6 L ${pos.w} ${headerHeight} L 0 ${headerHeight} L 0 6 Q 0 0 6 0 Z" fill="${pal.headerBg}" />`;
    svg += `<g transform="translate(10, 10)" stroke="${pal.headerText}" fill="none" stroke-width="1.25">
      <rect x="0" y="0" width="12" height="12" rx="1.8" />
      <line x1="0" y1="4" x2="12" y2="4" />
      <line x1="4" y1="4" x2="4" y2="12" />
    </g>`;
    svg += `<text x="27" y="21" fill="${pal.headerText}" font-size="12.5" font-weight="700">${escapeHtml(tbl.name)}</text>`;

    tbl.cols.forEach((col, idx) => {
      const rowY = headerHeight + idx * rowHeight;
      const textY = rowY + 17;

      if (idx % 2 === 1) {
        svg += `<rect x="1" y="${rowY}" width="${pos.w - 2}" height="${rowHeight}" fill="${pal.rowAltBg}" />`;
      }
      if (idx > 0) {
        svg += `<line x1="1" y1="${rowY}" x2="${pos.w - 1}" y2="${rowY}" stroke="${pal.rowDivider}" stroke-width="1" />`;
      }

      let leftOffset = 10;
      if (col.isPk) {
        svg += `<text x="${leftOffset}" y="${textY}" fill="${pal.pkColor}" font-size="10" font-weight="700">PK</text>`;
        leftOffset += 19;
      } else if (col.isFk) {
        svg += `<text x="${leftOffset}" y="${textY}" fill="${pal.fkColor}" font-size="10" font-weight="700">FK</text>`;
        leftOffset += 19;
      }

      const nameWeight = (col.isPk || col.notNull) ? '700' : '400';
      const extraBadges = [];
      if (schemaDiagramOptions.showUnique && col.isUx) extraBadges.push('UX');
      if (schemaDiagramOptions.showIndexes && col.isIx) extraBadges.push('IX');
      const colDisplay = extraBadges.length ? `${col.name} [${extraBadges.join('/')}]` : col.name;

      svg += `<text x="${leftOffset}" y="${textY}" fill="${pal.colText}" font-size="11.5" font-weight="${nameWeight}">${escapeHtml(colDisplay)}</text>`;

      const rightParts = [];
      if (schemaDiagramOptions.showTypes) rightParts.push(col.type);
      if (schemaDiagramOptions.showNullable) rightParts.push(col.notNull ? 'NN' : 'NULL');
      if (rightParts.length > 0) {
        svg += `<text x="${pos.w - 10}" y="${textY}" text-anchor="end" fill="${pal.typeText}" font-size="10">${escapeHtml(rightParts.join(' '))}</text>`;
      }
    });

    svg += `</g>`;
  });

  svg += `</g></svg>`;
  erDiagramContainer.innerHTML = svg;

  attachSchemaDragHandlers(positions, relations, headerHeight, rowHeight, pal.relLine);
}

function attachSchemaDragHandlers(positions, relations, headerHeight, rowHeight, lineColor) {
  const svgEl = document.getElementById('activeSchemaSvg');
  const relationsLayer = document.getElementById('schemaRelationsLayer');
  if (!svgEl || !relationsLayer) return;

  const state = getActiveDiagramState();
  let draggedTable = null;
  let startMouseX = 0;
  let startMouseY = 0;
  let origX = 0;
  let origY = 0;

  svgEl.querySelectorAll('.schema-table-node').forEach(node => {
    node.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      draggedTable = node.getAttribute('data-table');
      startMouseX = e.clientX;
      startMouseY = e.clientY;
      origX = positions[draggedTable].x;
      origY = positions[draggedTable].y;
      node.parentElement.appendChild(node);
    });
  });

  const onMouseMove = (e) => {
    if (!draggedTable) return;
    const dx = (e.clientX - startMouseX) / state.zoom;
    const dy = (e.clientY - startMouseY) / state.zoom;

    const newX = Math.max(10, Math.round(origX + dx));
    const newY = Math.max(10, Math.round(origY + dy));

    positions[draggedTable].x = newX;
    positions[draggedTable].y = newY;
    state.positions[draggedTable] = { x: newX, y: newY };

    const targetNode = svgEl.querySelector(`.schema-table-node[data-table="${CSS.escape(draggedTable)}"]`);
    if (targetNode) {
      targetNode.setAttribute('transform', `translate(${newX}, ${newY})`);
    }

    let relHtml = '';
    relations.forEach(rel => {
      relHtml += buildRelationPathSvg(rel, positions, headerHeight, rowHeight, lineColor);
    });
    relationsLayer.innerHTML = relHtml;
  };

  const onMouseUp = () => {
    if (draggedTable) {
      draggedTable = null;
    }
  };

  window.addEventListener('mousemove', onMouseMove);
  window.addEventListener('mouseup', onMouseUp);
}

(function setupDiagramPanAndZoom() {
  let isPanning = false;
  let panStartX = 0;
  let panStartY = 0;
  let scrollStartLeft = 0;
  let scrollStartTop = 0;

  erDiagramContainer.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    isPanning = true;
    erDiagramContainer.classList.add('panning');
    panStartX = e.clientX;
    panStartY = e.clientY;
    scrollStartLeft = erDiagramContainer.scrollLeft;
    scrollStartTop = erDiagramContainer.scrollTop;
  });

  window.addEventListener('mousemove', (e) => {
    if (!isPanning) return;
    erDiagramContainer.scrollLeft = scrollStartLeft - (e.clientX - panStartX);
    erDiagramContainer.scrollTop = scrollStartTop - (e.clientY - panStartY);
  });

  window.addEventListener('mouseup', () => {
    if (isPanning) {
      isPanning = false;
      erDiagramContainer.classList.remove('panning');
    }
  });

  erDiagramContainer.addEventListener('wheel', (e) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    const state = getActiveDiagramState();
    const delta = e.deltaY < 0 ? 0.1 : -0.1;
    state.zoom = Math.min(2.0, Math.max(0.4, +(state.zoom + delta).toFixed(2)));
    renderSchemaDiagram();
  }, { passive: false });

  document.getElementById('btnZoomIn').addEventListener('click', () => {
    const state = getActiveDiagramState();
    state.zoom = Math.min(2.0, +(state.zoom + 0.15).toFixed(2));
    renderSchemaDiagram();
  });

  document.getElementById('btnZoomOut').addEventListener('click', () => {
    const state = getActiveDiagramState();
    state.zoom = Math.max(0.4, +(state.zoom - 0.15).toFixed(2));
    renderSchemaDiagram();
  });

  const btnAutoLayout = document.getElementById('btnAutoLayout');
  if (btnAutoLayout) {
    btnAutoLayout.addEventListener('click', () => {
      autoArrangeSchemaDiagram();
    });
  }

  document.getElementById('btnZoomReset').addEventListener('click', () => {
    schemaLayoutState[activeDbName] = { positions: {}, zoom: 1.0 };
    erDiagramContainer.scrollTo(0, 0);
    renderSchemaDiagram();
  });

  const bindBistableDiagramBtn = (btnId, optionKey) => {
    const btn = document.getElementById(btnId);
    if (!btn) return;
    btn.addEventListener('click', () => {
      schemaDiagramOptions[optionKey] = !schemaDiagramOptions[optionKey];
      btn.classList.toggle('is-pressed', schemaDiagramOptions[optionKey]);
      btn.setAttribute('aria-pressed', String(schemaDiagramOptions[optionKey]));
      renderSchemaDiagram();
    });
  };

  bindBistableDiagramBtn('btnErTogUx', 'showUnique');
  bindBistableDiagramBtn('btnErTogIx', 'showIndexes');
  bindBistableDiagramBtn('btnErTogType', 'showTypes');
  bindBistableDiagramBtn('btnErTogNull', 'showNullable');

  const btnGrid = document.getElementById('btnErTogGrid');
  if (btnGrid) {
    const gridStates = {
      dots: {
        title: 'Stile griglia: Punteggiata (clicca per Reticolo)',
        svg: '<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><circle cx="4" cy="4" r="1.15"/><circle cx="8" cy="4" r="1.15"/><circle cx="12" cy="4" r="1.15"/><circle cx="4" cy="8" r="1.15"/><circle cx="8" cy="8" r="1.15"/><circle cx="12" cy="8" r="1.15"/><circle cx="4" cy="12" r="1.15"/><circle cx="8" cy="12" r="1.15"/><circle cx="12" cy="12" r="1.15"/></svg>'
      },
      lines: {
        title: 'Stile griglia: Reticolo (clicca per Nessuna griglia)',
        svg: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true"><rect x="2" y="2" width="12" height="12" rx="1"/><path d="M6 2v12M10 2v12M2 6h12M2 10h12"/></svg>'
      },
      none: {
        title: 'Stile griglia: Nessuna (clicca per Punteggiata)',
        svg: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true"><rect x="2" y="2" width="12" height="12" rx="1"/><path d="M3 13L13 3" stroke-opacity="0.55"/></svg>'
      }
    };

    btnGrid.addEventListener('click', () => {
      const order = ['dots', 'lines', 'none'];
      schemaDiagramOptions.gridStyle = order[(order.indexOf(schemaDiagramOptions.gridStyle) + 1) % order.length];
      const info = gridStates[schemaDiagramOptions.gridStyle];
      btnGrid.innerHTML = info.svg;
      btnGrid.title = info.title;
      const isPressed = schemaDiagramOptions.gridStyle !== 'none';
      btnGrid.classList.toggle('is-pressed', isPressed);
      btnGrid.setAttribute('aria-pressed', String(isPressed));
      renderSchemaDiagram();
    });
  }

  document.getElementById('btnExportSvg').addEventListener('click', () => {
    const svgEl = document.getElementById('activeSchemaSvg');
    if (!svgEl) return;
    const serializer = new XMLSerializer();
    const svgStr = serializer.serializeToString(svgEl);
    const blob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' });
    triggerDownload(blob, `${activeDbName}_schema.svg`);
  });

  document.getElementById('btnExportPng').addEventListener('click', () => {
    const svgEl = document.getElementById('activeSchemaSvg');
    if (!svgEl) return;

    const tableNodes = svgEl.querySelectorAll('.schema-table-node');
    let maxX = 800;
    let maxY = 500;

    if (tableNodes.length > 0) {
      maxX = 0;
      maxY = 0;
      tableNodes.forEach(n => {
        const match = n.getAttribute('transform').match(/translate\(\s*([\d.]+)\s*,\s*([\d.]+)\s*\)/);
        const rect = n.querySelector('rect');
        if (match && rect) {
          const x = parseFloat(match[1]) + parseFloat(rect.getAttribute('width'));
          const y = parseFloat(match[2]) + parseFloat(rect.getAttribute('height'));
          maxX = Math.max(maxX, x + 60);
          maxY = Math.max(maxY, y + 60);
        }
      });
    }

    const clonedSvg = svgEl.cloneNode(true);
    clonedSvg.setAttribute('width', maxX);
    clonedSvg.setAttribute('height', maxY);
    clonedSvg.setAttribute('viewBox', `0 0 ${maxX} ${maxY}`);

    const serializer = new XMLSerializer();
    const svgStr = serializer.serializeToString(clonedSvg);
    const svgBlob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(svgBlob);

    const img = new Image();
    img.onload = () => {
      const scale = 2;
      const canvas = document.createElement('canvas');
      canvas.width = maxX * scale;
      canvas.height = maxY * scale;
      const ctx = canvas.getContext('2d');
      ctx.scale(scale, scale);
      ctx.drawImage(img, 0, 0);
      URL.revokeObjectURL(url);

      canvas.toBlob((pngBlob) => {
        if (pngBlob) triggerDownload(pngBlob, `${activeDbName}_schema.png`);
      }, 'image/png');
    };
    img.src = url;
  });
})();

function autoArrangeSchemaDiagram() {
  const dbInstance = getActiveDb();
  if (!dbInstance) return;

  const tablesRes = dbInstance.exec(`
    SELECT name FROM sqlite_master
    WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
    ORDER BY name;
  `);
  if (!tablesRes.length || tablesRes[0].values.length === 0) return;

  const tableNames = tablesRes[0].values.map(r => r[0]);
  const parentsMap = {};
  const childrenMap = {};
  const colCountMap = {};

  tableNames.forEach(t => {
    parentsMap[t] = new Set();
    childrenMap[t] = new Set();
    const cRes = dbInstance.exec(`PRAGMA table_info("${t}");`);
    colCountMap[t] = cRes.length ? cRes[0].values.length : 1;
  });

  tableNames.forEach(t => {
    const fkRes = dbInstance.exec(`PRAGMA foreign_key_list("${t}");`);
    if (fkRes.length) {
      fkRes[0].values.forEach(fk => {
        const refTable = fk[2];
        if (refTable && refTable !== t && parentsMap[t] && childrenMap[refTable]) {
          parentsMap[t].add(refTable);
          childrenMap[refTable].add(t);
        }
      });
    }
  });

  const levelMap = {};
  tableNames.forEach(t => { levelMap[t] = 0; });

  for (let pass = 0; pass < tableNames.length; pass++) {
    let changed = false;
    tableNames.forEach(t => {
      parentsMap[t].forEach(p => {
        if (levelMap[t] <= levelMap[p]) {
          levelMap[t] = levelMap[p] + 1;
          changed = true;
        }
      });
    });
    if (!changed) break;
  }

  const levels = {};
  tableNames.forEach(t => {
    const lvl = levelMap[t];
    if (!levels[lvl]) levels[lvl] = [];
    levels[lvl].push(t);
  });

  const sortedLevelKeys = Object.keys(levels).map(Number).sort((a, b) => a - b);
  const rankInLevel = {};

  sortedLevelKeys.forEach(lvl => {
    if (lvl === 0) {
      levels[lvl].sort((a, b) => childrenMap[b].size - childrenMap[a].size || a.localeCompare(b));
    } else {
      levels[lvl].sort((a, b) => {
        const avgA = [...parentsMap[a]].reduce((acc, p) => acc + (rankInLevel[p] ?? 0), 0) / Math.max(1, parentsMap[a].size);
        const avgB = [...parentsMap[b]].reduce((acc, p) => acc + (rankInLevel[p] ?? 0), 0) / Math.max(1, parentsMap[b].size);
        return avgA - avgB || a.localeCompare(b);
      });
    }
    levels[lvl].forEach((t, idx) => { rankInLevel[t] = idx; });
  });

  const boxWidth = (schemaDiagramOptions.showTypes || schemaDiagramOptions.showNullable) ? 275 : 215;
  const headerHeight = 32;
  const rowHeight = 25;
  const gapX = 145;
  const gapY = 48;

  const state = getActiveDiagramState();
  state.positions = {};

  sortedLevelKeys.forEach((lvl, colIdx) => {
    let curY = 40;
    const x = 45 + colIdx * (boxWidth + gapX);
    levels[lvl].forEach(t => {
      const boxH = headerHeight + Math.max(1, colCountMap[t]) * rowHeight + 4;
      state.positions[t] = { x, y: curY };
      curY += boxH + gapY;
    });
  });

  erDiagramContainer.scrollTo(0, 0);
  renderSchemaDiagram();
}

// =========================================================================
// 4. GESTIONE VARIABILI DI SESSIONE MYSQL (@var)
// =========================================================================
/* [PATCH: APP_FLOAT_AND_UPSERT_TRIGGERS_V1] */
function toSqlLiteral(val) {
  if (val === null || val === undefined) return 'NULL';
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return 'NULL';
    const cleanNum = Number.isInteger(val) ? val : Math.round(val * 1e10) / 1e10;
    return String(cleanNum);
  }
  if (typeof val === 'boolean') return val ? '1' : '0';
  return `'${String(val).replace(/'/g, "''")}'`;
}

function interpolateSessionVars(sql) {
  let result = '';
  let inSingle = false;
  let inDouble = false;
  let i = 0;

  while (i < sql.length) {
    const ch = sql[i];
    const prev = i > 0 ? sql[i - 1] : '';

    if (ch === "'" && !inDouble && prev !== '\\') inSingle = !inSingle;
    if (ch === '"' && !inSingle && prev !== '\\') inDouble = !inDouble;

    if (!inSingle && !inDouble && ch === '@' && sql[i + 1] !== '@') {
      const match = sql.slice(i).match(/^@([a-zA-Z0-9_.$]+)/);
      if (match) {
        const varName = match[1].toLowerCase();
        const val = Object.prototype.hasOwnProperty.call(sessionVars, varName)
          ? sessionVars[varName]
          : null;
        result += toSqlLiteral(val);
        i += match[0].length;
        continue;
      }
    }

    result += ch;
    i++;
  }
  return result;
}

/* [PATCH: TOP_LEVEL_SELECT_INTO_V3] */
function extractTopLevelSelectInto(sql) {
  let mainSelectStart = 0;

  // Supporta anche query che iniziano con WITH [RECURSIVE] cte AS (...) SELECT ... INTO @var
  if (/^WITH\b/i.test(sql)) {
    let i = 4;
    let depth = 0;
    let inSingle = false;
    let inDouble = false;
    let inBacktick = false;
    let seenCteBody = false;
    let foundMainSelect = -1;

    while (i < sql.length) {
      const ch = sql[i];
      const prev = i > 0 ? sql[i - 1] : '';

      if (ch === "'" && !inDouble && !inBacktick && prev !== '\\') inSingle = !inSingle;
      else if (ch === '"' && !inSingle && !inBacktick && prev !== '\\') inDouble = !inDouble;
      else if (ch === '`' && !inSingle && !inDouble) inBacktick = !inBacktick;

      if (!inSingle && !inDouble && !inBacktick) {
        if (ch === '(') {
          depth++;
          if (depth === 1) seenCteBody = true;
        } else if (ch === ')') {
          depth = Math.max(0, depth - 1);
        } else if (depth === 0 && seenCteBody && (i === 0 || /\W/.test(prev))) {
          if (/^SELECT\b/i.test(sql.slice(i))) {
            foundMainSelect = i;
            break;
          }
        }
      }
      i++;
    }

    if (foundMainSelect === -1) return null;
    mainSelectStart = foundMainSelect;
  } else if (!/^SELECT\b/i.test(sql)) {
    return null;
  }

  const withPrefix = mainSelectStart > 0 ? sql.slice(0, mainSelectStart).trim() : '';
  const selectPart = sql.slice(mainSelectStart);

  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let inBacktick = false;
  let intoStart = -1;
  let fromStart = -1;

  for (let i = 0; i < selectPart.length; i++) {
    const ch = selectPart[i];
    const prev = i > 0 ? selectPart[i - 1] : '';

    if (ch === "'" && !inDouble && !inBacktick && prev !== '\\') inSingle = !inSingle;
    else if (ch === '"' && !inSingle && !inBacktick && prev !== '\\') inDouble = !inDouble;
    else if (ch === '`' && !inSingle && !inDouble) inBacktick = !inBacktick;

    if (inSingle || inDouble || inBacktick) continue;

    if (ch === '(') { depth++; continue; }
    if (ch === ')') { depth = Math.max(0, depth - 1); continue; }
    if (depth !== 0) continue;

    if (i === 0 || /\W/.test(prev)) {
      const slice = selectPart.slice(i);
      if (intoStart === -1 && /^INTO\b/i.test(slice)) {
        // Esclude INTO OUTFILE / INTO DUMPFILE
        if (!/^INTO\s+(?:OUTFILE|DUMPFILE)\b/i.test(slice)) {
          intoStart = i;
        }
      } else if (intoStart !== -1 && fromStart === -1 && /^(?:FROM|WHERE|GROUP\s+BY|HAVING|ORDER\s+BY|LIMIT)\b/i.test(slice)) {
        fromStart = i;
        break;
      }
    }
  }

  if (intoStart === -1) return null;

  const beforeInto = selectPart.slice(0, intoStart).trim();
  const varsRaw = (fromStart !== -1 ? selectPart.slice(intoStart + 4, fromStart) : selectPart.slice(intoStart + 4)).trim();
  const afterVars = fromStart !== -1 ? selectPart.slice(fromStart).trim() : '';

  if (!varsRaw) return null;
  const varTokens = splitTopLevelCommas(varsRaw);
  if (!varTokens.length || !varTokens.every(v => /^@[a-zA-Z0-9_.$]+$/.test(v))) {
    return null;
  }

  const varNames = varTokens.map(v => v.slice(1).toLowerCase());
  const rebuiltSelect = afterVars ? `${beforeInto} ${afterVars}` : beforeInto;
  const cleanSelectSql = withPrefix ? `${withPrefix} ${rebuiltSelect}` : rebuiltSelect;
  return { varNames, cleanSelectSql };
}

function handleVariableStatements(cleanStmt, executedCount) {
  const dbInstance = getActiveDb();

  if (/^SET\s+@/i.test(cleanStmt)) {
    const assignmentsPart = cleanStmt.replace(/^SET\s+/i, '');
    const assignments = splitTopLevelCommas(assignmentsPart);

    assignments.forEach(assign => {
      const m = assign.match(/^@([a-zA-Z0-9_.$]+)\s*:?=\s*([\s\S]+)$/i);
      if (!m) throw new Error(`Sintassi SET non valida: ${assign}`);

      const varName = m[1].toLowerCase();
      const exprSql = normalizeGeneralMySqlSyntax(interpolateSessionVars(m[2].trim()));
      const evalRes = dbInstance.exec(`SELECT (${exprSql});`);
      sessionVars[varName] = evalRes.length ? evalRes[0].values[0][0] : null;
    });

    renderStatusBadge(`Query #${executedCount} (SET): Variabili di sessione aggiornate.`, false, cleanStmt);
    return true;
  }

  const inlineAssignMatch = cleanStmt.match(/^SELECT\s+@([a-zA-Z0-9_.$]+)\s*:=\s*([\s\S]+)$/i);
  if (inlineAssignMatch) {
    const varName = inlineAssignMatch[1].toLowerCase();
    const restOfSelect = normalizeGeneralMySqlSyntax(interpolateSessionVars(inlineAssignMatch[2].trim()));
    const evalRes = dbInstance.exec(`SELECT ${restOfSelect}`);

    if (evalRes.length && evalRes[0].values.length > 0) {
      const lastRow = evalRes[0].values[evalRes[0].values.length - 1];
      sessionVars[varName] = lastRow[0];
      renderStatusBadge(`Query #${executedCount} (SELECT @${varName}): valore salvato (${lastRow[0]}).`, false, cleanStmt);
      renderResultTable([`@${inlineAssignMatch[1]}`], evalRes[0].values);
    } else {
      sessionVars[varName] = null;
      renderStatusBadge(`Query #${executedCount} (SELECT @${varName}): nessun record, impostata a NULL.`, false, cleanStmt);
    }
    return true;
  }

  const selectIntoParsed = extractTopLevelSelectInto(cleanStmt);
  if (selectIntoParsed) {
    const { varNames, cleanSelectSql } = selectIntoParsed;
    const translatedSelect = normalizeGeneralMySqlSyntax(interpolateSessionVars(cleanSelectSql));
    const evalRes = dbInstance.exec(translatedSelect);

    if (!evalRes.length || evalRes[0].values.length === 0) {
      renderStatusBadge(`Query #${executedCount} (SELECT ... INTO): 0 righe restituite (variabili invariate).`, false, cleanStmt);
      return true;
    }

    const rows = evalRes[0].values;
    if (rows.length > 1) {
      throw new Error(`Result consisted of more than one row (${rows.length} rows returned for SELECT ... INTO)`);
    }

    const row = rows[0];
    if (row.length !== varNames.length) {
      throw new Error(`The used SELECT statements have a different number of columns (expected ${varNames.length}, got ${row.length})`);
    }

    const summaryPairs = [];
    varNames.forEach((vName, idx) => {
      sessionVars[vName] = row[idx];
      const disp = row[idx] === null ? 'NULL' : String(row[idx]);
      summaryPairs.push(`@${vName}=${disp}`);
    });

    renderStatusBadge(
      `Query #${executedCount} (SELECT ... INTO): 1 riga salvata (${summaryPairs.join(', ')}).`,
      false,
      cleanStmt
    );
    return true;
  }

  return false;
}

// =========================================================================
// 5. PRE-PROCESSORE SINTATTICO MYSQL -> SQLITE
// =========================================================================
function splitTopLevelCommas(body) {
  const parts = [];
  let current = '';
  let depth = 0;
  let inSingle = false;
  let inDouble = false;

  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    if (ch === '"' && !inSingle) inDouble = !inDouble;
    if (!inSingle && !inDouble) {
      if (ch === '(') depth++;
      else if (ch === ')') depth--;
    }
    if (ch === ',' && depth === 0 && !inSingle && !inDouble) {
      parts.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

function replaceSqlFunctionCalls(sql, funcName, transformerFn) {
  const regex = new RegExp(`\\b${funcName}\\s*\\(`, 'gi');
  let result = '';
  let lastIdx = 0;
  let match;

  while ((match = regex.exec(sql)) !== null) {
    const openParenIdx = match.index + match[0].length - 1;
    let depth = 1;
    let inSingle = false;
    let inDouble = false;
    let i = openParenIdx + 1;

    while (i < sql.length && depth > 0) {
      const ch = sql[i];
      if (ch === "'" && !inDouble) inSingle = !inSingle;
      if (ch === '"' && !inSingle) inDouble = !inDouble;
      if (!inSingle && !inDouble) {
        if (ch === '(') depth++;
        else if (ch === ')') depth--;
      }
      i++;
    }

    if (depth === 0) {
      const innerArgsStr = sql.slice(openParenIdx + 1, i - 1);
      const args = splitTopLevelCommas(innerArgsStr);
      result += sql.slice(lastIdx, match.index) + transformerFn(args);
      lastIdx = i;
      regex.lastIndex = i;
    }
  }

  result += sql.slice(lastIdx);
  return result;
}

function cleanSingleColumnDefinition(rawItem) {
  let colDef = rawItem;
  const colNameMatch = colDef.match(/^[`"']?([a-zA-Z0-9_]+)[`"']?/);
  const colName = colNameMatch ? colNameMatch[1] : '';

  colDef = colDef.replace(/\bCOMMENT\s+'(?:[^'\\]|\\.)*'/gi, '');
  colDef = colDef.replace(/\bCOMMENT\s+"(?:[^"\\]|\\.)*"/gi, '');
  colDef = colDef.replace(/\b(?:UNSIGNED|ZEROFILL)\b/gi, '');
  colDef = colDef.replace(/\bCHARACTER\s+SET\s+[a-zA-Z0-9_]+\b/gi, '');
  colDef = colDef.replace(/\bCOLLATE\s+[a-zA-Z0-9_]+\b/gi, '');
  colDef = colDef.replace(/\bON\s+UPDATE\s+CURRENT_TIMESTAMP(?:\(\d*\))?\b/gi, '');

  colDef = colDef.replace(/\bENUM\s*\(([^)]+)\)/gi, (m, enumVals) => {
    return `TEXT CHECK("${colName}" IN (${enumVals}))`;
  });

  colDef = colDef.replace(/\bDEFAULT\s+NOW\(\s*\)/gi, 'DEFAULT CURRENT_TIMESTAMP');

  if (/\bAUTO_INCREMENT\b/i.test(colDef)) {
    const isNotNull = /\bNOT\s+NULL\b/i.test(colDef) ? ' NOT NULL' : '';
    colDef = `"${colName}" INTEGER PRIMARY KEY AUTOINCREMENT${isNotNull}`;
  }

  return colDef.replace(/\s+/g, ' ').trim();
}

function transpileCreateTable(stmt) {
  const headerMatch = stmt.match(/^(CREATE\s+(?:TEMPORARY\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?[`"']?([a-zA-Z0-9_.-]+)[`"']?\s*)\(([\s\S]*)\)([\s\S]*)$/i);
  if (!headerMatch) return [stmt];

  const prefix = headerMatch[1];
  const tableName = headerMatch[2];
  const innerBody = headerMatch[3];

  const items = splitTopLevelCommas(innerBody);
  const translatedItems = [];
  const extraIndexStatements = [];
  let autoIncColName = null;

  items.forEach(item => {
    if (/AUTO_INCREMENT/i.test(item)) {
      const colMatch = item.match(/^[`"']?([a-zA-Z0-9_]+)[`"']?/);
      if (colMatch) autoIncColName = colMatch[1];
    }
  });

  items.forEach(item => {
    const idxMatch = item.match(/^(?:(UNIQUE)\s+)?(?:INDEX|KEY)\s+[`"']?([a-zA-Z0-9_]+)[`"']?\s*\(([^)]+)\)/i);
    if (idxMatch) {
      const isUnique = idxMatch[1] ? 'UNIQUE ' : '';
      const idxName = idxMatch[2];
      const idxCols = idxMatch[3];
      extraIndexStatements.push(`CREATE ${isUnique}INDEX IF NOT EXISTS "${idxName}" ON "${tableName}" (${idxCols});`);
      return;
    }

    const pkTableMatch = item.match(/^(?:CONSTRAINT\s+[`"']?[a-zA-Z0-9_]+[`"']?\s+)?PRIMARY\s+KEY\s*\(\s*[`"']?([a-zA-Z0-9_]+)[`"']?\s*\)/i);
    if (pkTableMatch && autoIncColName && pkTableMatch[1].toLowerCase() === autoIncColName.toLowerCase()) {
      return;
    }

    if (/^(CONSTRAINT|PRIMARY\s+KEY|FOREIGN\s+KEY|UNIQUE|CHECK)\b/i.test(item)) {
      translatedItems.push(item.trim());
      return;
    }

    translatedItems.push(cleanSingleColumnDefinition(item));
  });

  const rebuiltCreate = `${prefix}(\n  ${translatedItems.join(',\n  ')}\n);`;
  return [rebuiltCreate, ...extraIndexStatements];
}

/* [PATCH: MYSQL_RENAME_TABLE_V1] */
function transpileRenameTable(stmt) {
  const m = stmt.match(/^RENAME\s+TABLE\s+([\s\S]+)$/i);
  if (!m) return null;

  const pairsRaw = splitTopLevelCommas(m[1].trim());
  if (!pairsRaw.length) {
    throw new Error(`Sintassi RENAME TABLE non valida: ${stmt}`);
  }

  const pairs = pairsRaw.map(pair => {
    const pm = pair.match(/^[`"']?([a-zA-Z0-9_.-]+)[`"']?\s+TO\s+[`"']?([a-zA-Z0-9_.-]+)[`"']?$/i);
    if (!pm) {
      throw new Error(`Clausola RENAME TABLE non valida: ${pair}`);
    }
    return {
      from: pm[1].split('.').pop(),
      to: pm[2].split('.').pop()
    };
  });

  if (pairs.length === 1) {
    return [`ALTER TABLE "${pairs[0].from}" RENAME TO "${pairs[0].to}";`];
  }

  // Gestisce anche catene/swap (es. RENAME TABLE a TO tmp, b TO a, tmp TO b)
  const steps = ['BEGIN TRANSACTION;'];
  pairs.forEach(p => {
    steps.push(`ALTER TABLE "${p.from}" RENAME TO "${p.to}";`);
  });
  steps.push('COMMIT;');
  return steps;
}

function transpileAlterTable(stmt) {
  const renameMatch = stmt.match(/^ALTER\s+TABLE\s+[`"']?([a-zA-Z0-9_.-]+)[`"']?\s+RENAME\s+(?:TO|AS)\s+[`"']?([a-zA-Z0-9_.-]+)[`"']?$/i);
  if (renameMatch) {
    const oldTbl = renameMatch[1].split('.').pop();
    const newTbl = renameMatch[2].split('.').pop();
    return [`ALTER TABLE "${oldTbl}" RENAME TO "${newTbl}";`];
  }

  const modifyMatch = stmt.match(/^ALTER\s+TABLE\s+[`"']?([a-zA-Z0-9_.-]+)[`"']?\s+(MODIFY|CHANGE)(?:\s+COLUMN)?\s+([\s\S]+)$/i);
  if (!modifyMatch) return null;

  const tableName = modifyMatch[1];
  const mode = modifyMatch[2].toUpperCase();
  const rest = modifyMatch[3].trim();

  let oldColName, newColName, newDefRaw;
  if (mode === 'CHANGE') {
    const parts = rest.match(/^[`"']?([a-zA-Z0-9_]+)[`"']?\s+[`"']?([a-zA-Z0-9_]+)[`"']?\s+([\s\S]+)$/);
    if (!parts) throw new Error(`Sintassi ALTER TABLE CHANGE non valida: ${stmt}`);
    oldColName = parts[1];
    newColName = parts[2];
    newDefRaw = `${newColName} ${parts[3]}`;
  } else {
    const parts = rest.match(/^[`"']?([a-zA-Z0-9_]+)[`"']?\s+([\s\S]+)$/);
    if (!parts) throw new Error(`Sintassi ALTER TABLE MODIFY non valida: ${stmt}`);
    oldColName = parts[1];
    newColName = parts[1];
    newDefRaw = `${newColName} ${parts[2]}`;
  }

  const dbInstance = getActiveDb();
  const masterRes = dbInstance.exec(`SELECT sql FROM sqlite_master WHERE type='table' AND name='${tableName}';`);
  if (!masterRes.length || masterRes[0].values.length === 0) {
    throw new Error(`Table '${activeDbName}.${tableName}' doesn't exist`);
  }

  const origCreateSql = masterRes[0].values[0][0];
  const bodyMatch = origCreateSql.match(/\(([\s\S]*)\)/);
  if (!bodyMatch) throw new Error(`Impossibile analizzare lo schema di '${tableName}'.`);

  const items = splitTopLevelCommas(bodyMatch[1]);
  const oldColsList = [];
  const newColsList = [];
  let foundCol = false;

  const updatedItems = items.map(item => {
    if (/^(CONSTRAINT|PRIMARY\s+KEY|FOREIGN\s+KEY|UNIQUE|CHECK)\b/i.test(item)) {
      return item;
    }
    const cMatch = item.match(/^[`"']?([a-zA-Z0-9_]+)[`"']?/);
    const cName = cMatch ? cMatch[1] : '';
    if (cName.toLowerCase() === oldColName.toLowerCase()) {
      foundCol = true;
      oldColsList.push(`"${cName}"`);
      newColsList.push(`"${newColName}"`);
      return cleanSingleColumnDefinition(newDefRaw);
    } else {
      oldColsList.push(`"${cName}"`);
      newColsList.push(`"${cName}"`);
      return item;
    }
  });

  if (!foundCol) {
    throw new Error(`Unknown column '${oldColName}' in '${tableName}'`);
  }

  const tempTable = `__tmp_alter_${tableName}_${Date.now()}`;
  return [
    'PRAGMA foreign_keys = OFF;',
    'BEGIN TRANSACTION;',
    `CREATE TABLE "${tempTable}" (\n  ${updatedItems.join(',\n  ')}\n);`,
    `INSERT INTO "${tempTable}" (${newColsList.join(', ')}) SELECT ${oldColsList.join(', ')} FROM "${tableName}";`,
    `DROP TABLE "${tableName}";`,
    `ALTER TABLE "${tempTable}" RENAME TO "${tableName}";`,
    'COMMIT;',
    'PRAGMA foreign_keys = ON;'
  ];
}

/* [PATCH: MYSQL_ON_DUPLICATE_KEY_V2] */
function getConflictTargetColumns(dbInstance, tableName) {
  if (!dbInstance || !tableName) return [];
  const cleanTbl = String(tableName).replace(/[`"']/g, '').split('.').pop();
  const escapedTbl = cleanTbl.replace(/"/g, '""');

  try {
    const infoRes = dbInstance.exec(`PRAGMA table_info("${escapedTbl}");`);
    if (infoRes.length && infoRes[0].values.length) {
      const pkCols = infoRes[0].values
        .filter(r => Number(r[5]) > 0)
        .sort((a, b) => Number(a[5]) - Number(b[5]))
        .map(r => `"${String(r[1]).replace(/"/g, '""')}"`);
      if (pkCols.length > 0) return pkCols;
    }

    const idxListRes = dbInstance.exec(`PRAGMA index_list("${escapedTbl}");`);
    if (idxListRes.length && idxListRes[0].values.length) {
      const uniqueIdx = idxListRes[0].values.find(r => Number(r[2]) === 1);
      if (uniqueIdx) {
        const idxName = String(uniqueIdx[1]).replace(/"/g, '""');
        const idxInfoRes = dbInstance.exec(`PRAGMA index_info("${idxName}");`);
        if (idxInfoRes.length && idxInfoRes[0].values.length) {
          return idxInfoRes[0].values
            .sort((a, b) => Number(a[0]) - Number(b[0]))
            .map(r => `"${String(r[2]).replace(/"/g, '""')}"`);
        }
      }
    }
  } catch (_) {}
  return [];
}

function transpileInsertOnDuplicateKeyUpdate(stmt, dbInstance = getActiveDb()) {
  let inS = false;
  let inD = false;
  let inB = false;
  let odkuIndex = -1;
  let matchLen = 0;

  for (let i = 0; i < stmt.length; i++) {
    const ch = stmt[i];
    const prev = i > 0 ? stmt[i - 1] : '';
    if (ch === "'" && !inD && !inB && prev !== '\\') inS = !inS;
    else if (ch === '"' && !inS && !inB && prev !== '\\') inD = !inD;
    else if (ch === '`' && !inS && !inD) inB = !inB;
    if (inS || inD || inB) continue;

    if (i === 0 || !/[a-zA-Z0-9_]/.test(prev)) {
      const m = stmt.slice(i).match(/^ON\s+DUPLICATE\s+KEY\s+UPDATE\b/i);
      if (m) {
        odkuIndex = i;
        matchLen = m[0].length;
        break;
      }
    }
  }

  if (odkuIndex === -1) return null;

  let insertPart = stmt.slice(0, odkuIndex).trim();
  const updatePart = stmt.slice(odkuIndex + matchLen).trim();

  const tblMatch = insertPart.match(/^INSERT\s+(?:OR\s+IGNORE\s+|IGNORE\s+)?INTO\s+[`"']?([a-zA-Z0-9_.-]+)[`"']?/i);
  const tableName = tblMatch ? tblMatch[1] : null;

  // Eventuale alias MySQL 8 (`VALUES (...) AS new_alias`)
  let rowAlias = null;
  const aliasMatch = insertPart.match(/\)\s+AS\s+[`"']?([a-zA-Z0-9_]+)[`"']?\s*$/i);
  if (aliasMatch) {
    rowAlias = aliasMatch[1];
    insertPart = insertPart.slice(0, aliasMatch.index + 1).trim();
  }

  // Sostituisce `VALUES(col)` e `rowAlias.col` con `excluded."col"` fuori dalle stringhe
  let rewrittenUpdate = '';
  let uInS = false;
  let uInD = false;
  let i = 0;
  while (i < updatePart.length) {
    const ch = updatePart[i];
    const prev = i > 0 ? updatePart[i - 1] : '';
    if (ch === "'" && !uInD && prev !== '\\') {
      uInS = !uInS;
      rewrittenUpdate += ch;
      i++;
      continue;
    }
    if (ch === '"' && !uInS && prev !== '\\') {
      uInD = !uInD;
      rewrittenUpdate += ch;
      i++;
      continue;
    }
    if (uInS || uInD) {
      rewrittenUpdate += ch;
      i++;
      continue;
    }

    if (i === 0 || !/[a-zA-Z0-9_.]/.test(prev)) {
      const valFnMatch = updatePart.slice(i).match(/^VALUES\s*\(\s*[`"']?([a-zA-Z0-9_]+)[`"']?\s*\)/i);
      if (valFnMatch) {
        rewrittenUpdate += `excluded."${valFnMatch[1]}"`;
        i += valFnMatch[0].length;
        continue;
      }
      if (rowAlias) {
        const aliasRefRe = new RegExp(`^${rowAlias}\\.[\`\"']?([a-zA-Z0-9_]+)[\`\"']?`, 'i');
        const aliasRefMatch = updatePart.slice(i).match(aliasRefRe);
        if (aliasRefMatch) {
          rewrittenUpdate += `excluded."${aliasRefMatch[1]}"`;
          i += aliasRefMatch[0].length;
          continue;
        }
      }
    }

    rewrittenUpdate += ch;
    i++;
  }

  const conflictCols = getConflictTargetColumns(dbInstance, tableName);
  const conflictClause = conflictCols.length > 0 ? `ON CONFLICT (${conflictCols.join(', ')})` : 'ON CONFLICT';

  return `${insertPart} ${conflictClause} DO UPDATE SET ${rewrittenUpdate}`;
}

/* [PATCH: MYSQL_UPDATE_JOIN_V1] */
function findTopLevelKeywordOffset(sql, keywordRegex, startIdx = 0) {
  let depth = 0;
  let inS = false;
  let inD = false;
  let inB = false;

  for (let i = startIdx; i < sql.length; i++) {
    const ch = sql[i];
    const prev = i > 0 ? sql[i - 1] : '';
    if (ch === "'" && !inD && !inB && prev !== '\\') inS = !inS;
    else if (ch === '"' && !inS && !inB && prev !== '\\') inD = !inD;
    else if (ch === '`' && !inS && !inD) inB = !inB;
    if (inS || inD || inB) continue;

    if (ch === '(') depth++;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    else if (depth === 0 && (i === 0 || !/[a-zA-Z0-9_]/.test(prev))) {
      const m = sql.slice(i).match(keywordRegex);
      if (m) return { index: i, match: m };
    }
  }
  return null;
}

function stripLhsQualifierInSetAssignments(setClause, targetTable, targetAlias) {
  const assignments = splitTopLevelCommas(setClause);
  const allowedPrefixes = [targetTable, targetAlias]
    .filter(Boolean)
    .map(p => String(p).replace(/[`"']/g, '').toLowerCase());

  return assignments.map(assign => {
    // Trova il primo '=' top-level
    let depth = 0;
    let inS = false;
    let inD = false;
    let inB = false;
    let eqIdx = -1;

    for (let i = 0; i < assign.length; i++) {
      const ch = assign[i];
      const prev = i > 0 ? assign[i - 1] : '';
      if (ch === "'" && !inD && !inB && prev !== '\\') inS = !inS;
      else if (ch === '"' && !inS && !inB && prev !== '\\') inD = !inD;
      else if (ch === '`' && !inS && !inD) inB = !inB;
      if (inS || inD || inB) continue;
      if (ch === '(') depth++;
      else if (ch === ')') depth = Math.max(0, depth - 1);
      else if (ch === '=' && depth === 0 && prev !== '<' && prev !== '>' && prev !== '!' && assign[i + 1] !== '=') {
        eqIdx = i;
        break;
      }
    }

    if (eqIdx === -1) return assign;
    let lhs = assign.slice(0, eqIdx).trim();
    const rhs = assign.slice(eqIdx + 1).trim();

    const qualMatch = lhs.match(/^[`"']?([a-zA-Z0-9_]+)[`"']?\s*\.\s*([`"']?[a-zA-Z0-9_]+[`"']?)$/);
    if (qualMatch && allowedPrefixes.includes(qualMatch[1].toLowerCase())) {
      lhs = qualMatch[2];
    }
    return `${lhs} = ${rhs}`;
  }).join(', ');
}

function transpileMySqlUpdateJoin(stmt) {
  if (!/^UPDATE\b/i.test(stmt)) return null;

  const setFound = findTopLevelKeywordOffset(stmt, /^SET\b/i, 6);
  if (!setFound) return null;

  const tableRefsPart = stmt.slice(6, setFound.index).trim();
  const joinFound = findTopLevelKeywordOffset(
    tableRefsPart,
    /^(?:(?:INNER|LEFT|RIGHT|CROSS)\s+(?:OUTER\s+)?)?JOIN\b/i,
    0
  );
  if (!joinFound) return null;

  const targetSpec = tableRefsPart.slice(0, joinFound.index).trim();
  const joinChainRaw = tableRefsPart.slice(joinFound.index).trim();

  // Estrae tabella target e alias opzionale (`orders o` oppure `orders AS o`)
  const targetMatch = targetSpec.match(
    /^([`"']?[a-zA-Z0-9_.-]+[`"']?)(?:\s+(?:AS\s+)?([`"']?[a-zA-Z0-9_]+[`"']?))?$/i
  );
  if (!targetMatch) return null;

  const targetTable = targetMatch[1];
  const targetAlias = targetMatch[2] || null;

  // Separa SET ... da eventuale WHERE / ORDER BY / LIMIT finali
  const afterSet = stmt.slice(setFound.index + setFound.match[0].length).trim();
  const whereFound = findTopLevelKeywordOffset(afterSet, /^WHERE\b/i, 0);
  const tailFound = findTopLevelKeywordOffset(afterSet, /^(?:ORDER\s+BY|LIMIT)\b/i, 0);

  let setClause = '';
  let existingWhere = '';
  let tailClause = '';

  if (whereFound) {
    setClause = afterSet.slice(0, whereFound.index).trim();
    const afterWhere = afterSet.slice(whereFound.index + whereFound.match[0].length).trim();
    const afterWhereTail = findTopLevelKeywordOffset(afterWhere, /^(?:ORDER\s+BY|LIMIT)\b/i, 0);
    if (afterWhereTail) {
      existingWhere = afterWhere.slice(0, afterWhereTail.index).trim();
      tailClause = afterWhere.slice(afterWhereTail.index).trim();
    } else {
      existingWhere = afterWhere;
    }
  } else if (tailFound) {
    setClause = afterSet.slice(0, tailFound.index).trim();
    tailClause = afterSet.slice(tailFound.index).trim();
  } else {
    setClause = afterSet;
  }

  // Converte `JOIN tbl2 alias2 ON cond1 [JOIN tbl3 alias3 ON cond2]` in `FROM tbl2 alias2 [JOIN tbl3 alias3 ON cond2] WHERE (cond1)`
  const firstJoinKw = joinChainRaw.match(/^(?:(?:INNER|LEFT|RIGHT|CROSS)\s+(?:OUTER\s+)?)?JOIN\b/i);
  if (!firstJoinKw) return null;
  const afterFirstJoin = joinChainRaw.slice(firstJoinKw[0].length).trim();

  const firstOnFound = findTopLevelKeywordOffset(afterFirstJoin, /^ON\b/i, 0);
  if (!firstOnFound) return null;

  const firstJoinedTable = afterFirstJoin.slice(0, firstOnFound.index).trim();
  const afterFirstOn = afterFirstJoin.slice(firstOnFound.index + firstOnFound.match[0].length).trim();

  const nextJoinFound = findTopLevelKeywordOffset(
    afterFirstOn,
    /^(?:(?:INNER|LEFT|RIGHT|CROSS)\s+(?:OUTER\s+)?)?JOIN\b/i,
    0
  );

  let firstOnCond = '';
  let remainingJoins = '';
  if (nextJoinFound) {
    firstOnCond = afterFirstOn.slice(0, nextJoinFound.index).trim();
    remainingJoins = ' ' + afterFirstOn.slice(nextJoinFound.index).trim();
  } else {
    firstOnCond = afterFirstOn;
  }

  const cleanedSet = stripLhsQualifierInSetAssignments(setClause, targetTable, targetAlias);
  const targetHeader = targetAlias ? `${targetTable} AS ${targetAlias}` : targetTable;
  const whereParts = [`(${firstOnCond})`];
  if (existingWhere) whereParts.push(`(${existingWhere})`);

  return `UPDATE ${targetHeader} SET ${cleanedSet} FROM ${firstJoinedTable}${remainingJoins} WHERE ${whereParts.join(' AND ')}${tailClause ? ' ' + tailClause : ''}`;
}

/* [PATCH: MYSQL_ALL_ANY_SUBQUERY_V1] */
function transpileAllAnySubqueries(sql) {
  let s = sql;
  let guard = 0;

  while (/\b(?:ALL|ANY|SOME)\s*\(/i.test(s) && guard++ < 40) {
    let inS = false;
    let inD = false;
    let inB = false;
    let kwIndex = -1;
    let kwType = '';
    let openParen = -1;

    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      const prev = i > 0 ? s[i - 1] : '';
      if (ch === "'" && !inD && !inB && prev !== '\\') inS = !inS;
      else if (ch === '"' && !inS && !inB && prev !== '\\') inD = !inD;
      else if (ch === '`' && !inS && !inD) inB = !inB;
      if (inS || inD || inB) continue;

      if (i === 0 || !/[a-zA-Z0-9_]/.test(prev)) {
        const m = s.slice(i).match(/^(ALL|ANY|SOME)\s*\(/i);
        if (m) {
          // Verifica che subito prima ci sia un operatore di confronto (=, !=, <>, <=, >=, <, >)
          const beforeKw = s.slice(0, i).trimEnd();
          if (/(?:<>|!=|<=|>=|=|<|>)$/.test(beforeKw)) {
            kwIndex = i;
            kwType = m[1].toUpperCase();
            openParen = i + m[0].length - 1;
            break;
          }
        }
      }
    }

    if (kwIndex === -1) break;

    // Trova la parentesi chiusa della subquery
    let depth = 1;
    let pInS = false;
    let pInD = false;
    let pInB = false;
    let closeParen = -1;
    for (let j = openParen + 1; j < s.length; j++) {
      const ch = s[j];
      const prev = j > 0 ? s[j - 1] : '';
      if (ch === "'" && !pInD && !pInB && prev !== '\\') pInS = !pInS;
      else if (ch === '"' && !pInS && !pInB && prev !== '\\') pInD = !pInD;
      else if (ch === '`' && !pInS && !pInD) pInB = !pInB;
      if (pInS || pInD || pInB) continue;

      if (ch === '(') depth++;
      else if (ch === ')') {
        depth--;
        if (depth === 0) {
          closeParen = j;
          break;
        }
      }
    }
    if (closeParen === -1) break;

    const subquerySql = s.slice(openParen + 1, closeParen).trim();
    const beforeKwRaw = s.slice(0, kwIndex).trimEnd();
    const opMatch = beforeKwRaw.match(/(<>|!=|<=|>=|=|<|>)$/);
    if (!opMatch) break;

    const op = opMatch[1];
    const beforeOp = beforeKwRaw.slice(0, opMatch.index).trimEnd();

    // Estrae l'operando sinistro risalendo fino all'inizio dell'espressione scalare
    let lhsStart = 0;
    let bDepth = 0;
    let bInS = false;
    let bInD = false;
    let bInB = false;
    for (let k = beforeOp.length - 1; k >= 0; k--) {
      const ch = beforeOp[k];
      const prev = k > 0 ? beforeOp[k - 1] : '';
      if (ch === "'" && !bInD && !bInB && prev !== '\\') bInS = !bInS;
      else if (ch === '"' && !bInS && !bInB && prev !== '\\') bInD = !bInD;
      else if (ch === '`' && !bInS && !bInD) bInB = !bInB;
      if (bInS || bInD || bInB) continue;

      if (ch === ')') bDepth++;
      else if (ch === '(') {
        if (bDepth === 0) {
          lhsStart = k + 1;
          break;
        }
        bDepth--;
      } else if (bDepth === 0) {
        const sub = beforeOp.slice(0, k + 1);
        if (/(?:\bWHERE|\bAND|\bOR|\bNOT|\bWHEN|\bTHEN|\bELSE|\bHAVING|\bON|,)$/i.test(sub)) {
          lhsStart = k + 1;
          break;
        }
      }
    }

    /* [PATCH: MYSQL_ALL_ANY_SUBQUERY_V2] */
    const prefixRaw = beforeOp.slice(0, lhsStart);
    const needsSpace = prefixRaw.length > 0 && !/[\s(]$/.test(prefixRaw);
    const safePrefix = needsSpace ? `${prefixRaw} ` : prefixRaw;

    const lhs = beforeOp.slice(lhsStart).trim();
    const aliasCol = `_qval_${guard}`;
    let rewritten = '';

    // Riscrive la SELECT interna per esporre esplicitamente l'alias `_qval_N`
    // evitando `AS _qsub(col)` non supportato in alcune build SQLite WASM
    let aliasedSubquery = subquerySql;
    const selFromMatch = subquerySql.match(/^SELECT\s+(DISTINCT\s+)?([\s\S]+?)\bFROM\b([\s\S]+)$/i);
    if (selFromMatch) {
      const distinctKw = selFromMatch[1] || '';
      const projExpr = selFromMatch[2].trim();
      const restFrom = selFromMatch[3];
      aliasedSubquery = `SELECT ${distinctKw}(${projExpr}) AS ${aliasCol} FROM${restFrom}`;
    } else {
      aliasedSubquery = `SELECT column1 AS ${aliasCol} FROM (${subquerySql})`;
    }

    if (kwType === 'ALL') {
      rewritten = `NOT EXISTS (SELECT 1 FROM (${aliasedSubquery}) AS _qsub_${guard} WHERE (${lhs}) IS NULL OR ${aliasCol} IS NULL OR NOT ((${lhs}) ${op} ${aliasCol}))`;
    } else {
      rewritten = `EXISTS (SELECT 1 FROM (${aliasedSubquery}) AS _qsub_${guard} WHERE (${lhs}) ${op} ${aliasCol})`;
    }

    s = safePrefix + rewritten + s.slice(closeParen + 1);
  }

  return s;
}

function normalizeGeneralMySqlSyntax(stmt) {
  let s = stmt;

  if (/^START\s+TRANSACTION$/i.test(s)) {
    return 'BEGIN TRANSACTION';
  }

  if (/\b(?:ALL|ANY|SOME)\s*\(/i.test(s)) {
    s = transpileAllAnySubqueries(s);
  }

  if (/^UPDATE\b[\s\S]*\bJOIN\b/i.test(s)) {
    const rewrittenUpdate = transpileMySqlUpdateJoin(s);
    if (rewrittenUpdate) {
      s = rewrittenUpdate;
    }
  }

  const truncMatch = s.match(/^TRUNCATE\s+(?:TABLE\s+)?([`"']?[a-zA-Z0-9_.-]+[`"']?)$/i);
  if (truncMatch) {
    return `DELETE FROM ${truncMatch[1]}`;
  }

  s = s.replace(/^INSERT\s+IGNORE\s+INTO\b/i, 'INSERT OR IGNORE INTO');

  if (/\bON\s+DUPLICATE\s+KEY\s+UPDATE\b/i.test(s)) {
    const transpiledOdku = transpileInsertOnDuplicateKeyUpdate(s, getActiveDb());
    if (transpiledOdku) {
      s = transpiledOdku;
    }
  }

  const topMatch = s.match(/^SELECT\s+TOP\s*\(\s*(\d+)\s*\)\s+([\s\S]+)$/i);
  if (topMatch) {
    const limitN = topMatch[1];
    const rest = topMatch[2];
    s = /\bLIMIT\b/i.test(rest) ? `SELECT ${rest}` : `SELECT ${rest} LIMIT ${limitN}`;
  }

  s = s.replace(/\b(?:DATABASE|SCHEMA)\s*\(\s*\)/gi, () => toSqlLiteral(activeDbName || null));
  s = s.replace(/\bVERSION\s*\(\s*\)/gi, "'8.0.36-MeSql-Lab-SQLiteWASM'");
  s = s.replace(/\bNOW\s*\(\s*\)/gi, "DATETIME('now', 'localtime')");
  s = s.replace(/\bSYSDATE\s*\(\s*\)/gi, "DATETIME('now', 'localtime')");
  s = s.replace(/\bCURDATE\s*\(\s*\)/gi, "DATE('now', 'localtime')");
  s = s.replace(/\bCURTIME\s*\(\s*\)/gi, "TIME('now', 'localtime')");
  s = s.replace(/\bRAND\s*\(\s*\)/gi, "(ABS(RANDOM()) / 9223372036854775807.0)");

  s = replaceSqlFunctionCalls(s, 'CONCAT', args => {
    if (args.length === 0) return "''";
    return `(${args.map(a => `COALESCE(CAST(${a} AS TEXT), '')`).join(' || ')})`;
  });

  s = replaceSqlFunctionCalls(s, 'CONCAT_WS', args => {
    if (args.length < 2) return "''";
    const sep = args[0];
    const items = args.slice(1).map(a => `CAST(${a} AS TEXT)`);
    if (items.length === 1) return `COALESCE(${items[0]}, '')`;
    let expr = `COALESCE(${items[0]}, '')`;
    for (let k = 1; k < items.length; k++) {
      expr = `CASE WHEN ${items[k]} IS NULL THEN ${expr} WHEN ${expr} = '' THEN ${items[k]} ELSE (${expr} || ${sep} || ${items[k]}) END`;
    }
    return `(${expr})`;
  });

  s = replaceSqlFunctionCalls(s, 'SUBSTRING', args => `SUBSTR(${args.join(', ')})`);
  s = replaceSqlFunctionCalls(s, 'LEFT', args => args.length >= 2 ? `SUBSTR(${args[0]}, 1, ${args[1]})` : `LEFT(${args.join(', ')})`);
  s = replaceSqlFunctionCalls(s, 'RIGHT', args => args.length >= 2 ? `SUBSTR(${args[0]}, -(${args[1]}))` : `RIGHT(${args.join(', ')})`);
  /* [PATCH: MYSQL_CAST_CHAR_INT_V1] */
  s = s.replace(/\bCAST\s*\(([\s\S]+?)\s+AS\s+(?:N?VARCHAR|N?CHAR(?:ACTER)?)(?:\s*\(\s*\d+\s*\))?\s*\)/gi, (_m, innerExpr) => {
    return `(CASE WHEN typeof(${innerExpr}) = 'real' AND (${innerExpr}) = CAST((${innerExpr}) AS INTEGER) THEN CAST(CAST((${innerExpr}) AS INTEGER) AS TEXT) ELSE CAST((${innerExpr}) AS TEXT) END)`;
  });
  s = replaceSqlFunctionCalls(s, 'CHAR_LENGTH', args => `LENGTH(${args.join(', ')})`);

  s = replaceSqlFunctionCalls(s, 'YEAR', args => `CAST(strftime('%Y', ${args[0]}) AS INTEGER)`);
  s = replaceSqlFunctionCalls(s, 'MONTH', args => `CAST(strftime('%m', ${args[0]}) AS INTEGER)`);
  s = replaceSqlFunctionCalls(s, 'DAY', args => `CAST(strftime('%d', ${args[0]}) AS INTEGER)`);
  s = replaceSqlFunctionCalls(s, 'HOUR', args => `CAST(strftime('%H', ${args[0]}) AS INTEGER)`);
  s = replaceSqlFunctionCalls(s, 'MINUTE', args => `CAST(strftime('%M', ${args[0]}) AS INTEGER)`);
  s = replaceSqlFunctionCalls(s, 'SECOND', args => `CAST(strftime('%S', ${args[0]}) AS INTEGER)`);

  s = replaceSqlFunctionCalls(s, 'DATEDIFF', args => {
    if (args.length < 2) return `DATEDIFF(${args.join(', ')})`;
    return `CAST(julianday(${args[0]}) - julianday(${args[1]}) AS INTEGER)`;
  });

  s = replaceSqlFunctionCalls(s, 'DATE_FORMAT', args => {
    if (args.length < 2) return `DATE_FORMAT(${args.join(', ')})`;
    const fmt = args[1]
      .replace(/%Y/g, '%Y')
      .replace(/%y/g, '%Y')
      .replace(/%m/g, '%m')
      .replace(/%d/g, '%d')
      .replace(/%H/g, '%H')
      .replace(/%i/g, '%M')
      .replace(/%s/g, '%S');
    return `strftime(${fmt}, ${args[0]})`;
  });

  s = replaceSqlFunctionCalls(s, 'DATE_ADD', args => {
    if (args.length < 2) return `DATE_ADD(${args.join(', ')})`;
    const intervalMatch = args[1].match(/INTERVAL\s+([+-]?\d+)\s+(DAY|MONTH|YEAR|HOUR|MINUTE|SECOND)S?/i);
    if (intervalMatch) {
      const qty = intervalMatch[1];
      const unit = intervalMatch[2].toLowerCase();
      return `datetime(${args[0]}, '${qty} ${unit}s')`;
    }
    return `datetime(${args[0]}, ${args[1]})`;
  });

  s = replaceSqlFunctionCalls(s, 'DATE_SUB', args => {
    if (args.length < 2) return `DATE_SUB(${args.join(', ')})`;
    const intervalMatch = args[1].match(/INTERVAL\s+([+-]?\d+)\s+(DAY|MONTH|YEAR|HOUR|MINUTE|SECOND)S?/i);
    if (intervalMatch) {
      const qty = -Number(intervalMatch[1]);
      const unit = intervalMatch[2].toLowerCase();
      return `datetime(${args[0]}, '${qty} ${unit}s')`;
    }
    return `datetime(${args[0]}, ${args[1]})`;
  });

  s = replaceSqlFunctionCalls(s, 'IF', args => {
    if (args.length < 3) return `IF(${args.join(', ')})`;
    return `CASE WHEN ${args[0]} THEN ${args[1]} ELSE ${args[2]} END`;
  });

  s = s.replace(/\bENGINE\s*=\s*[a-zA-Z0-9_]+/gi, '');
  s = s.replace(/\bDEFAULT\s+CHARSET\s*=\s*[a-zA-Z0-9_]+/gi, '');

  return s;
}

// =========================================================================
// 6. ESECUZIONE DELLE QUERY (INTERO SCRIPT O SOLO TESTO SELEZIONATO)
// =========================================================================
function getSqlToExecute() {
  const selStart = sqlInput.selectionStart;
  const selEnd = sqlInput.selectionEnd;
  if (selStart !== selEnd) {
    const selectedText = sqlInput.value.slice(selStart, selEnd).trim();
    if (selectedText.length > 0) {
      return { sql: selectedText, isPartial: true };
    }
  }
  return { sql: sqlInput.value.trim(), isPartial: false };
}

function executeSQL() {
  const { sql: rawSql, isPartial } = getSqlToExecute();
  if (!rawSql) {
    renderStatusBadge("Inserisci o seleziona almeno un comando SQL da eseguire.", true);
    return;
  }

  switchResultsTab('output');
  resultsContainer.innerHTML = '';

  if (isPartial) {
    const infoBanner = document.createElement('div');
    infoBanner.className = 'partial-exec-banner';
    infoBanner.textContent = '✂️ Esecuzione parziale (solo il blocco di codice selezionato)';
    resultsContainer.appendChild(infoBanner);
  }

  const t0 = performance.now();

  let currentStatementForDebug = '';

  try {
    const statements = splitSqlStatements(rawSql);
    let executedCount = 0;

    statements.forEach(stmt => {
      let cleanStmt = stmt
        .replace(/^(\s*(?:--[^\n]*\n|\/\*[\s\S]*?\*\/\s*))+/, '')
        .trim();
      if (!cleanStmt) return;
      currentStatementForDebug = cleanStmt;
      executedCount++;

      // 1. Delega al motore procedurale (Procedure, UDF, Trigger, CALL)
      if (routinesEngine && routinesEngine.tryHandleStatement(cleanStmt, executedCount)) {
        return;
      }

      // 2. Variabili di sessione (@var)
      if (handleVariableStatements(cleanStmt, executedCount)) {
        return;
      }

      // 3. Comandi amministrativi MySQL
      /* [PATCH: MYSQL_SHOW_ALIASES_V1] */
  if (/^SHOW\s+(?:FULL\s+)?FIELDS\s+(?:FROM|IN)\s+/i.test(cleanStmt)) {
    cleanStmt = cleanStmt.replace(/^SHOW\s+(?:FULL\s+)?FIELDS\s+(?:FROM|IN)\s+/i, 'SHOW COLUMNS FROM ');
  } else if (/^SHOW\s+KEYS\s+(?:FROM|IN)\s+/i.test(cleanStmt)) {
    cleanStmt = cleanStmt.replace(/^SHOW\s+KEYS\s+(?:FROM|IN)\s+/i, 'SHOW INDEX FROM ');
  } else if (/^SHOW\s+TABLE\s+STATUS\b/i.test(cleanStmt)) {
    cleanStmt = "SELECT name AS Name, 'InnoDB' AS Engine, 'Dynamic' AS Row_format, 0 AS Rows, 0 AS Data_length FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name";
  } else if (/^SHOW\s+CREATE\s+VIEW\s+/i.test(cleanStmt)) {
    const _vName = cleanStmt.replace(/^SHOW\s+CREATE\s+VIEW\s+/i, '').replace(/[`"']/g, '').trim();
    cleanStmt = `SELECT name AS 'View', sql AS 'Create View' FROM sqlite_master WHERE type = 'view' AND lower(name) = lower('${_vName}')`;
  } else if (/^EXPLAIN\s+[`"']?[a-zA-Z0-9_]+[`"']?$/i.test(cleanStmt)) {
    const _tName = cleanStmt.replace(/^EXPLAIN\s+/i, '').trim();
    cleanStmt = `DESCRIBE ${_tName}`;
  }

  /* [PATCH: MYSQL_SHOW_INDEX_V1] */
  const _showIdxMatch = cleanStmt.match(/^SHOW\s+(?:INDEX|INDEXES|KEYS)\s+(?:FROM|IN)\s+[`"']?([a-zA-Z0-9_]+)[`"']?(?:\s+(?:FROM|IN)\s+[`"']?[a-zA-Z0-9_]+[`"']?)?$/i);
  if (_showIdxMatch) {
    const _idxTbl = _showIdxMatch[1];
    cleanStmt = `SELECT '${_idxTbl}' AS "Table", CASE WHEN il."unique" = 1 THEN 0 ELSE 1 END AS Non_unique, il.name AS Key_name, ii.seqno + 1 AS Seq_in_index, ii.name AS Column_name, 'BTREE' AS Index_type FROM pragma_index_list('${_idxTbl}') il JOIN pragma_index_info(il.name) ii ORDER BY il.seq, ii.seqno`;
  }

  /* [PATCH: MYSQL_ALTER_INDEX_V1] */
  const _alterAddIdxMatch = cleanStmt.match(/^ALTER\s+TABLE\s+[`"']?([a-zA-Z0-9_]+)[`"']?\s+ADD\s+(UNIQUE\s+)?(?:INDEX|KEY)\s+(?:IF\s+NOT\s+EXISTS\s+)?[`"']?([a-zA-Z0-9_]+)[`"']?\s*(\([\s\S]+\))$/i);
  if (_alterAddIdxMatch) {
    const _tbl = _alterAddIdxMatch[1];
    const _uniq = _alterAddIdxMatch[2] ? 'UNIQUE ' : '';
    const _idx = _alterAddIdxMatch[3];
    const _cols = _alterAddIdxMatch[4];
    cleanStmt = `CREATE ${_uniq}INDEX IF NOT EXISTS "${_idx}" ON "${_tbl}" ${_cols}`;
  } else {
    const _alterDropIdxMatch = cleanStmt.match(/^ALTER\s+TABLE\s+[`"']?([a-zA-Z0-9_]+)[`"']?\s+DROP\s+(?:INDEX|KEY)\s+[`"']?([a-zA-Z0-9_]+)[`"']?$/i);
    if (_alterDropIdxMatch) {
      const _idx = _alterDropIdxMatch[2];
      cleanStmt = `DROP INDEX IF EXISTS "${_idx}"`;
    }
  }

  if (/^SHOW\s+DATABASES$/i.test(cleanStmt)) {
        const dbNames = Object.keys(databases).map(name => [name]);
        renderStatusBadge(`Query #${executedCount} (SHOW DATABASES): ${dbNames.length} database trovati.`, false, cleanStmt);
        renderResultTable(['Database'], dbNames);
        return;
      }

      const createDbMatch = cleanStmt.match(/^CREATE\s+(?:DATABASE|SCHEMA)\s+(?:IF\s+NOT\s+EXISTS\s+)?[`"']?([a-zA-Z0-9_.-]+)[`"']?(?:\s+[\s\S]*)?$/i);
      if (createDbMatch) {
        const newDbName = createDbMatch[1];
        const ifNotExists = /IF\s+NOT\s+EXISTS/i.test(cleanStmt);

        if (databases[newDbName]) {
          if (!ifNotExists) {
            throw new Error(`Can't create database '${newDbName}'; database exists`);
          }
        } else {
          databases[newDbName] = createConfiguredDatabase();
        }
        activeDbName = newDbName;
        syncDbSelector();
        renderStatusBadge(
          `Query #${executedCount} (CREATE DATABASE): Database '${newDbName}' creato e attivato.`,
          false,
          cleanStmt
        );
        return;
      }

      const useDbMatch = cleanStmt.match(/^USE\s+[`"']?([a-zA-Z0-9_.-]+)[`"']?$/i);
      if (useDbMatch) {
        const targetDb = useDbMatch[1];
        if (!databases[targetDb]) {
          throw new Error(`Unknown database '${targetDb}'`);
        }
        activeDbName = targetDb;
        syncDbSelector();
        renderStatusBadge(`Query #${executedCount} (USE): Database cambiato in '${targetDb}'.`, false, cleanStmt);
        return;
      }

      const dropDbMatch = cleanStmt.match(/^DROP\s+(?:DATABASE|SCHEMA)\s+(?:IF\s+EXISTS\s+)?[`"']?([a-zA-Z0-9_.-]+)[`"']?$/i);
      if (dropDbMatch) {
        const targetDb = dropDbMatch[1];
        const ifExists = /IF\s+EXISTS/i.test(cleanStmt);
        if (!databases[targetDb]) {
          if (!ifExists) throw new Error(`Can't drop database '${targetDb}'; database doesn't exist`);
        } else {
          if (Object.keys(databases).length <= 1) {
            throw new Error("Impossibile eliminare l'unico database rimasto.");
          }
          databases[targetDb].close();
          delete databases[targetDb];
          delete schemaLayoutState[targetDb];
          if (routinesEngine) routinesEngine.deleteDbStore(targetDb);
          if (activeDbName === targetDb) {
            activeDbName = Object.keys(databases)[0];
          }
          syncDbSelector();
        }
        renderStatusBadge(`Query #${executedCount} (DROP DATABASE): Database '${targetDb}' eliminato.`, false, cleanStmt);
        return;
      }

      const showTablesMatch = cleanStmt.match(/^SHOW\s+(FULL\s+)?TABLES$/i);
      if (showTablesMatch) {
        const isFull = Boolean(showTablesMatch[1]);
        const dbInstance = getActiveDb();
        const res = dbInstance.exec(`
          SELECT name, type FROM sqlite_master 
          WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%' 
          ORDER BY name;
        `);

        const colHeader = `Tables_in_${activeDbName}`;
        const columns = isFull ? [colHeader, 'Table_type'] : [colHeader];
        const rows = res.length
          ? res[0].values.map(r => isFull ? [r[0], r[1] === 'view' ? 'VIEW' : 'BASE TABLE'] : [r[0]])
          : [];

        renderStatusBadge(
          `Query #${executedCount} (SHOW ${isFull ? 'FULL ' : ''}TABLES su '${activeDbName}'): ${rows.length} tabelle.`,
          false,
          cleanStmt
        );
        renderResultTable(columns, rows);
        return;
      }

      const showCreateMatch = cleanStmt.match(/^SHOW\s+CREATE\s+(TABLE|VIEW)\s+[`"']?([a-zA-Z0-9_.-]+)[`"']?$/i);
      if (showCreateMatch) {
        const objKind = showCreateMatch[1].toUpperCase();
        const tableName = showCreateMatch[2];
        const dbInstance = getActiveDb();
        const sqliteType = objKind === 'VIEW' ? 'view' : 'table';
        const res = dbInstance.exec(`SELECT name, sql FROM sqlite_master WHERE type='${sqliteType}' AND name='${tableName}';`);
        if (!res.length || res[0].values.length === 0) {
          throw new Error(`${objKind} '${activeDbName}.${tableName}' doesn't exist`);
        }
        renderStatusBadge(`Query #${executedCount} (SHOW CREATE ${objKind} ${tableName})`, false, cleanStmt);
        renderResultTable([objKind === 'VIEW' ? 'View' : 'Table', objKind === 'VIEW' ? 'Create View' : 'Create Table'], res[0].values);
        return;
      }

      const describeMatch = cleanStmt.match(/^(?:DESCRIBE|DESC|SHOW\s+(?:FULL\s+)?COLUMNS\s+FROM)\s+[`"']?([a-zA-Z0-9_.-]+)[`"']?$/i);
      if (describeMatch) {
        const tableName = describeMatch[1];
        const dbInstance = getActiveDb();
        const pragmaRes = dbInstance.exec(`PRAGMA table_info("${tableName}");`);

        if (!pragmaRes.length || pragmaRes[0].values.length === 0) {
          throw new Error(`Table '${activeDbName}.${tableName}' doesn't exist`);
        }

        const sqlDefRes = dbInstance.exec(`SELECT sql FROM sqlite_master WHERE name = '${tableName}';`);
        const createSql = sqlDefRes.length ? String(sqlDefRes[0].values[0][0]).toUpperCase() : '';
        const hasAutoInc = createSql.includes('AUTOINCREMENT');

        const columns = ['Field', 'Type', 'Null', 'Key', 'Default', 'Extra'];
        const rows = pragmaRes[0].values.map(col => {
          const fieldName = col[1];
          const fieldType = col[2] || 'TEXT';
          const isNotNull = col[3] === 1;
          const defaultVal = col[4];
          const isPk = col[5] > 0;

          return [
            fieldName,
            fieldType,
            isNotNull ? 'NO' : 'YES',
            isPk ? 'PRI' : '',
            defaultVal,
            (isPk && hasAutoInc) ? 'auto_increment' : ''
          ];
        });

        renderStatusBadge(
          `Query #${executedCount} (DESCRIBE ${tableName}): ${rows.length} colonne.`,
          false,
          cleanStmt
        );
        renderResultTable(columns, rows);
        return;
      }

      const dbInstance = getActiveDb();
      const interpolatedStmt = interpolateSessionVars(cleanStmt);
      let sqlListToRun = [];

      if (/^CREATE\s+(?:TEMPORARY\s+)?TABLE\b/i.test(interpolatedStmt)) {
        sqlListToRun = transpileCreateTable(interpolatedStmt);
      } else if (/^RENAME\s+TABLE\b/i.test(interpolatedStmt)) {
        sqlListToRun = transpileRenameTable(interpolatedStmt) || [interpolatedStmt];
      } else if (/^ALTER\s+TABLE\b/i.test(interpolatedStmt)) {
        const alterSteps = transpileAlterTable(interpolatedStmt);
        sqlListToRun = alterSteps || [normalizeGeneralMySqlSyntax(interpolatedStmt)];
      } else {
        sqlListToRun = [normalizeGeneralMySqlSyntax(interpolatedStmt)];
      }

      sqlListToRun.forEach((finalSql, subIdx) => {
        const commandKeyword = finalSql.split(/\s+/)[0].toUpperCase();
        if (routinesEngine && ['INSERT', 'UPDATE', 'DELETE'].includes(commandKeyword)) {
          const handledWithTrigger = executeDmlWithProceduralTriggers(dbInstance, finalSql, commandKeyword, executedCount, cleanStmt);
          if (handledWithTrigger) return;
        }
/* [PATCH: MYSQL_UPSERT_UNIQUE_V1] */
  if (typeof finalSql === 'string' && /^\s*INSERT\b/i.test(finalSql) && /\bON\s+(?:CONFLICT|DUPLICATE\s+KEY\s+UPDATE)\b/i.test(finalSql)) {
    const _insHead = finalSql.match(/^\s*INSERT\s+(?:OR\s+\w+\s+)?INTO\s+[`"']?([a-zA-Z0-9_]+)[`"']?\s*\(([^)]+)\)/i);
    if (_insHead) {
      const _uTbl = _insHead[1];
      const _insCols = _insHead[2].split(',').map(c => c.replace(/[`"']/g, '').trim().toLowerCase());
      let _conflictTarget = null;
      try {
        // 1. Cerca indici UNIQUE le cui colonne siano tutte incluse nelle colonne dell'INSERT
        const _idxRes = dbInstance.exec(`SELECT name FROM pragma_index_list('${_uTbl}') WHERE "unique" = 1 ORDER BY seq ASC`);
        if (_idxRes && _idxRes[0] && _idxRes[0].values) {
          for (const [_idxName] of _idxRes[0].values) {
            const _iiRes = dbInstance.exec(`SELECT name FROM pragma_index_info('${_idxName}') ORDER BY seqno ASC`);
            if (_iiRes && _iiRes[0] && _iiRes[0].values && _iiRes[0].values.length > 0) {
              const _uCols = _iiRes[0].values.map(r => String(r[0]));
              if (_uCols.every(uc => _insCols.includes(uc.toLowerCase()))) {
                _conflictTarget = _uCols.map(c => `"${c}"`).join(', ');
                break;
              }
            }
          }
        }
        // 2. Fallback su PRIMARY KEY se presente nelle colonne dell'INSERT
        if (!_conflictTarget) {
          const _pkRes = dbInstance.exec(`SELECT name FROM pragma_table_info('${_uTbl}') WHERE pk > 0 ORDER BY pk ASC`);
          if (_pkRes && _pkRes[0] && _pkRes[0].values && _pkRes[0].values.length > 0) {
            const _pkCols = _pkRes[0].values.map(r => String(r[0]));
            if (_pkCols.every(pc => _insCols.includes(pc.toLowerCase()))) {
              _conflictTarget = _pkCols.map(c => `"${c}"`).join(', ');
            }
          }
        }
      } catch (_eUpsertMeta) {}

      if (_conflictTarget) {
        if (/\bON\s+CONFLICT\s*\([^)]*\)\s*DO\s+UPDATE\s+SET\b/i.test(finalSql)) {
          finalSql = finalSql.replace(/\bON\s+CONFLICT\s*\([^)]*\)\s*DO\s+UPDATE\s+SET\b/i, `ON CONFLICT(${_conflictTarget}) DO UPDATE SET`);
        } else if (/\bON\s+DUPLICATE\s+KEY\s+UPDATE\b/i.test(finalSql)) {
          finalSql = finalSql.replace(/\bON\s+DUPLICATE\s+KEY\s+UPDATE\b([\s\S]+)$/i, (_m, _setPart) => {
            const _fixedSet = _setPart.replace(/\bVALUES\s*\(\s*[`"']?([a-zA-Z0-9_]+)[`"']?\s*\)/gi, 'excluded."$1"');
            return `ON CONFLICT(${_conflictTarget}) DO UPDATE SET${_fixedSet}`;
          });
        }
      }
    }
  }
          const resultSets = dbInstance.exec(finalSql);

        if (resultSets.length > 0) {
          resultSets.forEach(set => {
            renderStatusBadge(
              `Query #${executedCount} (${commandKeyword} su '${activeDbName}'): estratti ${set.values.length} record.`,
              false,
              cleanStmt
            );
            renderResultTable(set.columns, set.values);
          });
        } else if (subIdx === 0) {
          const modifiedRows = dbInstance.getRowsModified();
          if (commandKeyword === 'INSERT') {
            updateLastInsertIdAfterInsert(dbInstance, finalSql, modifiedRows);
          }
          let feedbackMsg = `Comando #${executedCount} (${commandKeyword} su '${activeDbName}') eseguito con successo.`;

          if (['INSERT', 'UPDATE', 'DELETE', 'REPLACE'].includes(commandKeyword)) {
            feedbackMsg += ` Righe interessate: ${modifiedRows}.`;
          } else if (['CREATE', 'DROP', 'ALTER', 'PRAGMA'].includes(commandKeyword)) {
            feedbackMsg = `Comando #${executedCount} eseguito con successo.`;
          }

          renderStatusBadge(feedbackMsg, false, cleanStmt);
        }
      });
    });

    const t1 = performance.now();
    execTime.textContent = `Tempo: ${(t1 - t0).toFixed(2)} ms`;
    recordQueryInHistory(rawSql);
    refreshSchemaSidebar();
    refreshVarsSidebar();
    renderSchemaDiagram();

  } catch (err) {
    const t1 = performance.now();
    execTime.textContent = `Errore (${(t1 - t0).toFixed(2)} ms)`;
    let jsLocation = '';
    if (err && err.stack) {
      const stackLines = String(err.stack).split('\n');
      for (const line of stackLines) {
        const m = line.match(/((?:routines-engine|app|editor-enhancements)\.js):(\d+):(\d+)/i);
        if (m) {
          jsLocation = `${m[1]}:${m[2]}:${m[3]}`;
          break;
        }
      }
    }

    const rawMsg = (err && err.message)
      ? err.message
      : (window.__lastUdfError || 'Errore interno SQLite/WASM durante la valutazione della query.');
    window.__lastUdfError = null;

    const locationSuffix = (jsLocation && !rawMsg.includes(jsLocation))
      ? ` [${jsLocation}]`
      : '';
    renderStatusBadge(`Errore SQL: ${rawMsg}${locationSuffix}`, true, currentStatementForDebug);
    refreshSchemaSidebar();
    refreshVarsSidebar();
    renderSchemaDiagram();
  }
}

function updateRunButtonLabel() {
  const hasSelection = sqlInput.selectionStart !== sqlInput.selectionEnd &&
    sqlInput.value.slice(sqlInput.selectionStart, sqlInput.selectionEnd).trim().length > 0;
  btnRun.textContent = hasSelection ? '▶ Esegui Selezione' : '▶ Esegui SQL';
}

// =========================================================================
// 7. ESPORTAZIONE RISULTATI (CSV / JSON / XML) & DUMP SQL COMPLETO DB
// =========================================================================
function triggerDownload(blob, filename) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

function exportResultSet(columns, rows, format) {
  const timestamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');

  if (format === 'csv') {
    const escapeCsv = (val) => {
      if (val === null || val === undefined) return '';
      const str = String(val);
      if (/[",\n\r;]/.test(str)) {
        return `"${str.replace(/"/g, '""')}"`;
      }
      return str;
    };
    const lines = [
      columns.map(escapeCsv).join(';'),
      ...rows.map(r => r.map(escapeCsv).join(';'))
    ];
    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    triggerDownload(blob, `${activeDbName}_export_${timestamp}.csv`);
  } else if (format === 'json') {
    const objects = rows.map(r => {
      const obj = {};
      columns.forEach((col, i) => {
        obj[col] = r[i];
      });
      return obj;
    });
    const blob = new Blob([JSON.stringify(objects, null, 2)], { type: 'application/json;charset=utf-8' });
    triggerDownload(blob, `${activeDbName}_export_${timestamp}.json`);
  } else if (format === 'xml') {
    const sanitizeTag = (name) => name.replace(/[^a-zA-Z0-9_-]/g, '_') || 'campo';
    let xml = `<?xml version="1.0" encoding="UTF-8"?>\n<risultati database="${escapeHtml(activeDbName)}">\n`;
    rows.forEach(r => {
      xml += `  <record>\n`;
      columns.forEach((col, i) => {
        const tag = sanitizeTag(col);
        if (r[i] === null || r[i] === undefined) {
          xml += `    <${tag} null="true" />\n`;
        } else {
          xml += `    <${tag}>${escapeHtml(r[i])}</${tag}>\n`;
        }
      });
      xml += `  </record>\n`;
    });
    xml += `</risultati>`;
    const blob = new Blob([xml], { type: 'application/xml;charset=utf-8' });
    triggerDownload(blob, `${activeDbName}_export_${timestamp}.xml`);
  }
}

function generateFullDatabaseDumpSql() {
  const dbInstance = getActiveDb();
  if (!dbInstance) return;

  const lines = [
    `-- =====================================================================`,
    `-- DUMP SQL COMPLETO - Database: ${activeDbName}`,
    `-- Generato da MeSql Lab Console il ${new Date().toLocaleString('it-IT')}`,
    `-- =====================================================================`,
    ``,
    `CREATE DATABASE IF NOT EXISTS \`${activeDbName}\`;`,
    `USE \`${activeDbName}\`;`,
    ``
  ];

  const tablesRes = dbInstance.exec(`
    SELECT name, sql FROM sqlite_master 
    WHERE type = 'table' AND name NOT LIKE 'sqlite_%' 
    ORDER BY rowid;
  `);

  if (tablesRes.length && tablesRes[0].values.length > 0) {
    tablesRes[0].values.forEach(([tName, createSql]) => {
      lines.push(`-- Struttura della tabella \`${tName}\``);
      lines.push(`DROP TABLE IF EXISTS \`${tName}\`;`);
      lines.push(createSql.endsWith(';') ? createSql : `${createSql};`);
      lines.push(``);

      const dataRes = dbInstance.exec(`SELECT * FROM "${tName}";`);
      if (dataRes.length && dataRes[0].values.length > 0) {
        const cols = dataRes[0].columns.map(c => `\`${c}\``).join(', ');
        lines.push(`-- Dati della tabella \`${tName}\``);
        const valueTuples = dataRes[0].values.map(row => {
          return `  (${row.map(toSqlLiteral).join(', ')})`;
        });
        lines.push(`INSERT INTO \`${tName}\` (${cols}) VALUES\n${valueTuples.join(',\n')};`);
        lines.push(``);
      }
    });
  }

  const extrasRes = dbInstance.exec(`
    SELECT type, name, sql FROM sqlite_master 
    WHERE type IN ('index', 'view', 'trigger') AND sql IS NOT NULL AND name NOT LIKE 'sqlite_%';
  `);

  if (extrasRes.length && extrasRes[0].values.length > 0) {
    lines.push(`-- Indici, Viste e Trigger`);
    extrasRes[0].values.forEach(([type, name, sql]) => {
      lines.push(sql.endsWith(';') ? sql : `${sql};`);
    });
    lines.push(``);
  }

  // Esporta anche Stored Procedure, UDF e Trigger definiti in sessione
  if (routinesEngine) {
    const dbStore = routinesEngine.getDbStore(activeDbName);
    const allRoutines = [
      ...Object.values(dbStore.functions || {}),
      ...Object.values(dbStore.procedures || {}),
      ...Object.values(dbStore.triggers || {})
    ];
    if (allRoutines.length > 0) {
      lines.push(`-- Stored Procedure, Funzioni (UDF) e Trigger`);
      lines.push(`DELIMITER //`);
      allRoutines.forEach(r => {
        lines.push(r.rawSql + ' //');
      });
      lines.push(`DELIMITER ;`);
      lines.push(``);
    }
  }

  const blob = new Blob([lines.join('\n')], { type: 'application/sql;charset=utf-8' });
  triggerDownload(blob, `${activeDbName}_dump.sql`);
}

// =========================================================================
// 8. HELPER UI E PARSING STATEMENT (CON SUPPORTO DELIMITER)
// =========================================================================
function switchResultsTab(tabName) {
  const btnOutput = document.getElementById('tabBtnOutput');
  const btnEr = document.getElementById('tabBtnEr');
  if (tabName === 'er') {
    btnOutput.classList.remove('active');
    btnEr.classList.add('active');
    resultsContainer.classList.add('hidden');
    erDiagramWrapper.classList.remove('hidden');
    renderSchemaDiagram();
  } else {
    btnEr.classList.remove('active');
    btnOutput.classList.add('active');
    erDiagramWrapper.classList.add('hidden');
    resultsContainer.classList.remove('hidden');
  }
}

function splitSqlStatements(sql) {
  if (routinesEngine) {
    return routinesEngine.splitScriptWithDelimiters(sql);
  }
  const statements = [];
  let current = '';
  let inSingleQuote = false;
  let inDoubleQuote = false;
  let inBacktick = false;

  for (let i = 0; i < sql.length; i++) {
    const char = sql[i];
    const prev = i > 0 ? sql[i - 1] : '';

    if (char === "'" && !inDoubleQuote && !inBacktick && prev !== '\\') inSingleQuote = !inSingleQuote;
    if (char === '"' && !inSingleQuote && !inBacktick && prev !== '\\') inDoubleQuote = !inDoubleQuote;
    if (char === '`' && !inSingleQuote && !inDoubleQuote) inBacktick = !inBacktick;

    if (char === ';' && !inSingleQuote && !inDoubleQuote && !inBacktick) {
      if (current.trim()) statements.push(current.trim());
      current = '';
    } else {
      current += char;
    }
  }
  if (current.trim()) statements.push(current.trim());
  return statements;
}

function renderStatusBadge(text, isError, sqlSource = '') {
  const div = document.createElement('div');
  div.className = `status-box ${isError ? 'status-error' : 'status-success'}`;

  const topRow = document.createElement('div');
  topRow.className = 'status-box-row';

  const msgSpan = document.createElement('span');
  msgSpan.className = 'status-box-text';
  msgSpan.textContent = (isError ? '✖ ' : '✔ ') + text;
  topRow.appendChild(msgSpan);

  const trimmedSql = (sqlSource || '').trim();
  if (trimmedSql) {
    const btnInspect = document.createElement('button');
    btnInspect.type = 'button';
    btnInspect.className = 'btn-inspect-sql';
    btnInspect.title = 'Mostra/nascondi lo statement SQL completo';
    btnInspect.setAttribute('aria-label', 'Mostra statement SQL');
    btnInspect.textContent = '🔍';

    const drawer = document.createElement('div');
    drawer.className = 'status-sql-drawer hidden';
    drawer.innerHTML = `
      <div class="status-sql-drawer-bar">
        <span>Statement SQL eseguito:</span>
        <button type="button" class="btn-xs btn-copy-stmt" title="Copia statement negli appunti">📋 Copia</button>
      </div>
      <pre class="status-sql-code">${escapeHtml(trimmedSql)}</pre>
    `;

    btnInspect.addEventListener('click', () => {
      const isHidden = drawer.classList.toggle('hidden');
      btnInspect.classList.toggle('active', !isHidden);
    });

    const btnCopy = drawer.querySelector('.btn-copy-stmt');
    if (btnCopy) {
      btnCopy.addEventListener('click', () => {
        if (navigator.clipboard) {
          navigator.clipboard.writeText(trimmedSql);
          btnCopy.textContent = '✔ Copiato';
          setTimeout(() => { btnCopy.textContent = '📋 Copia'; }, 1400);
        }
      });
    }

    topRow.appendChild(btnInspect);
    div.appendChild(topRow);
    div.appendChild(drawer);
  } else {
    div.appendChild(topRow);
  }

  resultsContainer.appendChild(div);
}

function renderResultTable(columns, rows) {
  const wrapper = document.createElement('div');
  wrapper.className = 'table-wrapper';

  const exportBar = document.createElement('div');
  exportBar.className = 'result-export-bar';
  exportBar.innerHTML = `
    <span>${rows.length} ${rows.length === 1 ? 'riga' : 'righe'}</span>
    <div class="result-export-buttons">
      <button type="button" class="btn-export-mini" data-fmt="csv" title="Scarica in formato CSV">📥 CSV</button>
      <button type="button" class="btn-export-mini" data-fmt="json" title="Scarica in formato JSON">📥 JSON</button>
      <button type="button" class="btn-export-mini" data-fmt="xml" title="Scarica in formato XML">📥 XML</button>
    </div>
  `;

  exportBar.querySelectorAll('button[data-fmt]').forEach(btn => {
    btn.addEventListener('click', () => {
      exportResultSet(columns, rows, btn.getAttribute('data-fmt'));
    });
  });

  const scrollArea = document.createElement('div');
  scrollArea.className = 'table-scroll-area';

  const table = document.createElement('table');
  table.className = 'result-grid';

  const thead = document.createElement('thead');
  const trHead = document.createElement('tr');
  columns.forEach(col => {
    const th = document.createElement('th');
    th.textContent = col;
    trHead.appendChild(th);
  });
  thead.appendChild(trHead);
  table.appendChild(thead);

  const tbody = document.createElement('tbody');
  if (rows.length === 0) {
    const trEmpty = document.createElement('tr');
    const tdEmpty = document.createElement('td');
    tdEmpty.colSpan = columns.length;
    tdEmpty.style.color = 'var(--text-muted)';
    tdEmpty.textContent = '(0 righe restituite)';
    trEmpty.appendChild(tdEmpty);
    tbody.appendChild(trEmpty);
  } else {
    rows.forEach(row => {
      const tr = document.createElement('tr');
      row.forEach((cell, colIdx) => {
        const td = document.createElement('td');
        const colHeader = String(columns[colIdx] || '');
        const isDdlCol = /^(Create\s+(Table|View|Procedure|Function)|SQL(\s+Original\s+Statement)?)$/i.test(colHeader);
        if (cell === null) {
          td.className = 'cell-compact';
          td.innerHTML = '<span class="null-val">NULL</span>';
        } else {
          const strVal = String(cell);
          if (isDdlCol || strVal.includes('\n')) {
            td.className = 'cell-sql-ddl';
          } else if (typeof cell === 'number' || strVal.length <= 26) {
            td.className = 'cell-compact';
          }
          td.textContent = cell;
        }
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
  }

  table.appendChild(tbody);
  scrollArea.appendChild(table);
  wrapper.appendChild(exportBar);
  wrapper.appendChild(scrollArea);
  resultsContainer.appendChild(wrapper);
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// =========================================================================
// 9. EVENT LISTENERS (EDITOR, DB, DATASET, DUMP SQL, TAB)
// =========================================================================
btnRun.addEventListener('click', executeSQL);

sqlInput.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
    e.preventDefault();
    executeSQL();
  }
});

sqlInput.addEventListener('select', updateRunButtonLabel);
sqlInput.addEventListener('keyup', updateRunButtonLabel);
sqlInput.addEventListener('mouseup', updateRunButtonLabel);

document.getElementById('btnClearEditor').addEventListener('click', () => {
  if (sqlInput.value.trim().length > 0) {
    const ok = confirm("Sei sicuro di voler cancellare tutto il codice SQL presente nell'editor?");
    if (!ok) {
      sqlInput.focus();
      return;
    }
  }
  sqlInput.value = '';
  updateRunButtonLabel();
  if (editorEnhancer) {
    editorEnhancer.updateHighlight();
    editorEnhancer.hideAutocomplete();
  }
  sqlInput.focus();
});

document.getElementById('btnClearResults').addEventListener('click', () => {
  switchResultsTab('output');
  resultsContainer.innerHTML = `
    <div class="empty-hint">
      Area risultati pulita. Premi <strong>Esegui SQL</strong> (oppure <code>Ctrl + Invio</code>) per eseguire lo script.
    </div>
  `;
  execTime.textContent = '';
});

const sqlFileInput = document.getElementById('sqlFileInput');
document.getElementById('btnLoadSql').addEventListener('click', () => sqlFileInput.click());

sqlFileInput.addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = function() {
    sqlInput.value = reader.result;
    updateRunButtonLabel();
    if (editorEnhancer) editorEnhancer.updateHighlight();
    switchResultsTab('output');
    resultsContainer.innerHTML = '';
    renderStatusBadge(`Script SQL caricato dal file "${file.name}".`, false);
  };
  reader.readAsText(file, 'UTF-8');
  sqlFileInput.value = '';
});

document.getElementById('btnSaveSql').addEventListener('click', () => {
  const content = sqlInput.value;
  const blob = new Blob([content], { type: 'application/sql;charset=utf-8' });
  triggerDownload(blob, `${activeDbName}_script.sql`);
});

document.getElementById('btnDumpSql').addEventListener('click', generateFullDatabaseDumpSql);

document.getElementById('tabBtnOutput').addEventListener('click', () => switchResultsTab('output'));
document.getElementById('tabBtnEr').addEventListener('click', () => switchResultsTab('er'));

document.getElementById('btnRefreshSchema').addEventListener('click', () => {
  refreshSchemaSidebar();
  renderSchemaDiagram();
});

document.getElementById('btnResetVars').addEventListener('click', () => {
  for (const key in sessionVars) {
    delete sessionVars[key];
  }
  refreshVarsSidebar();
});

dbSelect.addEventListener('change', (e) => {
  activeDbName = e.target.value;
  refreshSchemaSidebar();
  renderSchemaDiagram();
});

datasetSelect.addEventListener('change', (e) => {
  loadDidacticDataset(e.target.value);
});

document.getElementById('btnNewDb').addEventListener('click', () => {
  if (!SQL) return;
  const name = prompt("Nome del nuovo database:", `db_${Object.keys(databases).length + 1}`);
  if (!name || !name.trim()) return;
  const cleanName = name.trim();

  if (databases[cleanName]) {
    alert(`Esiste già un database chiamato "${cleanName}".`);
    return;
  }

  databases[cleanName] = createConfiguredDatabase();
  activeDbName = cleanName;
  syncDbSelector();
  refreshSchemaSidebar();
  renderSchemaDiagram();
  switchResultsTab('output');
  resultsContainer.innerHTML = '';
  renderStatusBadge(`Creato e attivato nuovo database '${cleanName}'.`, false);
});

document.getElementById('btnRenameDb').addEventListener('click', () => {
  const newName = prompt("Nuovo nome per il database attivo:", activeDbName);
  if (!newName || !newName.trim() || newName.trim() === activeDbName) return;
  const cleanName = newName.trim();

  if (databases[cleanName]) {
    alert(`Esiste già un database chiamato "${cleanName}".`);
    return;
  }

  databases[cleanName] = databases[activeDbName];
  delete databases[activeDbName];
  if (schemaLayoutState[activeDbName]) {
    schemaLayoutState[cleanName] = schemaLayoutState[activeDbName];
    delete schemaLayoutState[activeDbName];
  }
  if (routinesEngine) routinesEngine.renameDbStore(activeDbName, cleanName);
  activeDbName = cleanName;
  syncDbSelector();
  refreshSchemaSidebar();
  renderSchemaDiagram();
});

document.getElementById('btnDropDb').addEventListener('click', () => {
  if (Object.keys(databases).length <= 1) {
    alert("Non puoi eliminare l'unico database presente. Crea prima un altro database.");
    return;
  }
  if (!confirm(`Eliminare definitivamente il database "${activeDbName}" dalla memoria?`)) return;

  databases[activeDbName].close();
  delete databases[activeDbName];
  delete schemaLayoutState[activeDbName];
  if (routinesEngine) routinesEngine.deleteDbStore(activeDbName);
  activeDbName = Object.keys(databases)[0];
  syncDbSelector();
  refreshSchemaSidebar();
  renderSchemaDiagram();
  switchResultsTab('output');
  resultsContainer.innerHTML = '';
  renderStatusBadge(`Database eliminato. Attivo ora: '${activeDbName}'.`, false);
});

document.getElementById('btnExportDb').addEventListener('click', () => {
  const dbInstance = getActiveDb();
  if (!dbInstance) return;
  const fileName = /\.(sqlite|sqlite3|db)$/i.test(activeDbName)
    ? activeDbName
    : `${activeDbName}.sqlite`;

  const binaryArray = dbInstance.export();
  const blob = new Blob([binaryArray], { type: 'application/x-sqlite3' });
  triggerDownload(blob, fileName);
});

const fileInput = document.getElementById('fileInput');
document.getElementById('btnImportDb').addEventListener('click', () => fileInput.click());

fileInput.addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = function() {
    const uInt8Array = new Uint8Array(reader.result);
    const dbKey = file.name.replace(/\.(sqlite|sqlite3|db)$/i, '');
    if (databases[dbKey]) databases[dbKey].close();

    databases[dbKey] = createConfiguredDatabase(uInt8Array);
    delete schemaLayoutState[dbKey];
    if (routinesEngine) routinesEngine.deleteDbStore(dbKey);
    activeDbName = dbKey;
    syncDbSelector();
    refreshSchemaSidebar();
    renderSchemaDiagram();
    switchResultsTab('output');
    resultsContainer.innerHTML = '';
    renderStatusBadge(`Database '${dbKey}' importato dal file "${file.name}".`, false);
  };
  reader.readAsArrayBuffer(file);
  fileInput.value = '';
});

// =========================================================================
// 10. GESTIONE TEMA (SISTEMA / CHIARO / SCURO)
// =========================================================================
const THEME_MODES = ['system', 'light', 'dark', 'extradark', 'forest', 'sage', 'amber', 'aqua'];
const THEME_ICONS = {
  system: '🌓',
  light: '☀️',
  dark: '🌙',
  extradark: '🌑',
  forest: '🌲',
  sage: '🌿',
  amber: '🌅',
  aqua: '💧'
};
const THEME_TITLES = {
  system: 'Tema: Sistema (prossimo: Chiaro)',
  light: 'Tema: Chiaro (prossimo: Scuro Blu)',
  dark: 'Tema: Scuro Blu (prossimo: Extra Dark Ossidiana)',
  extradark: 'Tema: Extra Dark Ossidiana (prossimo: Verde Bosco)',
  forest: 'Tema: Verde Bosco (prossimo: Verde Salvia)',
  sage: 'Tema: Verde Salvia (prossimo: Ambra Caldo)',
  amber: 'Tema: Ambra / Terracotta (prossimo: Aqua Leopard)',
  aqua: 'Tema: Aqua Leopard (prossimo: Sistema)'
};

let currentThemeMode = localStorage.getItem('mysql_lab_theme') || 'system';
const systemDarkQuery = window.matchMedia('(prefers-color-scheme: dark)');

function applyTheme(mode) {
  currentThemeMode = THEME_MODES.includes(mode) ? mode : 'system';
  localStorage.setItem('mysql_lab_theme', currentThemeMode);

  const effectiveTheme = currentThemeMode === 'system'
    ? (systemDarkQuery.matches ? 'dark' : 'light')
    : currentThemeMode;

  document.documentElement.setAttribute('data-theme', effectiveTheme);

  const btnTheme = document.getElementById('btnThemeToggle');
  if (btnTheme) {
    btnTheme.textContent = THEME_ICONS[currentThemeMode];
    btnTheme.title = THEME_TITLES[currentThemeMode];
  }
  renderSchemaDiagram();
}

// Gestione Modale Crediti sul badge "Console Pronta"
(function setupAboutModal() {
  const modal = document.getElementById('aboutModal');
  const btnClose = document.getElementById('btnCloseAboutModal');
  const btnOk = document.getElementById('btnOkAboutModal');
  if (!modal || !engineStatus) return;

  const openModal = () => modal.classList.remove('hidden');
  const closeModal = () => modal.classList.add('hidden');

  engineStatus.addEventListener('click', openModal);
  if (btnClose) btnClose.addEventListener('click', closeModal);
  if (btnOk) btnOk.addEventListener('click', closeModal);
  modal.addEventListener('click', (e) => {
    if (e.target === modal) closeModal();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !modal.classList.contains('hidden')) {
      closeModal();
    }
  });
})();

document.getElementById('btnThemeToggle').addEventListener('click', () => {
  const nextIdx = (THEME_MODES.indexOf(currentThemeMode) + 1) % THEME_MODES.length;
  applyTheme(THEME_MODES[nextIdx]);
});

systemDarkQuery.addEventListener('change', () => {
  if (currentThemeMode === 'system') {
    applyTheme('system');
  }
});

applyTheme(currentThemeMode);
// =========================================================================
// 11. PROTEZIONE ANTI-PERDITA LAVORO (CHIUSURA SCHEDA, F5, CTRL+R, CTRL+F5)
// =========================================================================
let isIntentionalDownload = false;

const origTriggerDownload = triggerDownload;
triggerDownload = function(blob, filename) {
  isIntentionalDownload = true;
  origTriggerDownload(blob, filename);
  setTimeout(() => { isIntentionalDownload = false; }, 500);
};

// Gestisce in modo univoco chiusura scheda, F5, Ctrl+R, Ctrl+F5, pulsante Aggiorna e navigazione esterna
window.addEventListener('beforeunload', (e) => {
  if (isIntentionalDownload) return;
  const warningMsg = 'Attenzione: chiudendo o ricaricando la pagina perderai tutti i database in memoria e lo script SQL non salvato.';
  e.preventDefault();
  e.returnValue = warningMsg;
  return warningMsg;
});

// =========================================================================
// 12. SPLITTER RIDIMENSIONABILE LATO DESTRO & SELETTORE PALETTE DIAGRAMMA
// =========================================================================
(function setupRightPaneSplitterAndDiagramThemes() {
  const diagramThemeSelect = document.getElementById('diagramThemeSelect');
  if (diagramThemeSelect) {
    if (DIAGRAM_PALETTES[currentDiagramPaletteKey]) {
      diagramThemeSelect.value = currentDiagramPaletteKey;
    }
    diagramThemeSelect.addEventListener('change', (e) => {
      const chosen = e.target.value;
      if (DIAGRAM_PALETTES[chosen]) {
        currentDiagramPaletteKey = chosen;
        localStorage.setItem('mysql_lab_diagram_palette', chosen);
        renderSchemaDiagram();
      }
    });
  }

  const splitter = document.getElementById('mainSplitter');
  const mainEl = document.querySelector('main');
  const editorSec = document.querySelector('.editor-section');
  if (!splitter || !mainEl || !editorSec) return;

  const STORAGE_KEY = 'mysql_lab_editor_height_pct';
  const savedPct = parseFloat(localStorage.getItem(STORAGE_KEY));
  if (!Number.isNaN(savedPct) && savedPct >= 15 && savedPct <= 85) {
    editorSec.style.height = `${savedPct}%`;
  }

  let isDragging = false;

  splitter.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    isDragging = true;
    splitter.classList.add('dragging');
    document.body.style.cursor = 'row-resize';
    document.body.style.userSelect = 'none';
  });

  window.addEventListener('mousemove', (e) => {
    if (!isDragging) return;
    const mainRect = mainEl.getBoundingClientRect();
    const splitterH = splitter.offsetHeight || 7;
    const minPaneH = 130;
    const maxEditorH = mainRect.height - splitterH - minPaneH;
    const rawH = e.clientY - mainRect.top;
    const clampedH = Math.max(minPaneH, Math.min(maxEditorH, rawH));
    const pct = +((clampedH / mainRect.height) * 100).toFixed(2);
    editorSec.style.height = `${pct}%`;
  });

  window.addEventListener('mouseup', () => {
    if (!isDragging) return;
    isDragging = false;
    splitter.classList.remove('dragging');
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
    const mainRect = mainEl.getBoundingClientRect();
    if (mainRect.height > 0) {
      const pct = +((editorSec.getBoundingClientRect().height / mainRect.height) * 100).toFixed(2);
      localStorage.setItem(STORAGE_KEY, String(pct));
    }
  });

  splitter.addEventListener('dblclick', () => {
    editorSec.style.height = '45%';
    localStorage.setItem(STORAGE_KEY, '45');
  });
})();

// =========================================================================
// 13. ESECUZIONE DML CON TRIGGER PROCEDURALI MYSQL (BEFORE/AFTER, NEW/OLD)
// =========================================================================
function executeDmlWithProceduralTriggers(dbInstance, finalSql, commandKeyword, executedCount, cleanStmt, opts = {}) {
  const silent = Boolean(opts.silent);
  let startedLocalTx = false;
  const beginTx = () => {
    if (opts.insideTransaction) return;
    try {
      dbInstance.run('BEGIN TRANSACTION;');
      startedLocalTx = true;
    } catch (e) {
      if (!/cannot start a transaction within a transaction/i.test(String(e && e.message))) {
        throw e;
      }
      startedLocalTx = false;
    }
  };
  const commitTx = () => {
    if (startedLocalTx) {
      dbInstance.run('COMMIT;');
      startedLocalTx = false;
    }
  };
  const rollbackTx = () => {
    if (startedLocalTx) {
      try { dbInstance.run('ROLLBACK;'); } catch (_) {}
      startedLocalTx = false;
    }
  };
  let tableName = null;
  if (commandKeyword === 'INSERT') {
    const m = finalSql.match(/^INSERT\s+(?:OR\s+IGNORE\s+|OR\s+REPLACE\s+)?INTO\s+[`"']?([a-zA-Z0-9_.-]+)[`"']?/i);
    if (m) tableName = m[1];
  } else if (commandKeyword === 'UPDATE') {
    const m = finalSql.match(/^UPDATE\s+(?:OR\s+IGNORE\s+|OR\s+REPLACE\s+)?[`"']?([a-zA-Z0-9_.-]+)[`"']?/i);
    if (m) tableName = m[1];
  } else if (commandKeyword === 'DELETE') {
    const m = finalSql.match(/^DELETE\s+FROM\s+[`"']?([a-zA-Z0-9_.-]+)[`"']?/i);
    if (m) tableName = m[1];
  }

/* [PATCH: MYSQL_CASCADE_DELETE_TRIGGERS_V1] */
  const hasCascadeDeleteTriggers = (rootTbl, visited = new Set()) => {
    const key = String(rootTbl || '').toLowerCase();
    if (!key || visited.has(key)) return false;
    visited.add(key);
    if (routinesEngine.hasTriggersForTable(rootTbl, null, 'DELETE')) return true;
    const allTbls = dbInstance.exec("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%';");
    if (!allTbls.length) return false;
    for (const [childTbl] of allTbls[0].values) {
      const fkRes = dbInstance.exec(`PRAGMA foreign_key_list("${childTbl}");`);
      if (fkRes.length) {
        for (const fk of fkRes[0].values) {
          if (String(fk[2]).toLowerCase() === key && String(fk[6]).toUpperCase() === 'CASCADE') {
            if (hasCascadeDeleteTriggers(childTbl, visited)) return true;
          }
        }
      }
    }
    return false;
  };

  const canHandleDml = tableName && (
    routinesEngine.hasTriggersForTable(tableName, null, commandKeyword) ||
    (commandKeyword === 'DELETE' && hasCascadeDeleteTriggers(tableName))
  );
  if (!canHandleDml) {
    return false;
  }

  const colsRes = dbInstance.exec(`PRAGMA table_info("${tableName}");`);
  if (!colsRes.length || colsRes[0].values.length === 0) return false;
  const colNames = colsRes[0].values.map(c => c[1]);

  if (commandKeyword === 'INSERT') {
    // Esegue in una transazione controllata per intercettare le righe appena inserite
    const maxRowIdRes = dbInstance.exec(`SELECT COALESCE(MAX(rowid), 0) FROM "${tableName}";`);
    const prevMaxRowId = maxRowIdRes.length ? Number(maxRowIdRes[0].values[0][0]) : 0;

    beginTx();
    try {
      dbInstance.run(finalSql);
      const insertedRes = dbInstance.exec(`SELECT rowid, * FROM "${tableName}" WHERE rowid > ${prevMaxRowId} ORDER BY rowid;`);
      const insertedRows = insertedRes.length ? insertedRes[0].values : [];

      triggerInsertDepth++;
      try {
        for (const r of insertedRows) {
          const rid = r[0];
          const newObj = {};
          colNames.forEach((cn, idx) => { newObj[cn] = r[idx + 1]; });

          const modifiedNew = routinesEngine.fireTriggers(tableName, 'BEFORE', 'INSERT', null, newObj);
          if (modifiedNew) {
            const setPairs = colNames.map(cn => `"${cn}" = ${toSqlLiteral(modifiedNew[cn])}`).join(', ');
            dbInstance.run(`UPDATE "${tableName}" SET ${setPairs} WHERE rowid = ${rid};`);
          }
          const finalRowRes = dbInstance.exec(`SELECT * FROM "${tableName}" WHERE rowid = ${rid};`);
          const afterObj = {};
          if (finalRowRes.length && finalRowRes[0].values.length) {
            colNames.forEach((cn, idx) => { afterObj[cn] = finalRowRes[0].values[0][idx]; });
          }
          routinesEngine.fireTriggers(tableName, 'AFTER', 'INSERT', null, afterObj);
        }
      } finally {
        triggerInsertDepth = Math.max(0, triggerInsertDepth - 1);
      }

      // Se era un INSERT ... ON CONFLICT ... DO UPDATE e non sono state inserite nuove righe,
      // identifica la riga aggiornata tramite la chiave di conflitto e attiva i trigger UPDATE
      let updatedViaUpsertCount = 0;
      if (insertedRows.length === 0 && /\bON\s+CONFLICT\b[\s\S]*\bDO\s+UPDATE\b/i.test(finalSql) &&
          routinesEngine.hasTriggersForTable(tableName, null, 'UPDATE')) {
        const conflictCols = getConflictTargetColumns(dbInstance, tableName);
        if (conflictCols.length > 0) {
          const allRowsRes = dbInstance.exec(`SELECT rowid, * FROM "${tableName}";`);
          if (allRowsRes.length && allRowsRes[0].values.length) {
            // Cerca righe i cui valori chiave compaiono nello statement INSERT
            for (const r of allRowsRes[0].values) {
              const rid = r[0];
              const rowObj = {};
              colNames.forEach((cn, idx) => { rowObj[cn] = r[idx + 1]; });
              const pkColClean = conflictCols[0].replace(/"/g, '');
              const pkVal = rowObj[pkColClean];
              if (pkVal !== null && pkVal !== undefined && finalSql.includes(String(pkVal))) {
                const modifiedNew = routinesEngine.fireTriggers(tableName, 'BEFORE', 'UPDATE', rowObj, { ...rowObj });
                if (modifiedNew) {
                  const setPairs = colNames.map(cn => `"${cn}" = ${toSqlLiteral(modifiedNew[cn])}`).join(', ');
                  dbInstance.run(`UPDATE "${tableName}" SET ${setPairs} WHERE rowid = ${rid};`);
                }
                const finalRes = dbInstance.exec(`SELECT * FROM "${tableName}" WHERE rowid = ${rid};`);
                const finalObj = {};
                if (finalRes.length && finalRes[0].values.length) {
                  colNames.forEach((cn, idx) => { finalObj[cn] = finalRes[0].values[0][idx]; });
                }
                routinesEngine.fireTriggers(tableName, 'AFTER', 'UPDATE', rowObj, finalObj);
                updatedViaUpsertCount++;
              }
            }
          }
        }
      }

      if (insertedRows.length > 0 && tableHasAutoIncrement(dbInstance, tableName)) {
        const firstInsertedId = Number(insertedRows[0][0]) || 0;
        if (firstInsertedId > 0 && triggerInsertDepth === 0) {
          setLastInsertIdForDb(firstInsertedId);
        }
      }

      commitTx();
      const totalAffected = insertedRows.length + updatedViaUpsertCount;
      if (!silent) renderStatusBadge(
        `Comando #${executedCount} (INSERT su '${activeDbName}'): eseguito con trigger. Righe interessate: ${totalAffected}.`,
        false,
        cleanStmt
      );
      return true;
    } catch (err) {
      rollbackTx();
      throw err;
    }
  }

  if (commandKeyword === 'UPDATE') {
    const aliasMatch = finalSql.match(/^UPDATE\s+(?:OR\s+IGNORE\s+|OR\s+REPLACE\s+)?[`"']?[a-zA-Z0-9_.-]+[`"']?(?:\s+AS\s+([`"']?[a-zA-Z0-9_]+[`"']?))?/i);
    const tblAlias = aliasMatch && aliasMatch[1] ? aliasMatch[1] : null;
    const fromJoinMatch = finalSql.match(/\bFROM\b([\s\S]+)$/i);
    let scanQuery = '';
    if (fromJoinMatch && tblAlias) {
      scanQuery = `SELECT DISTINCT ${tblAlias}.rowid, ${tblAlias}.* FROM "${tableName}" AS ${tblAlias}, ${fromJoinMatch[1]};`;
    } else {
      const whereMatch = finalSql.match(/\bWHERE\b([\s\S]+)$/i);
      const whereClause = whereMatch ? `WHERE ${whereMatch[1]}` : '';
      scanQuery = `SELECT rowid, * FROM "${tableName}" ${whereClause};`;
    }
    const beforeRes = dbInstance.exec(scanQuery);
    const beforeRows = beforeRes.length ? beforeRes[0].values : [];

    const oldByRowId = {};
    beforeRows.forEach(r => {
      const obj = {};
      colNames.forEach((cn, idx) => { obj[cn] = r[idx + 1]; });
      oldByRowId[r[0]] = obj;
    });

    beginTx();
    try {
      dbInstance.run(finalSql);
      for (const r of beforeRows) {
        const rid = r[0];
        const oldObj = oldByRowId[rid];
        const afterRes = dbInstance.exec(`SELECT * FROM "${tableName}" WHERE rowid = ${rid};`);
        if (!afterRes.length || !afterRes[0].values.length) continue;

        const newObj = {};
        colNames.forEach((cn, idx) => { newObj[cn] = afterRes[0].values[0][idx]; });

        const modifiedNew = routinesEngine.fireTriggers(tableName, 'BEFORE', 'UPDATE', oldObj, newObj);
        if (modifiedNew) {
          const setPairs = colNames.map(cn => `"${cn}" = ${toSqlLiteral(modifiedNew[cn])}`).join(', ');
          dbInstance.run(`UPDATE "${tableName}" SET ${setPairs} WHERE rowid = ${rid};`);
        }
        const finalRes = dbInstance.exec(`SELECT * FROM "${tableName}" WHERE rowid = ${rid};`);
        const finalObj = {};
        if (finalRes.length && finalRes[0].values.length) {
          colNames.forEach((cn, idx) => { finalObj[cn] = finalRes[0].values[0][idx]; });
        }
        routinesEngine.fireTriggers(tableName, 'AFTER', 'UPDATE', oldObj, finalObj);
      }

      commitTx();
      if (!silent) renderStatusBadge(
        `Comando #${executedCount} (UPDATE su '${activeDbName}'): eseguito con trigger. Righe interessate: ${beforeRows.length}.`,
        false,
        cleanStmt
      );
      return true;
    } catch (err) {
      rollbackTx();
      throw err;
    }
  }

  if (commandKeyword === 'DELETE') {
    const collectCascadeDeletes = (tbl, whereSql, outList, visited = new Set()) => {
      const cInfo = dbInstance.exec(`PRAGMA table_info("${tbl}");`);
      if (!cInfo.length || !cInfo[0].values.length) return;
      const tCols = cInfo[0].values.map(c => c[1]);
      const rowsRes = dbInstance.exec(`SELECT rowid, * FROM "${tbl}" ${whereSql};`);
      const rows = rowsRes.length ? rowsRes[0].values : [];
      if (!rows.length) return;

      const rowObjs = rows.map(r => {
        const obj = {};
        tCols.forEach((cn, idx) => { obj[cn] = r[idx + 1]; });
        return obj;
      });
      outList.push({ table: tbl, rows: rowObjs });

      const allTbls = dbInstance.exec("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%';");
      if (!allTbls.length) return;
      for (const [childTbl] of allTbls[0].values) {
        const fkRes = dbInstance.exec(`PRAGMA foreign_key_list("${childTbl}");`);
        if (!fkRes.length) continue;
        for (const fk of fkRes[0].values) {
          if (String(fk[2]).toLowerCase() === tbl.toLowerCase() && String(fk[6]).toUpperCase() === 'CASCADE') {
            const childCol = fk[3];
            const parentCol = fk[4];
            const parentKey = tCols.find(c => c.toLowerCase() === String(parentCol).toLowerCase()) || parentCol;
            const vals = rowObjs
              .map(o => o[parentKey])
              .filter(v => v !== null && v !== undefined)
              .map(v => toSqlLiteral(v));
            const branchKey = `${tbl.toLowerCase()}->${childTbl.toLowerCase()}.${childCol.toLowerCase()}`;
            if (vals.length > 0 && !visited.has(branchKey)) {
              visited.add(branchKey);
              collectCascadeDeletes(childTbl, `WHERE "${childCol}" IN (${vals.join(', ')})`, outList, visited);
            }
          }
        }
      }
    };

    const whereMatch = finalSql.match(/\bWHERE\b([\s\S]+)$/i);
    const whereClause = whereMatch ? `WHERE ${whereMatch[1]}` : '';
    const cascadePlan = [];
    collectCascadeDeletes(tableName, whereClause, cascadePlan);
    const directCount = cascadePlan.length > 0 ? cascadePlan[0].rows.length : 0;

    beginTx();
    try {
      for (const step of cascadePlan) {
        for (const oldObj of step.rows) {
          routinesEngine.fireTriggers(step.table, 'BEFORE', 'DELETE', oldObj, null);
        }
      }
      dbInstance.run(finalSql);
      for (let sIdx = cascadePlan.length - 1; sIdx >= 0; sIdx--) {
        const step = cascadePlan[sIdx];
        for (const oldObj of step.rows) {
          routinesEngine.fireTriggers(step.table, 'AFTER', 'DELETE', oldObj, null);
        }
      }
      commitTx();
      if (!silent) renderStatusBadge(
        `Comando #${executedCount} (DELETE su '${activeDbName}'): eseguito con trigger. Righe interessate: ${directCount}.`,
        false,
        cleanStmt
      );
      return true;
    } catch (err) {
      rollbackTx();
      throw err;
    }
  }

  return false;
}

// =========================================================================
// 14. CRONOLOGIA QUERY (LOCALSTORAGE)
// =========================================================================
const QUERY_HISTORY_KEY = 'mysql_lab_query_history_v1';
const MAX_HISTORY_ITEMS = 40;

function loadQueryHistory() {
  try {
    const raw = localStorage.getItem(QUERY_HISTORY_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch (_) {
    return [];
  }
}

function renderQueryHistoryDropdown() {
  const sel = document.getElementById('queryHistorySelect');
  if (!sel) return;
  const items = loadQueryHistory();
  sel.innerHTML = `<option value="">Cronologia (${items.length})</option>`;
  items.forEach((item, idx) => {
    const opt = document.createElement('option');
    opt.value = String(idx);
    const compact = item.sql.replace(/\s+/g, ' ').trim().slice(0, 44);
    opt.textContent = `[${item.time}] (${item.db}) ${compact}${item.sql.length > 44 ? '…' : ''}`;
    opt.title = item.sql;
    sel.appendChild(opt);
  });
}

function recordQueryInHistory(sqlText) {
  const trimmed = String(sqlText || '').trim();
  if (!trimmed) return;
  const items = loadQueryHistory();
  if (items.length > 0 && items[0].sql === trimmed && items[0].db === activeDbName) {
    return;
  }
  const nowStr = new Date().toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  items.unshift({ time: nowStr, db: activeDbName, sql: trimmed });
  if (items.length > MAX_HISTORY_ITEMS) items.length = MAX_HISTORY_ITEMS;
  try {
    localStorage.setItem(QUERY_HISTORY_KEY, JSON.stringify(items));
  } catch (_) {}
  renderQueryHistoryDropdown();
}

(function setupQueryHistory() {
  renderQueryHistoryDropdown();
  const sel = document.getElementById('queryHistorySelect');
  if (!sel) return;
  sel.addEventListener('change', (e) => {
    const idx = parseInt(e.target.value, 10);
    if (Number.isNaN(idx)) return;
    const items = loadQueryHistory();
    if (items[idx]) {
      sqlInput.value = items[idx].sql;
      updateRunButtonLabel();
      if (editorEnhancer) editorEnhancer.updateHighlight();
      sqlInput.focus();
    }
    sel.value = '';
  });
})();

// =========================================================================
// 15. PERSISTENZA SESSIONE OPZIONALE NEL BROWSER (INDEXEDDB)
// =========================================================================
function openSessionIndexedDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('MySqlLabConsoleDB', 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('sessions')) {
        db.createObjectStore('sessions');
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function saveBrowserSessionSnapshot() {
  const idb = await openSessionIndexedDb();
  const dbBinaries = {};
  for (const [name, instance] of Object.entries(databases)) {
    dbBinaries[name] = Array.from(instance.export());
  }

  const payload = {
    savedAt: new Date().toLocaleString('it-IT'),
    activeDbName,
    dbBinaries,
    sessionVars: { ...sessionVars },
    schemaLayoutState: JSON.parse(JSON.stringify(schemaLayoutState)),
    routinesStore: routinesEngine ? routinesEngine.exportAllStores() : {},
    editorSql: sqlInput.value
  };

  return new Promise((resolve, reject) => {
    const tx = idb.transaction('sessions', 'readwrite');
    tx.objectStore('sessions').put(payload, 'latest_session');
    tx.oncomplete = () => resolve(payload.savedAt);
    tx.onerror = () => reject(tx.error);
  });
}

async function restoreBrowserSessionSnapshot() {
  const idb = await openSessionIndexedDb();
  const payload = await new Promise((resolve, reject) => {
    const tx = idb.transaction('sessions', 'readonly');
    const req = tx.objectStore('sessions').get('latest_session');
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });

  if (!payload || !payload.dbBinaries) {
    alert('Nessuna sessione salvata trovata nel browser.');
    return;
  }

  if (!confirm(`Ripristinare la sessione salvata il ${payload.savedAt}? I database correnti in memoria verranno sostituiti.`)) {
    return;
  }

  Object.values(databases).forEach(inst => {
    try { inst.close(); } catch (_) {}
  });
  for (const k of Object.keys(databases)) delete databases[k];
  for (const k of Object.keys(sessionVars)) delete sessionVars[k];
  for (const k of Object.keys(schemaLayoutState)) delete schemaLayoutState[k];

  for (const [dbName, byteArr] of Object.entries(payload.dbBinaries)) {
    databases[dbName] = createConfiguredDatabase(new Uint8Array(byteArr));
  }

  Object.assign(sessionVars, payload.sessionVars || {});
  Object.assign(schemaLayoutState, payload.schemaLayoutState || {});

  activeDbName = databases[payload.activeDbName] ? payload.activeDbName : Object.keys(databases)[0];
  if (routinesEngine && payload.routinesStore) {
    routinesEngine.importAllStores(payload.routinesStore);
  }

  if (typeof payload.editorSql === 'string') {
    sqlInput.value = payload.editorSql;
    updateRunButtonLabel();
    if (editorEnhancer) editorEnhancer.updateHighlight();
  }

  syncDbSelector();
  refreshSchemaSidebar();
  refreshVarsSidebar();
  renderSchemaDiagram();
  switchResultsTab('output');
  resultsContainer.innerHTML = '';
  renderStatusBadge(`Sessione del ${payload.savedAt} ripristinata con successo (${Object.keys(databases).length} database).`, false);
}

(function setupSessionPersistenceButtons() {
  const btnSave = document.getElementById('btnSaveSession');
  const btnRestore = document.getElementById('btnRestoreSession');

  if (btnSave) {
    btnSave.addEventListener('click', async () => {
      try {
        const savedAt = await saveBrowserSessionSnapshot();
        switchResultsTab('output');
        renderStatusBadge(`Sessione salvata localmente nel browser (${savedAt}).`, false);
      } catch (err) {
        alert(`Errore durante il salvataggio della sessione: ${err.message}`);
      }
    });
  }

  if (btnRestore) {
    btnRestore.addEventListener('click', async () => {
      try {
        await restoreBrowserSessionSnapshot();
      } catch (err) {
        alert(`Errore durante il ripristino della sessione: ${err.message}`);
      }
    });
  }
})();

// =========================================================================
// 16. SIDEBAR RIDIMENSIONABILE E COLLASSABILE / ESPANDIBILE
// =========================================================================
(function setupCollapsibleResizableSidebar() {
  const sidebar = document.getElementById('leftSidebar');
  const splitter = document.getElementById('sidebarSplitter');
  const toggleBtn = document.getElementById('btnToggleSidebar');
  if (!sidebar || !splitter || !toggleBtn) return;

  const WIDTH_KEY = 'mysql_lab_sidebar_width_px';
  const COLLAPSED_KEY = 'mysql_lab_sidebar_collapsed';
  const DEFAULT_WIDTH = 315;
  const MIN_WIDTH = 200;
  const MAX_WIDTH = 560;

  let savedWidth = parseInt(localStorage.getItem(WIDTH_KEY), 10);
  if (Number.isNaN(savedWidth) || savedWidth < MIN_WIDTH || savedWidth > MAX_WIDTH) {
    savedWidth = DEFAULT_WIDTH;
  }
  function updateSidebarWidthClass(w) {
    sidebar.classList.toggle('is-narrow', w < 265);
  }

  sidebar.style.width = `${savedWidth}px`;
  updateSidebarWidthClass(savedWidth);

  function applyCollapsedState(isCollapsed) {
    sidebar.classList.toggle('collapsed', isCollapsed);
    splitter.classList.toggle('sidebar-is-collapsed', isCollapsed);
    toggleBtn.textContent = isCollapsed ? '▶' : '◀';
    toggleBtn.title = isCollapsed ? 'Espandi barra laterale' : 'Collassa barra laterale';
    localStorage.setItem(COLLAPSED_KEY, isCollapsed ? '1' : '0');
  }

  const initiallyCollapsed = localStorage.getItem(COLLAPSED_KEY) === '1';
  applyCollapsedState(initiallyCollapsed);

  // Maniglia centrale sensibile al click per collassare/espandere
  toggleBtn.addEventListener('mousedown', (e) => {
    e.stopPropagation(); // Impedisce di avviare il drag del bordo quando si clicca la maniglia
  });

  toggleBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const currentlyCollapsed = sidebar.classList.contains('collapsed');
    if (currentlyCollapsed) {
      sidebar.style.width = `${savedWidth}px`;
      applyCollapsedState(false);
    } else {
      applyCollapsedState(true);
    }
  });

  // Ridimensionamento lungo tutta la lunghezza del bordo
  let isResizing = false;

  splitter.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    if (sidebar.classList.contains('collapsed')) return;
    e.preventDefault();
    isResizing = true;
    splitter.classList.add('dragging');
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
  });

  window.addEventListener('mousemove', (e) => {
    if (!isResizing) return;
    const workspaceLeft = sidebar.parentElement.getBoundingClientRect().left;
    const rawW = e.clientX - workspaceLeft;
    const clampedW = Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, rawW));
    savedWidth = Math.round(clampedW);
    sidebar.style.width = `${savedWidth}px`;
    updateSidebarWidthClass(savedWidth);
  });

  window.addEventListener('mouseup', () => {
    if (!isResizing) return;
    isResizing = false;
    splitter.classList.remove('dragging');
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
    localStorage.setItem(WIDTH_KEY, String(savedWidth));
  });

  splitter.addEventListener('dblclick', (e) => {
    if (e.target === toggleBtn) return;
    savedWidth = DEFAULT_WIDTH;
    sidebar.style.width = `${DEFAULT_WIDTH}px`;
    updateSidebarWidthClass(DEFAULT_WIDTH);
    applyCollapsedState(false);
    localStorage.setItem(WIDTH_KEY, String(DEFAULT_WIDTH));
  });
})();

// =========================================================================
// 17. ISPEZIONE RAPIDA DDL DA SIDEBAR (SHOW CREATE TABLE/VIEW/PROC/FUNC/TRIG)
// =========================================================================
function showObjectCreateSql(dbName, objType, objName) {
  if (databases[dbName] && activeDbName !== dbName) {
    activeDbName = dbName;
    syncDbSelector();
    refreshSchemaSidebar();
    renderSchemaDiagram();
  }

  const cmd = `SHOW CREATE ${objType.toUpperCase()} ${objName};`;
  switchResultsTab('output');
  resultsContainer.innerHTML = '';

  try {
    if (routinesEngine && routinesEngine.tryHandleStatement(cmd.replace(/;$/, ''), 1)) {
      return;
    }
    const dbInstance = getActiveDb();
    const kind = objType.toUpperCase();
    const sqliteType = kind === 'VIEW' ? 'view' : 'table';
    const res = dbInstance.exec(`SELECT name, sql FROM sqlite_master WHERE type='${sqliteType}' AND name='${objName}';`);
    if (!res.length || res[0].values.length === 0) {
      throw new Error(`${kind} '${dbName}.${objName}' doesn't exist`);
    }
    renderStatusBadge(`SHOW CREATE ${kind} ${objName} (DB: ${dbName})`, false, cmd);
    renderResultTable([kind === 'VIEW' ? 'View' : 'Table', `Create ${kind.charAt(0) + kind.slice(1).toLowerCase()}`], res[0].values);
  } catch (err) {
    renderStatusBadge(`Errore SQL: ${err.message}`, true, cmd);
  }
}

window.addEventListener('DOMContentLoaded', initDatabase);

(function setupInfoModal() {
  const statusBtn = document.getElementById('engineStatus');
  const backdrop = document.getElementById('infoModalBackdrop');
  const closeTopBtn = document.getElementById('btnCloseInfoModal');
  const closeOkBtn = document.getElementById('btnModalOk');
  const summaryBanner = document.getElementById('modalEngineSummary');

  if (!statusBtn || !backdrop) return;

  function openModal() {
    if (summaryBanner) {
      const dbCount = typeof databases !== 'undefined' && databases ? Object.keys(databases).length : 0;
      const isErr = statusBtn.classList.contains('error');
      summaryBanner.textContent = isErr
        ? `⚠️ ${statusBtn.title}`
        : `🟢 Motore SQLite/ASM locale attivo (${dbCount} database in memoria, DB attivo: '${typeof activeDbName !== 'undefined' && activeDbName ? activeDbName : '-'}') — Modalità Offline.`;
    }
    backdrop.classList.remove('hidden');
  }

  function closeModal() {
    backdrop.classList.add('hidden');
  }

  statusBtn.addEventListener('click', openModal);
  if (closeTopBtn) closeTopBtn.addEventListener('click', closeModal);
  if (closeOkBtn) closeOkBtn.addEventListener('click', closeModal);

  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) closeModal();
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !backdrop.classList.contains('hidden')) {
      closeModal();
    }
  });
})();
