// =========================================================================
// MOTORE PROCEDURALE MYSQL (DELIMITER, PROCEDURE, FUNCTION/UDF, TRIGGER)
// =========================================================================

class MySqlRoutinesEngine {
  constructor(context) {
    // context fornisce:
    // - getActiveDb(), getActiveDbName(), sessionVars
    // - normalizeSql(sql), splitTopLevelCommas(str), toSqlLiteral(val)
    // - renderStatusBadge(msg, isError), renderResultTable(cols, rows)
    this.ctx = context;
    // Registro per database: { dbName: { procedures: {}, functions: {} } }
    this.store = {};
  }

  getDbStore(dbName = this.ctx.getActiveDbName()) {
    if (!this.store[dbName]) {
      this.store[dbName] = {
        procedures: {},
        functions: {},
        triggers: {}
      };
    }
    if (!this.store[dbName].triggers) {
      this.store[dbName].triggers = {};
    }
    return this.store[dbName];
  }

  exportAllStores() {
    const out = {};
    for (const [dbName, st] of Object.entries(this.store)) {
      out[dbName] = {
        procedures: Object.values(st.procedures || {}).map(p => p.rawSql),
        functions: Object.values(st.functions || {}).map(f => f.rawSql),
        triggers: Object.values(st.triggers || {}).map(t => t.rawSql)
      };
    }
    return out;
  }

  importAllStores(serializedStores) {
    this.store = {};
    if (!serializedStores || typeof serializedStores !== 'object') return;
    const prevDb = this.ctx.getActiveDbName();
    for (const [dbName, data] of Object.entries(serializedStores)) {
      this.getDbStore(dbName);
      if (this.ctx.setActiveDbName) this.ctx.setActiveDbName(dbName);
      (data.functions || []).forEach(sql => {
        try { this._handleCreateFunction(sql, 0, true); } catch (_) {}
      });
      (data.procedures || []).forEach(sql => {
        try { this._handleCreateProcedure(sql, 0, true); } catch (_) {}
      });
      (data.triggers || []).forEach(sql => {
        try { this._handleCreateTrigger(sql, 0, true); } catch (_) {}
      });
    }
    if (this.ctx.setActiveDbName && prevDb) this.ctx.setActiveDbName(prevDb);
  }

  renameDbStore(oldName, newName) {
    if (this.store[oldName]) {
      this.store[newName] = this.store[oldName];
      delete this.store[oldName];
    }
  }

  deleteDbStore(dbName) {
    delete this.store[dbName];
  }

  // Re-registra le UDF JS su un'istanza SQLite (es. dopo ricostruzione tabella)
  rebindFunctionsOnDb(dbName = this.ctx.getActiveDbName()) {
    const db = this.ctx.getActiveDb();
    const dbStore = this.getDbStore(dbName);
    if (!db || !dbStore) return;

    Object.values(dbStore.functions).forEach(fnDef => {
      this._registerSqliteFunction(db, dbName, fnDef);
    });
  }

  // =======================================================================
  // 1. SPLITTER STATEMENT CON SUPPORTO A "DELIMITER" E BLOCCHI BEGIN..END
  // =======================================================================
  splitScriptWithDelimiters(rawSql) {
    const statements = [];
    let delimiter = ';';
    let current = '';
    let inSingle = false;
    let inDouble = false;
    let inBacktick = false;
    let inLineComment = false;
    let inBlockComment = false;
    let i = 0;

    while (i < rawSql.length) {
      const ch = rawSql[i];
      const next = rawSql[i + 1] || '';
      const prev = i > 0 ? rawSql[i - 1] : '';

      // Gestione commenti
      if (!inSingle && !inDouble && !inBacktick) {
        if (!inLineComment && !inBlockComment && ch === '-' && next === '-') {
          inLineComment = true;
        } else if (inLineComment && ch === '\n') {
          inLineComment = false;
        } else if (!inLineComment && !inBlockComment && ch === '/' && next === '*') {
          inBlockComment = true;
          current += '/*';
          i += 2;
          continue;
        } else if (inBlockComment && ch === '*' && next === '/') {
          inBlockComment = false;
          current += '*/';
          i += 2;
          continue;
        }
      }

      if (inLineComment || inBlockComment) {
        current += ch;
        i++;
        continue;
      }

      // Gestione apici
      if (ch === "'" && !inDouble && !inBacktick && prev !== '\\') inSingle = !inSingle;
      if (ch === '"' && !inSingle && !inBacktick && prev !== '\\') inDouble = !inDouble;
      if (ch === '`' && !inSingle && !inDouble) inBacktick = !inBacktick;

      // Direttiva DELIMITER ad inizio riga o inizio comando (anche dopo righe di commento)
      if (!inSingle && !inDouble && !inBacktick) {
        const withoutComments = current
          .replace(/\/\*[\s\S]*?\*\//g, '')
          .replace(/--[^\r\n]*/g, '')
          .trim();
        if (withoutComments === '') {
          const rest = rawSql.slice(i);
          const delimMatch = rest.match(/^DELIMITER\s+(\S+)[ \t]*(?:\r?\n|$)/i);
          if (delimMatch) {
            delimiter = delimMatch[1];
            current = '';
            i += delimMatch[0].length;
            continue;
          }
        }
      }

      // Verifica fine statement con il delimitatore attivo
      if (!inSingle && !inDouble && !inBacktick && rawSql.startsWith(delimiter, i)) {
        const trimmed = current.trim();
        if (trimmed) {
          statements.push(trimmed);
        }
        current = '';
        i += delimiter.length;
        continue;
      }

      current += ch;
      i++;
    }

    if (current.trim()) {
      statements.push(current.trim());
    }
    return statements;
  }

  // =======================================================================
  // 2. INTERCETTAZIONE COMANDI PROCEDURALI E DI ISPEZIONE ROUTINE
  // =======================================================================
  tryHandleStatement(cleanStmt, executedCount) {
    const dbName = this.ctx.getActiveDbName();
    const dbInstance = this.ctx.getActiveDb();
    const dbStore = this.getDbStore(dbName);

    // SHOW PROCEDURE STATUS / SHOW FUNCTION STATUS / SHOW TRIGGERS
    if (/^SHOW\s+PROCEDURE\s+STATUS\b/i.test(cleanStmt)) {
      const rows = Object.values(dbStore.procedures).map(p => [
        dbName,
        p.name,
        'PROCEDURE',
        p.params.map(pr => `${pr.mode} ${pr.name} ${pr.type}`).join(', ')
      ]);
      this.ctx.renderStatusBadge(`Query #${executedCount} (SHOW PROCEDURE STATUS): ${rows.length} procedure.`, false, cleanStmt);
      this.ctx.renderResultTable(['Db', 'Name', 'Type', 'Parameters'], rows);
      return true;
    }

    if (/^SHOW\s+FUNCTION\s+STATUS\b/i.test(cleanStmt)) {
      const rows = Object.values(dbStore.functions).map(f => [
        dbName,
        f.name,
        'FUNCTION',
        f.returnType
      ]);
      this.ctx.renderStatusBadge(`Query #${executedCount} (SHOW FUNCTION STATUS): ${rows.length} funzioni.`, false, cleanStmt);
      this.ctx.renderResultTable(['Db', 'Name', 'Type', 'Returns'], rows);
      return true;
    }

    if (/^SHOW\s+TRIGGERS\b/i.test(cleanStmt)) {
      const res = this._execSafeSql(dbInstance, `SELECT name, tbl_name, sql FROM sqlite_master WHERE type = 'trigger' ORDER BY name;`, null);
      const nativeRows = res.length ? res[0].values : [];
      const procTrigs = Object.values(dbStore.triggers || {}).map(t => [t.name, t.tableName, `${t.timing} ${t.event}`, t.rawSql]);
      const rows = [
        ...procTrigs,
        ...nativeRows.filter(r => !dbStore.triggers[String(r[0]).toLowerCase()]).map(r => [r[0], r[1], 'SQLITE_NATIVE', r[2]])
      ];
      this.ctx.renderStatusBadge(`Query #${executedCount} (SHOW TRIGGERS): ${rows.length} trigger.`, false, cleanStmt);
      this.ctx.renderResultTable(['Trigger', 'Table', 'Timing/Event', 'SQL'], rows);
      return true;
    }

    const showCreateProcMatch = cleanStmt.match(/^SHOW\s+(?:CREATE\s+)?PROCEDURE\s+[`"']?([a-zA-Z0-9_]+)[`"']?$/i);
    if (showCreateProcMatch) {
      const name = showCreateProcMatch[1];
      const proc = dbStore.procedures[name.toLowerCase()];
      if (!proc) {
        throw new Error(`PROCEDURE ${name} does not exist`);
      }
      this.ctx.renderStatusBadge(`Query #${executedCount} (SHOW CREATE PROCEDURE ${proc.name})`, false, cleanStmt);
      this.ctx.renderResultTable(['Procedure', 'Create Procedure'], [[proc.name, proc.rawSql]]);
      return true;
    }

    const showCreateFuncMatch = cleanStmt.match(/^SHOW\s+(?:CREATE\s+)?FUNCTION\s+[`"']?([a-zA-Z0-9_]+)[`"']?$/i);
    if (showCreateFuncMatch) {
      const name = showCreateFuncMatch[1];
      const fn = dbStore.functions[name.toLowerCase()];
      if (!fn) {
        throw new Error(`FUNCTION ${name} does not exist`);
      }
      this.ctx.renderStatusBadge(`Query #${executedCount} (SHOW CREATE FUNCTION ${fn.name})`, false, cleanStmt);
      this.ctx.renderResultTable(['Function', 'Create Function'], [[fn.name, fn.rawSql]]);
      return true;
    }

    const showCreateTrigMatch = cleanStmt.match(/^SHOW\s+(?:CREATE\s+)?TRIGGER\s+[`"']?([a-zA-Z0-9_]+)[`"']?$/i);
    if (showCreateTrigMatch) {
      const name = showCreateTrigMatch[1];
      const trig = dbStore.triggers && dbStore.triggers[name.toLowerCase()];
      if (trig) {
        this.ctx.renderStatusBadge(`Query #${executedCount} (SHOW CREATE TRIGGER ${trig.name})`, false, cleanStmt);
        this.ctx.renderResultTable(['Trigger', 'Table', 'Timing/Event', 'SQL Original Statement'], [[trig.name, trig.tableName, `${trig.timing} ${trig.event}`, trig.rawSql]]);
        return true;
      }
      const nativeRes = this._execSafeSql(dbInstance, `SELECT name, tbl_name, sql FROM sqlite_master WHERE type='trigger' AND name='${name}';`, null);
      if (!nativeRes.length || nativeRes[0].values.length === 0) {
        throw new Error(`TRIGGER ${name} does not exist`);
      }
      this.ctx.renderStatusBadge(`Query #${executedCount} (SHOW CREATE TRIGGER ${name})`, false, cleanStmt);
      this.ctx.renderResultTable(['Trigger', 'Table', 'SQL Original Statement'], nativeRes[0].values);
      return true;
    }

    // DROP PROCEDURE / FUNCTION / TRIGGER
    const dropProcMatch = cleanStmt.match(/^DROP\s+PROCEDURE\s+(?:IF\s+EXISTS\s+)?[`"']?([a-zA-Z0-9_]+)[`"']?$/i);
    if (dropProcMatch) {
      const name = dropProcMatch[1];
      const key = name.toLowerCase();
      const ifExists = /IF\s+EXISTS/i.test(cleanStmt);
      if (!dbStore.procedures[key]) {
        if (!ifExists) throw new Error(`PROCEDURE ${dbName}.${name} does not exist`);
      } else {
        delete dbStore.procedures[key];
      }
      this.ctx.renderStatusBadge(`Comando #${executedCount} (DROP PROCEDURE ${name}): eseguito.`, false, cleanStmt);
      return true;
    }

    const dropFuncMatch = cleanStmt.match(/^DROP\s+FUNCTION\s+(?:IF\s+EXISTS\s+)?[`"']?([a-zA-Z0-9_]+)[`"']?$/i);
    if (dropFuncMatch) {
      const name = dropFuncMatch[1];
      const key = name.toLowerCase();
      const ifExists = /IF\s+EXISTS/i.test(cleanStmt);
      if (!dbStore.functions[key]) {
        if (!ifExists) throw new Error(`FUNCTION ${dbName}.${name} does not exist`);
      } else {
        delete dbStore.functions[key];
      }
      this.ctx.renderStatusBadge(`Comando #${executedCount} (DROP FUNCTION ${name}): eseguito.`, false, cleanStmt);
      return true;
    }

    const dropTrigMatch = cleanStmt.match(/^DROP\s+TRIGGER\s+(?:IF\s+EXISTS\s+)?[`"']?([a-zA-Z0-9_]+)[`"']?$/i);
    if (dropTrigMatch) {
      const name = dropTrigMatch[1];
      const key = name.toLowerCase();
      const ifExists = /IF\s+EXISTS/i.test(cleanStmt);
      const existedInStore = Boolean(dbStore.triggers && dbStore.triggers[key]);
      if (existedInStore) {
        delete dbStore.triggers[key];
      }
      try {
        dbInstance.run(`DROP TRIGGER ${ifExists || existedInStore ? 'IF EXISTS ' : ''}"${name}";`);
      } catch (e) {
        if (!existedInStore && !ifExists) throw e;
      }
      this.ctx.renderStatusBadge(`Comando #${executedCount} (DROP TRIGGER ${name}): eseguito.`, false, cleanStmt);
      return true;
    }

    // CREATE TRIGGER
    if (/^CREATE\s+(?:DEFINER\s*=\s*\S+\s+)?TRIGGER\b/i.test(cleanStmt)) {
      this._handleCreateTrigger(cleanStmt, executedCount);
      return true;
    }

    // CREATE PROCEDURE
    if (/^CREATE\s+(?:DEFINER\s*=\s*\S+\s+)?PROCEDURE\b/i.test(cleanStmt)) {
      this._handleCreateProcedure(cleanStmt, executedCount);
      return true;
    }

    // CREATE FUNCTION (UDF)
    if (/^CREATE\s+(?:DEFINER\s*=\s*\S+\s+)?FUNCTION\b/i.test(cleanStmt)) {
      this._handleCreateFunction(cleanStmt, executedCount);
      return true;
    }

    // CALL nome_procedura(...)
    if (/^CALL\s+/i.test(cleanStmt)) {
      this._handleCallProcedure(cleanStmt, executedCount);
      return true;
    }

    return false;
  }

  // =======================================================================
  // 3. GESTIONE TRIGGER PROCEDURALI MYSQL (BEFORE/AFTER, NEW/OLD, SIGNAL)
  // =======================================================================
  _handleCreateTrigger(stmt, executedCount, silent = false) {
    const dbName = this.ctx.getActiveDbName();
    const dbStore = this.getDbStore(dbName);
    const cleaned = stmt
      .replace(/^CREATE\s+DEFINER\s*=\s*\S+\s+TRIGGER\b/i, 'CREATE TRIGGER')
      .trim();

    const match = cleaned.match(
      /^CREATE\s+TRIGGER\s+(?:IF\s+NOT\s+EXISTS\s+)?[`"']?([a-zA-Z0-9_]+)[`"']?\s+(BEFORE|AFTER)\s+(INSERT|UPDATE|DELETE)\s+ON\s+[`"']?([a-zA-Z0-9_]+)[`"']?\s+FOR\s+EACH\s+ROW\s+([\s\S]+)$/i
    );

    if (!match) {
      throw new Error('Sintassi CREATE TRIGGER non valida. Atteso: CREATE TRIGGER nome BEFORE|AFTER INSERT|UPDATE|DELETE ON tabella FOR EACH ROW ...');
    }

    const triggerName = match[1];
    const timing = match[2].toUpperCase();
    const event = match[3].toUpperCase();
    const tableName = match[4];
    const body = match[5].trim();

    const ast = this._parseBlock(body);
    dbStore.triggers[triggerName.toLowerCase()] = {
      name: triggerName,
      timing,
      event,
      tableName,
      ast,
      rawSql: stmt
    };

    if (!silent) {
      this.ctx.renderStatusBadge(
        `Comando #${executedCount} (CREATE TRIGGER '${triggerName}'): Trigger ${timing} ${event} su '${tableName}' registrato.`,
        false,
        stmt
      );
    }
  }

  hasTriggersForTable(tableName, timing = null, event = null, dbName = this.ctx.getActiveDbName()) {
    const dbStore = this.getDbStore(dbName);
    const tblLower = String(tableName || '').toLowerCase();
    return Object.values(dbStore.triggers || {}).some(t =>
      t.tableName.toLowerCase() === tblLower &&
      (!timing || t.timing === timing.toUpperCase()) &&
      (!event || t.event === event.toUpperCase())
    );
  }

  fireTriggers(tableName, timing, event, oldRowObj, newRowObj, dbName = this.ctx.getActiveDbName()) {
    const dbStore = this.getDbStore(dbName);
    const tblLower = String(tableName || '').toLowerCase();
    const matching = Object.values(dbStore.triggers || {}).filter(t =>
      t.tableName.toLowerCase() === tblLower &&
      t.timing === timing.toUpperCase() &&
      t.event === event.toUpperCase()
    );

    if (matching.length === 0) return newRowObj;

    let currentNew = newRowObj ? { ...newRowObj } : null;
    const currentOld = oldRowObj ? { ...oldRowObj } : null;

    for (const trig of matching) {
      const execState = {
        localVars: {},
        handlers: [],
        cursors: {},
        inTransaction: false,
        returned: false,
        returnValue: null,
        triggerContext: {
          timing: trig.timing,
          event: trig.event,
          oldRow: currentOld,
          newRow: currentNew
        }
      };
      this._executeStatements(trig.ast, execState);
      if (execState.triggerContext && execState.triggerContext.newRow) {
        currentNew = execState.triggerContext.newRow;
      }
    }

    return currentNew;
  }

  // =======================================================================
  // 4. DEFINIZIONE E INVOCAZIONE STORED PROCEDURE
  // =======================================================================
  _parseParamList(paramStr) {
    if (!paramStr || !paramStr.trim()) return [];
    const rawParams = this.ctx.splitTopLevelCommas(paramStr);
    return rawParams.map(p => {
      const m = p.trim().match(/^(?:(IN|OUT|INOUT)\s+)?[`"']?([a-zA-Z0-9_]+)[`"']?\s+([\s\S]+)$/i);
      if (!m) throw new Error(`Parametro non valido: "${p}"`);
      return {
        mode: (m[1] || 'IN').toUpperCase(),
        name: m[2],
        type: m[3].trim()
      };
    });
  }

  _extractBalancedParens(text, openParenIndex) {
    let depth = 0;
    let inSingle = false;
    let inDouble = false;
    let inBacktick = false;

    for (let i = openParenIndex; i < text.length; i++) {
      const ch = text[i];
      const prev = i > 0 ? text[i - 1] : '';

      if (ch === "'" && !inDouble && !inBacktick && prev !== '\\') inSingle = !inSingle;
      if (ch === '"' && !inSingle && !inBacktick && prev !== '\\') inDouble = !inDouble;
      if (ch === '`' && !inSingle && !inDouble) inBacktick = !inBacktick;

      if (!inSingle && !inDouble && !inBacktick) {
        if (ch === '(') depth++;
        else if (ch === ')') {
          depth--;
          if (depth === 0) {
            return {
              inside: text.slice(openParenIndex + 1, i),
              rest: text.slice(i + 1)
            };
          }
        }
      }
    }
    throw new Error('Parentesi non bilanciate nella definizione della routine.');
  }

  _handleCreateProcedure(stmt, executedCount, silent = false) {
    const dbName = this.ctx.getActiveDbName();
    const dbStore = this.getDbStore(dbName);

    const nameMatch = stmt.match(
      /^CREATE\s+(?:DEFINER\s*=\s*\S+\s+)?PROCEDURE\s+[`"']?([a-zA-Z0-9_]+)[`"']?\s*\(/i
    );
    if (!nameMatch) {
      throw new Error('Sintassi CREATE PROCEDURE non valida.');
    }

    const procName = nameMatch[1];
    const openParenIdx = nameMatch[0].length - 1;
    const { inside: paramStr, rest } = this._extractBalancedParens(stmt, openParenIdx);

    const params = this._parseParamList(paramStr);
    let body = rest.trim();

    // Rimuove eventuali caratteristiche opzionali (COMMENT '...', DETERMINISTIC, LANGUAGE SQL) prima di BEGIN
    body = body.replace(/^(?:COMMENT\s+'[^']*'|DETERMINISTIC|NOT\s+DETERMINISTIC|CONTAINS\s+SQL|NO\s+SQL|READS\s+SQL\s+DATA|MODIFIES\s+SQL\s+DATA|LANGUAGE\s+SQL|\s)+/i, '').trim();

    const ast = this._parseBlock(body);
    dbStore.procedures[procName.toLowerCase()] = {
      name: procName,
      params,
      ast,
      rawSql: stmt
    };

    if (!silent) {
      this.ctx.renderStatusBadge(
        `Comando #${executedCount} (CREATE PROCEDURE '${procName}'): Procedura salvata (${params.length} parametri).`,
        false,
        stmt
      );
    }
  }

  /* [PATCH: ROUTINES_NESTED_CALL_V1] */
  _handleCallProcedure(stmt, executedCount, callerState = null) {
    const dbName = this.ctx.getActiveDbName();
    const dbStore = this.getDbStore(dbName);
    const callerVars = (callerState && callerState.localVars) ? callerState.localVars : {};

    const callMatch = stmt.match(/^CALL\s+[`"']?([a-zA-Z0-9_]+)[`"']?\s*(?:\(([\s\S]*)\))?$/i);
    if (!callMatch) {
      throw new Error(`Sintassi CALL non valida: ${stmt}`);
    }

    const procName = callMatch[1];
    const procDef = dbStore.procedures[procName.toLowerCase()];
    if (!procDef) {
      throw new Error(`PROCEDURE ${dbName}.${procName} does not exist`);
    }

    const rawArgs = callMatch[2] && callMatch[2].trim()
      ? this.ctx.splitTopLevelCommas(callMatch[2])
      : [];

    if (rawArgs.length !== procDef.params.length) {
      throw new Error(
        `Incorrect number of arguments for PROCEDURE ${dbName}.${procName}; expected ${procDef.params.length}, got ${rawArgs.length}`
      );
    }

    // Scope variabili locali della procedura
    const localVars = {};
    const outBindings = []; // { paramName, targetScope: 'session'|'local', varName }

    procDef.params.forEach((param, idx) => {
      const argExpr = rawArgs[idx].trim();
      const isSessionVarRef = /^@([a-zA-Z0-9_.$]+)$/.exec(argExpr);
      const isLocalVarRef = (!isSessionVarRef && callerState && /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(argExpr))
        ? argExpr.toLowerCase()
        : null;

      if (param.mode === 'OUT' || param.mode === 'INOUT') {
        if (isSessionVarRef) {
          const sVarName = isSessionVarRef[1].toLowerCase();
          outBindings.push({ paramName: param.name, targetScope: 'session', varName: sVarName });
          localVars[param.name.toLowerCase()] =
            param.mode === 'INOUT' && Object.prototype.hasOwnProperty.call(this.ctx.sessionVars, sVarName)
              ? this.ctx.sessionVars[sVarName]
              : null;
        } else if (isLocalVarRef && Object.prototype.hasOwnProperty.call(callerVars, isLocalVarRef)) {
          outBindings.push({ paramName: param.name, targetScope: 'local', varName: isLocalVarRef });
          localVars[param.name.toLowerCase()] =
            param.mode === 'INOUT' ? callerVars[isLocalVarRef] : null;
        } else {
          throw new Error(`Il parametro ${param.mode} '${param.name}' richiede una variabile @nome o una variabile locale (ricevuto: ${argExpr}).`);
        }
      } else {
        // Parametro IN: valuta l'espressione nello scope del chiamante
        localVars[param.name.toLowerCase()] = this._evalScalarExpression(argExpr, callerVars, callerState);
      }
    });

    const execState = {
      localVars,
      handlers: [],
      cursors: {},
      inTransaction: callerState ? Boolean(callerState.inTransaction) : false,
      returned: false,
      returnValue: null
    };

    this._executeStatements(procDef.ast, execState);

    // Sincronizza i parametri OUT/INOUT nelle variabili @sessione o locali del chiamante
    outBindings.forEach(bind => {
      const outVal = Object.prototype.hasOwnProperty.call(localVars, bind.paramName.toLowerCase())
        ? localVars[bind.paramName.toLowerCase()]
        : null;
      if (bind.targetScope === 'session') {
        this.ctx.sessionVars[bind.varName] = outVal;
      } else if (bind.targetScope === 'local' && callerState && callerState.localVars) {
        callerState.localVars[bind.varName] = outVal;
      }
    });

    if (!callerState) {
      this.ctx.renderStatusBadge(`Comando #${executedCount} (CALL ${procName}): Procedura completata.`, false, stmt);
    }
  }

  // =======================================================================
  // 5. DEFINIZIONE E REGISTRAZIONE USER DEFINED FUNCTIONS (UDF)
  // =======================================================================
  _handleCreateFunction(stmt, executedCount, silent = false) {
    const dbName = this.ctx.getActiveDbName();
    const dbInstance = this.ctx.getActiveDb();
    const dbStore = this.getDbStore(dbName);

    const nameMatch = stmt.match(
      /^CREATE\s+(?:DEFINER\s*=\s*\S+\s+)?FUNCTION\s+[`"']?([a-zA-Z0-9_]+)[`"']?\s*\(/i
    );
    if (!nameMatch) {
      throw new Error('Sintassi CREATE FUNCTION non valida.');
    }

    const fnName = nameMatch[1];
    const openParenIdx = nameMatch[0].length - 1;
    const { inside: paramStr, rest } = this._extractBalancedParens(stmt, openParenIdx);
    const params = this._parseParamList(paramStr);

    const retMatch = rest.trim().match(
      /^RETURNS\s+([a-zA-Z0-9_]+(?:\s*\([^)]*\))?)\s*(?:DETERMINISTIC|NOT\s+DETERMINISTIC|CONTAINS\s+SQL|NO\s+SQL|READS\s+SQL\s+DATA|MODIFIES\s+SQL\s+DATA|LANGUAGE\s+SQL|COMMENT\s+'[^']*')*\s*([\s\S]+)$/i
    );
    if (!retMatch) {
      throw new Error('Clausola RETURNS mancante o non valida in CREATE FUNCTION.');
    }

    const returnType = retMatch[1].trim();
    const body = retMatch[2].trim();

    const ast = this._parseBlock(body);
    const fnDef = {
      name: fnName,
      params,
      returnType,
      ast,
      rawSql: stmt
    };

    dbStore.functions[fnName.toLowerCase()] = fnDef;
    this._registerSqliteFunction(dbInstance, dbName, fnDef);

    if (!silent) {
      this.ctx.renderStatusBadge(
        `Comando #${executedCount} (CREATE FUNCTION '${fnName}'): Funzione UDF registrata (RETURNS ${returnType}).`,
        false,
        stmt
      );
    }
  }

  _formatJsStackLocation(err) {
    if (!err || !err.stack) return '';
    const lines = String(err.stack).split('\n');
    for (const line of lines) {
      // Cerca il primo frame dentro i nostri file locali (routines-engine.js o app.js)
      const m = line.match(/((?:routines-engine|app|editor-enhancements)\.js):(\d+):(\d+)/i);
      if (m) {
        return `${m[1]}:${m[2]}:${m[3]}`;
      }
    }
    // Fallback al primo frame utile non-wasm
    for (const line of lines) {
      const m = line.match(/([^\/\\()\s]+\.js):(\d+):(\d+)/i);
      if (m && !m[1].includes('sql-wasm')) {
        return `${m[1]}:${m[2]}:${m[3]}`;
      }
    }
    return '';
  }

  _registerSqliteFunction(dbInstance, dbName, fnDef) {
    // sql.js usa callback.length per fissare il numero di argomenti in SQLite:
    // costruiamo una funzione con esattamente fnDef.params.length parametri formali.
    const invokeUdf = (...args) => {
      try {
        window.__lastUdfError = null;
        const localVars = {};
        fnDef.params.forEach((p, i) => {
          localVars[p.name.toLowerCase()] = i < args.length ? args[i] : null;
        });

        const execState = {
          localVars,
          handlers: [],
          cursors: {},
          inTransaction: false,
          returned: false,
          returnValue: null
        };

        this._executeStatements(fnDef.ast, execState);
        return execState.returnValue;
      } catch (udfErr) {
        const loc = this._formatJsStackLocation(udfErr);
        const msg = udfErr && udfErr.message ? udfErr.message : String(udfErr);
        const locTag = loc ? ` @ ${loc}` : '';
        window.__lastUdfError = `[UDF ${fnDef.name}${locTag}] ${msg}`;
        throw udfErr;
      }
    };

    const formalArgs = fnDef.params.map((_, i) => `a${i}`).join(', ');
    const fixedArityWrapper = new Function('invokeUdf', `return function(${formalArgs}) { return invokeUdf(${formalArgs}); };`)(invokeUdf);

    dbInstance.create_function(fnDef.name, fixedArityWrapper);
  }

  // =======================================================================
  // 6. PARSER AST PROCEDURALE (DECLARE, IF/ELSEIF/ELSE, WHILE, BEGIN..END)
  // =======================================================================
  /* [PATCH: ROUTINES_CASE_EXPR_AND_IN_V1] */
  /* [PATCH: ROUTINES_PROC_IF_THEN_V2] */
  _isProceduralIfStatement(slice) {
    if (!/^IF\b/i.test(slice)) return false;
    let depth = 0;
    let inS = false;
    let inD = false;
    let inB = false;
    for (let i = 2; i < slice.length; i++) {
      const ch = slice[i];
      const prev = slice[i - 1];
      if (ch === "'" && !inD && !inB && prev !== '\\') inS = !inS;
      else if (ch === '"' && !inS && !inB && prev !== '\\') inD = !inD;
      else if (ch === '`' && !inS && !inD) inB = !inB;
      if (inS || inD || inB) continue;
      if (ch === '(') depth++;
      else if (ch === ')') {
        depth--;
        if (depth < 0) return false;
      } else if (depth === 0) {
        if (ch === ';') return false;
        if (!/[a-zA-Z0-9_]/.test(prev) && /^THEN\b/i.test(slice.slice(i))) {
          return true;
        }
      }
    }
    return false;
  }

  _isStatementLevelCase(text, pos) {
    const before = text.slice(0, pos)
      .replace(/\/\*[\s\S]*?\*\//g, ' ')
      .replace(/--[^\r\n]*/g, ' ')
      .trim();
    if (!before) return true;
    const lastCh = before[before.length - 1];
    if (lastCh === ';') return true;
    if (/\b(?:BEGIN|THEN|ELSE|DO|REPEAT)$/i.test(before)) return true;
    if (/^[a-zA-Z0-9_]+\s*:$/.test(before)) return true;
    return false;
  }

  _parseBlock(bodyText) {
    let clean = bodyText
      .replace(/\/\*[\s\S]*?\*\//g, ' ')
      .replace(/--[^\r\n]*/g, '')
      .trim();

    if (/^BEGIN\b/i.test(clean) && /\bEND\s*;?\s*$/i.test(clean)) {
      clean = clean.replace(/^BEGIN\b/i, '').replace(/\bEND\s*;?\s*$/i, '').trim();
    }

    return this._parseStatementList(clean);
  }

  _splitProceduralBody(body) {
    const stmts = [];
    let current = '';
    let depthIf = 0;
    let depthWhile = 0;
    let depthLoop = 0;
    let depthRepeat = 0;
    let depthCase = 0;
    let depthBegin = 0;
    let inSingle = false;
    let inDouble = false;
    let inBacktick = false;
    let inLineComment = false;

    for (let i = 0; i < body.length; i++) {
      const ch = body[i];
      const next = body[i + 1] || '';
      const prev = i > 0 ? body[i - 1] : '';

      if (!inSingle && !inDouble && !inBacktick) {
        if (!inLineComment && ch === '-' && next === '-') inLineComment = true;
        else if (inLineComment && ch === '\n') inLineComment = false;
      }

      if (inLineComment) {
        current += ch;
        continue;
      }

      if (ch === "'" && !inDouble && !inBacktick && prev !== '\\') inSingle = !inSingle;
      if (ch === '"' && !inSingle && !inBacktick && prev !== '\\') inDouble = !inDouble;
      if (ch === '`' && !inSingle && !inDouble) inBacktick = !inBacktick;

      if (!inSingle && !inDouble && !inBacktick && (i === 0 || /\W/.test(prev))) {
        const before = body.slice(0, i);
        const isAfterEnd = /\bEND\s+$/i.test(before);
        const slice = body.slice(i);
        if (!isAfterEnd && this._isProceduralIfStatement(slice)) depthIf++;
        else if (/^END\s+IF\b/i.test(slice)) depthIf = Math.max(0, depthIf - 1);
        else if (!isAfterEnd && /^WHILE\b/i.test(slice)) depthWhile++;
        else if (/^END\s+WHILE\b/i.test(slice)) depthWhile = Math.max(0, depthWhile - 1);
        else if (!isAfterEnd && /^LOOP\b/i.test(slice)) depthLoop++;
        else if (/^END\s+LOOP\b/i.test(slice)) depthLoop = Math.max(0, depthLoop - 1);
        else if (!isAfterEnd && /^REPEAT\b/i.test(slice)) depthRepeat++;
        else if (/^END\s+REPEAT\b/i.test(slice)) depthRepeat = Math.max(0, depthRepeat - 1);
        else if (!isAfterEnd && /^CASE\b/i.test(slice)) {
          if (this._isStatementLevelCase(body, i)) depthCase++;
        }
        else if (/^END\s+CASE\b/i.test(slice)) depthCase = Math.max(0, depthCase - 1);
        else if (/^BEGIN\b/i.test(slice)) depthBegin++;
        else if (/^END\b(?!\s+(?:IF|WHILE|LOOP|REPEAT|CASE)\b)/i.test(slice)) depthBegin = Math.max(0, depthBegin - 1);
      }

      if (ch === ';' && !inSingle && !inDouble && !inBacktick && depthIf === 0 && depthWhile === 0 && depthLoop === 0 && depthRepeat === 0 && depthCase === 0 && depthBegin === 0) {
        if (current.trim()) stmts.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }

    if (current.trim()) stmts.push(current.trim());
    return stmts;
  }

  _parseStatementList(bodyText) {
    const rawStatements = [];
    let current = '';
    let depthIf = 0;
    let depthWhile = 0;
    let depthLoop = 0;
    let depthRepeat = 0;
    let depthCase = 0;
    let depthBegin = 0;
    let inSingle = false;
    let inDouble = false;
    let inBacktick = false;

    for (let i = 0; i < bodyText.length; i++) {
      const ch = bodyText[i];
      const prev = i > 0 ? bodyText[i - 1] : '';

      if (ch === "'" && !inDouble && !inBacktick && prev !== '\\') inSingle = !inSingle;
      if (ch === '"' && !inSingle && !inBacktick && prev !== '\\') inDouble = !inDouble;
      if (ch === '`' && !inSingle && !inDouble) inBacktick = !inBacktick;

      if (!inSingle && !inDouble && !inBacktick && (i === 0 || /\W/.test(prev))) {
        const before = bodyText.slice(0, i);
        const isAfterEnd = /\bEND\s+$/i.test(before);
        const slice = bodyText.slice(i);
        if (!isAfterEnd && this._isProceduralIfStatement(slice)) {
          depthIf++;
        } else if (/^END\s+IF\b/i.test(slice)) {
          depthIf = Math.max(0, depthIf - 1);
        } else if (!isAfterEnd && /^WHILE\b/i.test(slice)) {
          depthWhile++;
        } else if (/^END\s+WHILE\b/i.test(slice)) {
          depthWhile = Math.max(0, depthWhile - 1);
        } else if (!isAfterEnd && /^LOOP\b/i.test(slice)) {
          depthLoop++;
        } else if (/^END\s+LOOP\b/i.test(slice)) {
          depthLoop = Math.max(0, depthLoop - 1);
        } else if (!isAfterEnd && /^REPEAT\b/i.test(slice)) {
          depthRepeat++;
        } else if (/^END\s+REPEAT\b/i.test(slice)) {
          depthRepeat = Math.max(0, depthRepeat - 1);
        } else if (!isAfterEnd && /^CASE\b/i.test(slice)) {
          if (this._isStatementLevelCase(bodyText, i)) depthCase++;
        } else if (/^END\s+CASE\b/i.test(slice)) {
          depthCase = Math.max(0, depthCase - 1);
        } else if (/^BEGIN\b/i.test(slice)) {
          depthBegin++;
        } else if (/^END\b(?!\s+(?:IF|WHILE|LOOP|REPEAT|CASE)\b)/i.test(slice)) {
          depthBegin = Math.max(0, depthBegin - 1);
        }
      }

      if (
        ch === ';' &&
        !inSingle &&
        !inDouble &&
        !inBacktick &&
        depthIf === 0 &&
        depthWhile === 0 &&
        depthLoop === 0 &&
        depthRepeat === 0 &&
        depthCase === 0 &&
        depthBegin === 0
      ) {
        const trimmed = current.trim();
        if (trimmed) rawStatements.push(trimmed);
        current = '';
        continue;
      }

      current += ch;
    }

    const tail = current.trim();
    if (tail) rawStatements.push(tail);

    return rawStatements
      .map(s => this._parseSingleNode(s))
      .filter(Boolean);
  }

  _parseSingleNode(rawStmt) {
    const stmt = (rawStmt || '')
      .replace(/\/\*[\s\S]*?\*\//g, ' ')
      .replace(/--[^\r\n]*/g, '')
      .replace(/;+\s*$/, '')
      .trim();

    if (!stmt) return null;

    // 1A. DECLARE nome CURSOR FOR SELECT ...
    const cursorMatch = stmt.match(
      /^DECLARE\s+([a-zA-Z0-9_]+)\s+CURSOR\s+FOR\s+(SELECT\s+[\s\S]+)$/i
    );
    if (cursorMatch) {
      return {
        type: 'DECLARE_CURSOR',
        cursorName: cursorMatch[1].toLowerCase(),
        selectSql: cursorMatch[2].trim()
      };
    }

    // 1B. DECLARE EXIT/CONTINUE HANDLER (supporta sia BEGIN..END sia singolo statement es. SET done = TRUE)
    const handlerMatch = stmt.match(
      /^DECLARE\s+(CONTINUE|EXIT)\s+HANDLER\s+FOR\s+(SQLEXCEPTION|NOT\s+FOUND|SQLWARNING)\s+([\s\S]+)$/i
    );
    if (handlerMatch) {
      const handlerBody = handlerMatch[3].trim();
      return {
        type: 'DECLARE_HANDLER',
        action: handlerMatch[1].toUpperCase(),
        condition: handlerMatch[2].replace(/\s+/g, ' ').trim().toUpperCase(),
        bodyAst: this._parseBlock(handlerBody)
      };
    }

    // 1C. OPEN / FETCH / CLOSE CURSOR
    const openCursorMatch = stmt.match(/^OPEN\s+([a-zA-Z0-9_]+)$/i);
    if (openCursorMatch) {
      return { type: 'OPEN_CURSOR', cursorName: openCursorMatch[1].toLowerCase() };
    }

    const fetchCursorMatch = stmt.match(/^FETCH\s+(?:NEXT\s+FROM\s+|FROM\s+)?([a-zA-Z0-9_]+)\s+INTO\s+([@a-zA-Z0-9_,\s]+)$/i);
    if (fetchCursorMatch) {
      const targetVars = fetchCursorMatch[2].split(',').map(v => v.trim()).filter(Boolean);
      return { type: 'FETCH_CURSOR', cursorName: fetchCursorMatch[1].toLowerCase(), targetVars };
    }

    const closeCursorMatch = stmt.match(/^CLOSE\s+([a-zA-Z0-9_]+)$/i);
    if (closeCursorMatch) {
      return { type: 'CLOSE_CURSOR', cursorName: closeCursorMatch[1].toLowerCase() };
    }

    // 1D. SIGNAL SQLSTATE '45000' [SET MESSAGE_TEXT = '...']
    const signalMatch = stmt.match(/^SIGNAL\s+SQLSTATE\s+'([^']+)'(?:\s+SET\s+MESSAGE_TEXT\s*=\s*([\s\S]+))?$/i);
    if (signalMatch) {
      return {
        type: 'SIGNAL',
        sqlState: signalMatch[1],
        messageExpr: signalMatch[2] ? signalMatch[2].trim() : `'Unhandled user-defined exception (SQLSTATE ${signalMatch[1]})'`
      };
    }

    // 2. DECLARE var1, var2 TIPO [DEFAULT val]
    if (/^DECLARE\b/i.test(stmt)) {
      const declMatch = stmt.match(
        /^DECLARE\s+([a-zA-Z0-9_,\s]+?)\s+(?:INT|INTEGER|BIGINT|SMALLINT|TINYINT|MEDIUMINT|DECIMAL|DEC|NUMERIC|FLOAT|DOUBLE(?:\s+PRECISION)?|REAL|VARCHAR|CHAR|CHARACTER|NVARCHAR|TEXT|MEDIUMTEXT|LONGTEXT|TINYTEXT|BLOB|DATE|DATETIME|TIMESTAMP|TIME|YEAR|BOOLEAN|BOOL|JSON|ENUM|SET)(?:\s*\([^)]*\))?(?:\s+(?:UNSIGNED|SIGNED|ZEROFILL|CHARACTER\s+SET\s+\S+|COLLATE\s+\S+))*(?:\s+DEFAULT\s+([\s\S]+))?$/i
      );
      if (!declMatch) {
        throw new Error(`Sintassi DECLARE non valida: ${stmt}`);
      }
      const varNames = declMatch[1].split(',').map(v => v.trim()).filter(Boolean);
      const defaultExpr = declMatch[2] !== undefined ? declMatch[2].trim() : null;
      return { type: 'DECLARE', varNames, defaultExpr };
    }

    // 3. IF ... THEN ... [ELSEIF ...] [ELSE ...] END IF
    if (/^IF\b/i.test(stmt) && /\bEND\s+IF$/i.test(stmt)) {
      return this._parseIfBlock(stmt);
    }

    // 4. CASE ... WHEN ... THEN ... [ELSE ...] END CASE
    if (/^CASE\b/i.test(stmt) && /\bEND\s+CASE$/i.test(stmt)) {
      return this._parseCaseBlock(stmt);
    }

    // 5A. [label:] LOOP ... END LOOP [label]
    const loopMatch = stmt.match(/^(?:([a-zA-Z0-9_]+)\s*:\s*)?LOOP\b([\s\S]+)\bEND\s+LOOP(?:\s+([a-zA-Z0-9_]+))?$/i);
    if (loopMatch) {
      const label = (loopMatch[1] || loopMatch[3] || '').toLowerCase() || null;
      const bodyStr = loopMatch[2].trim();
      return {
        type: 'LOOP',
        label,
        bodyAst: this._parseStatementList(bodyStr)
      };
    }

    // 5B. [label:] WHILE ... DO ... END WHILE [label]
    const whileMatch = stmt.match(/^(?:([a-zA-Z0-9_]+)\s*:\s*)?WHILE\b([\s\S]+)\bEND\s+WHILE(?:\s+([a-zA-Z0-9_]+))?$/i);
    if (whileMatch) {
      const label = (whileMatch[1] || whileMatch[3] || '').toLowerCase() || null;
      const inner = whileMatch[2].trim();
      const doIdx = this._findTopLevelKeyword(inner, 'DO');
      if (doIdx === -1) throw new Error('Sintassi WHILE non valida: parola chiave DO mancante.');
      const condition = inner.slice(0, doIdx).trim();
      const bodyStr = inner.slice(doIdx + 2).trim();
      return {
        type: 'WHILE',
        label,
        condition,
        bodyAst: this._parseStatementList(bodyStr)
      };
    }

    // 5C. [label:] REPEAT ... UNTIL ... END REPEAT [label]
    const repeatMatch = stmt.match(/^(?:([a-zA-Z0-9_]+)\s*:\s*)?REPEAT\b([\s\S]+)\bEND\s+REPEAT(?:\s+([a-zA-Z0-9_]+))?$/i);
    if (repeatMatch) {
      const label = (repeatMatch[1] || repeatMatch[3] || '').toLowerCase() || null;
      const inner = repeatMatch[2].trim();
      const untilIdx = this._findTopLevelKeyword(inner, 'UNTIL');
      if (untilIdx === -1) throw new Error('Sintassi REPEAT non valida: clausola UNTIL mancante.');
      const bodyStr = inner.slice(0, untilIdx).trim();
      const condition = inner.slice(untilIdx + 5).replace(/;+\s*$/, '').trim();
      return {
        type: 'REPEAT',
        label,
        condition,
        bodyAst: this._parseStatementList(bodyStr)
      };
    }

    // 5D. LEAVE [label] / ITERATE [label]
    const leaveMatch = stmt.match(/^LEAVE(?:\s+([a-zA-Z0-9_]+))?$/i);
    if (leaveMatch) {
      return { type: 'LEAVE', label: leaveMatch[1] ? leaveMatch[1].toLowerCase() : null };
    }
    const iterateMatch = stmt.match(/^ITERATE(?:\s+([a-zA-Z0-9_]+))?$/i);
    if (iterateMatch) {
      return { type: 'ITERATE', label: iterateMatch[1] ? iterateMatch[1].toLowerCase() : null };
    }

    // 6. SET var = expr [, var2 = expr2]
    if (/^SET\b/i.test(stmt)) {
      const assignPart = stmt.replace(/^SET\b/i, '').trim();
      return { type: 'SET', assignPart };
    }

    // 7. RETURN expr (per FUNCTION)
    if (/^RETURN\b/i.test(stmt)) {
      const expr = stmt.replace(/^RETURN\b/i, '').trim();
      return { type: 'RETURN', expr };
    }

    // 8. Controllo transazioni
    if (/^(?:START\s+TRANSACTION|BEGIN(?:\s+WORK)?)$/i.test(stmt)) {
      return { type: 'START_TRANSACTION' };
    }
    if (/^COMMIT(?:\s+WORK)?$/i.test(stmt)) {
      return { type: 'COMMIT' };
    }
    if (/^ROLLBACK(?:\s+WORK)?$/i.test(stmt)) {
      return { type: 'ROLLBACK' };
    }

    // 9. Comando SQL generico (SELECT ... INTO ..., INSERT, UPDATE, DELETE, CALL, ecc.)
    return { type: 'SQL', sql: stmt };
  }

  /* [PATCH: ROUTINES_IF_CASE_NESTING_V1] */
  _parseIfBlock(stmt) {
    const inner = stmt
      .replace(/;+\s*$/, '')
      .replace(/^IF\b/i, '')
      .replace(/\bEND\s+IF$/i, '')
      .trim();

    const segments = [];
    let current = '';
    let currentType = 'IF';
    let depthIf = 0;
    let depthCaseExpr = 0;
    let depthBlock = 0;
    let inSingle = false;
    let inDouble = false;
    let inBacktick = false;

    for (let i = 0; i < inner.length; i++) {
      const ch = inner[i];
      const prev = i > 0 ? inner[i - 1] : '';

      if (ch === "'" && !inDouble && !inBacktick && prev !== '\\') inSingle = !inSingle;
      if (ch === '"' && !inSingle && !inBacktick && prev !== '\\') inDouble = !inDouble;
      if (ch === '`' && !inSingle && !inDouble) inBacktick = !inBacktick;

      if (!inSingle && !inDouble && !inBacktick && (i === 0 || /\W/.test(prev))) {
        const before = inner.slice(0, i);
        const isAfterEnd = /\bEND\s+$/i.test(before);
        const slice = inner.slice(i);
        if (!isAfterEnd && this._isProceduralIfStatement(slice)) {
          depthIf++;
        } else if (/^END\s+IF\b/i.test(slice)) {
          depthIf = Math.max(0, depthIf - 1);
        } else if (!isAfterEnd && /^CASE\b/i.test(slice)) {
          depthCaseExpr++;
        } else if (/^END\s+CASE\b/i.test(slice)) {
          depthCaseExpr = Math.max(0, depthCaseExpr - 1);
        } else if (!isAfterEnd && /^(?:BEGIN|WHILE|LOOP|REPEAT)\b/i.test(slice)) {
          depthBlock++;
        } else if (/^END\s+(?:WHILE|LOOP|REPEAT)\b/i.test(slice)) {
          depthBlock = Math.max(0, depthBlock - 1);
        } else if (/^END\b(?!\s+(?:IF|WHILE|LOOP|REPEAT|CASE)\b)/i.test(slice)) {
          if (depthCaseExpr > 0) depthCaseExpr--;
          else if (depthBlock > 0) depthBlock--;
        } else if (depthIf === 0 && depthCaseExpr === 0 && depthBlock === 0 && /^ELSEIF\b/i.test(slice)) {
          segments.push({ type: currentType, content: current.trim() });
          current = '';
          currentType = 'ELSEIF';
          i += 5; // salta 'ELSEIF' (il ciclo incrementa di 1)
          continue;
        } else if (depthIf === 0 && depthCaseExpr === 0 && depthBlock === 0 && /^ELSE\b/i.test(slice)) {
          segments.push({ type: currentType, content: current.trim() });
          current = '';
          currentType = 'ELSE';
          i += 3; // salta 'ELSE'
          continue;
        }
      }

      current += ch;
    }

    if (current.trim()) {
      segments.push({ type: currentType, content: current.trim() });
    }

    const branches = [];
    let elseBody = null;

    segments.forEach(seg => {
      if (seg.type === 'IF' || seg.type === 'ELSEIF') {
        const thenIdx = this._findTopLevelKeyword(seg.content, 'THEN');
        if (thenIdx === -1) {
          throw new Error(`Sintassi ${seg.type} non valida: parola chiave THEN mancante.`);
        }
        const condition = seg.content.slice(0, thenIdx).trim();
        const bodyStr = seg.content.slice(thenIdx + 4).trim();
        branches.push({
          condition,
          bodyAst: this._parseStatementList(bodyStr)
        });
      } else if (seg.type === 'ELSE') {
        elseBody = this._parseStatementList(seg.content);
      }
    });

    return {
      type: 'IF',
      branches,
      elseBody
    };
  }

  _parseCaseBlock(stmt) {
    const inner = stmt.replace(/^CASE\b/i, '').replace(/\bEND\s+CASE$/i, '').trim();
    const firstWhenIdx = this._findTopLevelKeyword(inner, 'WHEN');
    if (firstWhenIdx === -1) {
      throw new Error('Sintassi CASE non valida: clausola WHEN mancante.');
    }

    const baseExpr = inner.slice(0, firstWhenIdx).trim() || null;
    const rest = inner.slice(firstWhenIdx);

    const parts = [];
    let current = '';
    let depthCase = 0;
    let inSingle = false;
    let inDouble = false;

    for (let i = 0; i < rest.length; i++) {
      const ch = rest[i];
      const prev = i > 0 ? rest[i - 1] : '';
      if (ch === "'" && !inDouble && prev !== '\\') inSingle = !inSingle;
      if (ch === '"' && !inSingle && prev !== '\\') inDouble = !inDouble;

      if (!inSingle && !inDouble && (i === 0 || /\W/.test(prev))) {
        const before = rest.slice(0, i);
        const isAfterEnd = /\bEND\s+$/i.test(before);
        const slice = rest.slice(i);
        if (!isAfterEnd && /^CASE\b/i.test(slice)) {
          depthCase++;
        } else if (/^END\s+CASE\b/i.test(slice)) {
          depthCase--;
        } else if (depthCase === 0 && /^WHEN\b/i.test(slice)) {
          if (current.trim()) parts.push(current.trim());
          current = 'WHEN';
          i += 3;
          continue;
        } else if (depthCase === 0 && /^ELSE\b/i.test(slice)) {
          if (current.trim()) parts.push(current.trim());
          current = 'ELSE';
          i += 3;
          continue;
        }
      }
      current += ch;
    }
    if (current.trim()) parts.push(current.trim());

    const branches = [];
    let elseBody = null;

    parts.forEach(part => {
      if (/^WHEN\b/i.test(part)) {
        const afterWhen = part.replace(/^WHEN\b/i, '').trim();
        const thenIdx = this._findTopLevelKeyword(afterWhen, 'THEN');
        if (thenIdx === -1) throw new Error('Sintassi CASE WHEN non valida: THEN mancante.');
        const whenExpr = afterWhen.slice(0, thenIdx).trim();
        const bodyStr = afterWhen.slice(thenIdx + 4).trim();
        branches.push({
          whenExpr,
          bodyAst: this._parseStatementList(bodyStr)
        });
      } else if (/^ELSE\b/i.test(part)) {
        const bodyStr = part.replace(/^ELSE\b/i, '').trim();
        elseBody = this._parseStatementList(bodyStr);
      }
    });

    return {
      type: 'CASE',
      baseExpr,
      branches,
      elseBody
    };
  }

  _splitTopLevelCommas(str) {
    const s = String(str || '');
    const parts = [];
    let current = '';
    let depth = 0;
    let inSingle = false;
    let inDouble = false;
    let inBacktick = false;

    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      const prev = i > 0 ? s[i - 1] : '';
      if (ch === "'" && !inDouble && !inBacktick && prev !== '\\') inSingle = !inSingle;
      else if (ch === '"' && !inSingle && !inBacktick && prev !== '\\') inDouble = !inDouble;
      else if (ch === '`' && !inSingle && !inDouble) inBacktick = !inBacktick;

      if (!inSingle && !inDouble && !inBacktick) {
        if (ch === '(') depth++;
        else if (ch === ')') depth = Math.max(0, depth - 1);
        else if (ch === ',' && depth === 0) {
          if (current.trim()) parts.push(current.trim());
          current = '';
          continue;
        }
      }
      current += ch;
    }
    if (current.trim()) parts.push(current.trim());
    return parts;
  }

  _findTopLevelKeyword(text, kw) {
    let depth = 0;
    let inSingle = false;
    let inDouble = false;
    const regex = new RegExp(`^${kw}\\b`, 'i');

    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      const prev = i > 0 ? text[i - 1] : '';
      if (ch === "'" && !inDouble && prev !== '\\') inSingle = !inSingle;
      if (ch === '"' && !inSingle && prev !== '\\') inDouble = !inDouble;
      if (!inSingle && !inDouble) {
        if (ch === '(') depth++;
        else if (ch === ')') depth--;
        if (depth === 0 && (i === 0 || /\W/.test(prev)) && regex.test(text.slice(i))) {
          return i;
        }
      }
    }
    return -1;
  }

  // =======================================================================
  // 7. INTERPRETE RUNTIME DELLE ISTRUZIONI PROCEDURALI
  // =======================================================================
  _executeStatements(astList, state) {
    astList = (astList || []).map(n => {
      if (n && n.type === 'SQL' && typeof n.sql === 'string') {
        const s = n.sql.replace(/;+\s*$/, '').trim();
        if (/^IF\b/i.test(s) && /\bEND\s+IF$/i.test(s)) {
          return this._parseIfBlock(s);
        }
        if (/^CASE\b/i.test(s) && /\bEND\s+CASE$/i.test(s) && typeof this._parseCaseBlock === 'function') {
          return this._parseCaseBlock(s);
        }
      }
      return n;
    });

    if (!astList) return;

    for (let i = 0; i < astList.length; i++) {
      if (state.returned || state.loopSignal) return;
      const node = astList[i];

      try {
        this._executeNode(node, state);
      } catch (err) {
        // Cerca un HANDLER registrato per SQLEXCEPTION
        const sqlHandler = [...state.handlers]
          .reverse()
          .find(h => h.condition === 'SQLEXCEPTION');

        if (sqlHandler) {
          this._executeStatements(sqlHandler.bodyAst, state);
          if (sqlHandler.action === 'EXIT') {
            state.returned = true;
            return;
          }
        } else {
          // Nessun handler: se una transazione era rimasta aperta, esegue rollback di sicurezza
          if (state.inTransaction) {
            try {
              this.ctx.getActiveDb().run('ROLLBACK;');
            } catch (_) {}
            state.inTransaction = false;
          }
          throw err;
        }
      }
    }
  }

  _execSafeSql(dbInstance, sqlText, state) {
    const cleaned = String(sqlText || '')
      .replace(/\/\*[\s\S]*?\*\//g, ' ')
      .replace(/--[^\r\n]*/g, '')
      .replace(/;+\s*$/, '')
      .trim();

    if (/^IF\b/i.test(cleaned) && /\bEND\s+IF$/i.test(cleaned)) {
      const ifNode = this._parseIfBlock(cleaned);
      this._executeNode(ifNode, state);
      return [];
    }

    if (/^CASE\b/i.test(cleaned) && /\bEND\s+CASE$/i.test(cleaned) && typeof this._parseCaseBlock === 'function') {
      const caseNode = this._parseCaseBlock(cleaned);
      this._executeNode(caseNode, state);
      return [];
    }

    return dbInstance.exec(sqlText);
  }

  _executeNode(node, state) {
    if (!node || state.returned) return;
    const dbInstance = this.ctx.getActiveDb();

    switch (node.type) {
      case 'DECLARE': {
        const initVal = node.defaultExpr !== null
          ? this._evalScalarExpression(node.defaultExpr, state.localVars, state)
          : null;
        node.varNames.forEach(v => {
          state.localVars[v.toLowerCase()] = initVal;
        });
        break;
      }

      case 'DECLARE_HANDLER': {
        state.handlers.push({
          action: node.action,
          condition: node.condition,
          bodyAst: node.bodyAst
        });
        break;
      }

      case 'DECLARE_CURSOR': {
        if (!state.cursors) state.cursors = {};
        state.cursors[node.cursorName] = {
          selectSql: node.selectSql,
          rows: [],
          index: 0,
          isOpen: false
        };
        break;
      }

      case 'OPEN_CURSOR': {
        const cur = state.cursors && state.cursors[node.cursorName];
        if (!cur) throw new Error(`Cursor '${node.cursorName}' non dichiarato.`);
        const finalSelect = this.ctx.normalizeSql(this._substituteVariables(cur.selectSql, state.localVars, state));
        const res = dbInstance.exec(finalSelect);
        cur.rows = res.length ? res[0].values : [];
        cur.index = 0;
        cur.isOpen = true;
        break;
      }

      case 'FETCH_CURSOR': {
        const cur = state.cursors && state.cursors[node.cursorName];
        if (!cur || !cur.isOpen) throw new Error(`Cursor '${node.cursorName}' non aperto.`);
        if (cur.index >= cur.rows.length) {
          const notFoundHandler = [...state.handlers].reverse().find(h => h.condition === 'NOT FOUND');
          if (notFoundHandler) {
            this._executeStatements(notFoundHandler.bodyAst, state);
            if (notFoundHandler.action === 'EXIT') state.returned = true;
          } else {
            throw new Error(`No data - zero rows fetched, selected, or processed (NOT FOUND)`);
          }
        } else {
          const row = cur.rows[cur.index++];
          node.targetVars.forEach((tv, idx) => {
            const val = idx < row.length ? row[idx] : null;
            if (tv.startsWith('@')) this.ctx.sessionVars[tv.slice(1).toLowerCase()] = val;
            else state.localVars[tv.toLowerCase()] = val;
          });
        }
        break;
      }

      case 'CLOSE_CURSOR': {
        const cur = state.cursors && state.cursors[node.cursorName];
        if (!cur) throw new Error(`Cursor '${node.cursorName}' non dichiarato.`);
        cur.isOpen = false;
        cur.rows = [];
        cur.index = 0;
        break;
      }

      case 'SIGNAL': {
        const msgVal = this._evalScalarExpression(node.messageExpr, state.localVars, state);
        throw new Error(`[SQLSTATE ${node.sqlState}] ${msgVal}`);
      }

      case 'SET': {
        const assignments = this._splitTopLevelCommas(node.assignPart);
        assignments.forEach(item => {
          const eqIdx = item.indexOf('=');
          if (eqIdx === -1) throw new Error(`Assegnazione SET non valida: ${item}`);
          const target = item.slice(0, eqIdx).trim();
          const expr = item.slice(eqIdx + 1).trim();
          const val = this._evalScalarExpression(expr, state.localVars, state);
          const newColMatch = target.match(/^NEW\.([`"']?)([a-zA-Z0-9_]+)\1$/i);
          if (newColMatch) {
            if (!state.triggerContext || !state.triggerContext.newRow) {
              throw new Error(`Riferimento NEW.${newColMatch[2]} valido solo dentro un trigger INSERT o UPDATE.`);
            }
            if (state.triggerContext.timing !== 'BEFORE') {
              throw new Error(`Impossibile modificare NEW.${newColMatch[2]} in un trigger AFTER.`);
            }
            const colKey = Object.keys(state.triggerContext.newRow).find(
              k => k.toLowerCase() === newColMatch[2].toLowerCase()
            ) || newColMatch[2];
            state.triggerContext.newRow[colKey] = val;
          } else if (target.startsWith('@')) {
            this.ctx.sessionVars[target.slice(1).toLowerCase()] = val;
          } else {
            state.localVars[target.toLowerCase()] = val;
          }
        });
        break;
      }

      case 'RETURN': {
        state.returnValue = this._evalScalarExpression(node.expr, state.localVars, state);
        state.returned = true;
        break;
      }

      case 'IF': {
        let matched = false;
        for (const branch of node.branches) {
          const isTrue = Boolean(this._evalScalarExpression(branch.condition, state.localVars, state));
          if (isTrue) {
            matched = true;
            this._executeStatements(branch.bodyAst, state);
            break;
          }
        }
        if (!matched && node.elseBody) {
          this._executeStatements(node.elseBody, state);
        }
        break;
      }

      case 'CASE': {
        let matched = false;
        const baseVal = node.baseExpr !== null
          ? this._evalScalarExpression(node.baseExpr, state.localVars, state)
          : null;
        for (const branch of node.branches) {
          let isTrue = false;
          if (node.baseExpr !== null) {
            const cmpVal = this._evalScalarExpression(branch.whenExpr, state.localVars, state);
            isTrue = (baseVal === cmpVal);
          } else {
            isTrue = Boolean(this._evalScalarExpression(branch.whenExpr, state.localVars, state));
          }
          if (isTrue) {
            matched = true;
            this._executeStatements(branch.bodyAst, state);
            break;
          }
        }
        if (!matched && node.elseBody) {
          this._executeStatements(node.elseBody, state);
        }
        break;
      }

      case 'LEAVE': {
        state.loopSignal = { kind: 'LEAVE', label: node.label || null };
        break;
      }

      case 'ITERATE': {
        state.loopSignal = { kind: 'ITERATE', label: node.label || null };
        break;
      }

      case 'LOOP': {
        let guardCounter = 0;
        const MAX_ITERATIONS = 10000;
        while (!state.returned) {
          guardCounter++;
          if (guardCounter > MAX_ITERATIONS) {
            throw new Error(`Ciclo LOOP interrotto: superato il limite di sicurezza di ${MAX_ITERATIONS} iterazioni.`);
          }
          this._executeStatements(node.bodyAst, state);
          if (state.loopSignal) {
            const sig = state.loopSignal;
            if (!sig.label || sig.label === node.label) {
              state.loopSignal = null;
              if (sig.kind === 'LEAVE') break;
              if (sig.kind === 'ITERATE') continue;
            } else {
              break;
            }
          }
        }
        break;
      }

      case 'WHILE': {
        let guardCounter = 0;
        const MAX_ITERATIONS = 10000;
        while (!state.returned && Boolean(this._evalScalarExpression(node.condition, state.localVars, state))) {
          guardCounter++;
          if (guardCounter > MAX_ITERATIONS) {
            throw new Error(`Ciclo WHILE interrotto: superato il limite di sicurezza di ${MAX_ITERATIONS} iterazioni.`);
          }
          this._executeStatements(node.bodyAst, state);
          if (state.loopSignal) {
            const sig = state.loopSignal;
            if (!sig.label || sig.label === node.label) {
              state.loopSignal = null;
              if (sig.kind === 'LEAVE') break;
              if (sig.kind === 'ITERATE') continue;
            } else {
              break;
            }
          }
        }
        break;
      }

      case 'REPEAT': {
        let guardCounter = 0;
        const MAX_ITERATIONS = 10000;
        do {
          if (state.returned) break;
          guardCounter++;
          if (guardCounter > MAX_ITERATIONS) {
            throw new Error(`Ciclo REPEAT interrotto: superato il limite di sicurezza di ${MAX_ITERATIONS} iterazioni.`);
          }
          this._executeStatements(node.bodyAst, state);
          if (state.loopSignal) {
            const sig = state.loopSignal;
            if (!sig.label || sig.label === node.label) {
              state.loopSignal = null;
              if (sig.kind === 'LEAVE') break;
              if (sig.kind === 'ITERATE') continue;
            } else {
              break;
            }
          }
        } while (!state.returned && !Boolean(this._evalScalarExpression(node.condition, state.localVars, state)));
        break;
      }

      case 'START_TRANSACTION': {
        if (!state.inTransaction) {
          dbInstance.run('BEGIN TRANSACTION;');
          state.inTransaction = true;
        }
        break;
      }

      case 'COMMIT': {
        if (state.inTransaction) {
          dbInstance.run('COMMIT;');
          state.inTransaction = false;
        }
        break;
      }

      case 'ROLLBACK': {
        if (state.inTransaction) {
          dbInstance.run('ROLLBACK;');
          state.inTransaction = false;
        }
        break;
      }

      case 'SQL': {
        let sql = (node.sql || node.rawSql || '').trim();
        if (!sql) break;

        // Supporto a chiamate annidate CALL proc(...) dentro Stored Procedure o Trigger
        if (/^CALL\s+/i.test(sql)) {
          this._handleCallProcedure(sql.replace(/;+\s*$/, '').trim(), 0, state);
          break;
        }

        // Rimuove eventuale clausola FOR UPDATE non supportata in SQLite
        sql = sql.replace(/\bFOR\s+UPDATE\b/gi, '').trim();

        // Gestione SELECT col1, col2 INTO var1, var2 FROM ...
        const selectIntoMatch = sql.match(/^SELECT\s+([\s\S]+?)\s+INTO\s+([@a-zA-Z0-9_,\s]+?)\s+(FROM\s+[\s\S]+)$/i);
        if (selectIntoMatch) {
          const colsExpr = selectIntoMatch[1].trim();
          const targetVars = selectIntoMatch[2].split(',').map(v => v.trim()).filter(Boolean);
          const fromClause = selectIntoMatch[3].trim();
          const rewrittenSelect = `SELECT ${colsExpr} ${fromClause}`;
          const finalSelect = this.ctx.normalizeSql(this._substituteVariables(rewrittenSelect, state.localVars, state));
          const res = this._execSafeSql(dbInstance, finalSelect, typeof state !== 'undefined' ? state : null);
          if (!res.length || res[0].values.length === 0) {
            targetVars.forEach(tv => {
              if (tv.startsWith('@')) this.ctx.sessionVars[tv.slice(1).toLowerCase()] = null;
              else state.localVars[tv.toLowerCase()] = null;
            });
          } else {
            const row = res[0].values[0];
            targetVars.forEach((tv, idx) => {
              const val = idx < row.length ? row[idx] : null;
              if (tv.startsWith('@')) this.ctx.sessionVars[tv.slice(1).toLowerCase()] = val;
              else state.localVars[tv.toLowerCase()] = val;
            });
          }
          break;
        }

        // Esecuzione comando SQL generico con sostituzione variabili locali + @sessione
        const finalSql = this.ctx.normalizeSql(this._substituteVariables(sql, state.localVars, state));
        const _trimmedFinal = finalSql
          .replace(/\/\*[\s\S]*?\*\//g, ' ')
          .replace(/--[^\r\n]*/g, '')
          .replace(/;+\s*$/, '')
          .trim();

        if (/^IF\b/i.test(_trimmedFinal) && /\bEND\s+IF$/i.test(_trimmedFinal)) {
          const _runtimeIfNode = this._parseIfBlock(_trimmedFinal);
          this._executeNode(_runtimeIfNode, state);
          break;
        }

        if (/^CASE\b/i.test(_trimmedFinal) && /\bEND\s+CASE$/i.test(_trimmedFinal) && typeof this._parseCaseBlock === 'function') {
          const _runtimeCaseNode = this._parseCaseBlock(_trimmedFinal);
          this._executeNode(_runtimeCaseNode, state);
          break;
        }

        const _cmdKw = (_trimmedFinal.split(/\s+/)[0] || '').toUpperCase();
        if (
          this.ctx.executeDmlWithTriggers &&
          ['INSERT', 'UPDATE', 'DELETE'].includes(_cmdKw) &&
          this.hasTriggersForTable &&
          this.ctx.executeDmlWithTriggers(dbInstance, _trimmedFinal, _cmdKw, Boolean(state.inTransaction))
        ) {
          break;
        }

        const results = this._execSafeSql(dbInstance, finalSql, state);

        if (results.length > 0) {
          results.forEach(set => {
            this.ctx.renderResultTable(set.columns, set.values);
          });
        }
        break;
      }
    }
  }

  _evalScalarExpression(expr, localVars, state = null) {
    const interpolated = this._substituteVariables(expr, localVars, state).trim();

    // Se l'espressione contiene una subquery SELECT, usa SQLite (solo fuori da UDF annidate)
    if (/\bSELECT\b/i.test(interpolated)) {
      const dbInstance = this.ctx.getActiveDb();
      const normalized = this.ctx.normalizeSql(interpolated);
      const res = dbInstance.exec(`SELECT (${normalized});`);
      return res.length && res[0].values.length > 0 ? res[0].values[0][0] : null;
    }

    // Valutazione scalare pura in JS (evita rientranza su dbInstance.exec dentro create_function)
    return this._evalPureJsSqlExpr(interpolated);
  }

  _rewriteSqlInOperators(expr) {
    // Riscrive `lhs [NOT] IN (a, b, ...)` fuori dalle stringhe in `helpers.IN_LIST(lhs, [a, b, ...])`
    let s = expr;
    let guard = 0;
    while (/\bIN\s*\(/i.test(s) && guard++ < 50) {
      let inS = false;
      let inD = false;
      let matchPos = -1;
      let isNot = false;
      let openParen = -1;

      for (let i = 0; i < s.length; i++) {
        const ch = s[i];
        const prev = i > 0 ? s[i - 1] : '';
        if (ch === "'" && !inD && prev !== '\\') inS = !inS;
        else if (ch === '"' && !inS && prev !== '\\') inD = !inD;
        if (inS || inD) continue;

        if (i === 0 || !/[a-zA-Z0-9_]/.test(prev)) {
          const m = s.slice(i).match(/^(NOT\s+)?IN\s*\(/i);
          if (m) {
            matchPos = i;
            isNot = Boolean(m[1]);
            openParen = i + m[0].length - 1;
            break;
          }
        }
      }

      if (matchPos === -1) break;

      // Trova la parentesi chiusa corrispondente
      let depth = 1;
      let pInS = false;
      let pInD = false;
      let closeParen = -1;
      for (let j = openParen + 1; j < s.length; j++) {
        const ch = s[j];
        const prev = j > 0 ? s[j - 1] : '';
        if (ch === "'" && !pInD && prev !== '\\') pInS = !pInS;
        else if (ch === '"' && !pInS && prev !== '\\') pInD = !pInD;
        if (pInS || pInD) continue;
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

      // Estrae l'operando sinistro risalendo fino all'inizio dell'espressione/operatore booleano
      const before = s.slice(0, matchPos);
      let lhsStart = 0;
      let bDepth = 0;
      let bInS = false;
      let bInD = false;
      for (let k = before.length - 1; k >= 0; k--) {
        const ch = before[k];
        const prev = k > 0 ? before[k - 1] : '';
        if (ch === "'" && !bInD && prev !== '\\') bInS = !bInS;
        else if (ch === '"' && !bInS && prev !== '\\') bInD = !bInD;
        if (bInS || bInD) continue;
        if (ch === ')') bDepth++;
        else if (ch === '(') {
          if (bDepth === 0) {
            lhsStart = k + 1;
            break;
          }
          bDepth--;
        } else if (bDepth === 0) {
          const sub = before.slice(0, k + 1);
          /* [PATCH: ROUTINES_IN_AND_FLOAT_PRECISION_V1] */
          const opM = sub.match(/(?:&&|\|\||\bAND|\bOR|\bTHEN|\bELSE|\bWHEN|\bCASE|,|=|<|>|!|\?)\s*$/i);
          if (opM) {
            lhsStart = k + 1;
            break;
          }
        }
      }

      const lhs = before.slice(lhsStart).trim();
      const listInside = s.slice(openParen + 1, closeParen).trim();
      const replacement = `${isNot ? '!' : ''}helpers.IN_LIST(${lhs}, [${listInside}])`;
      s = before.slice(0, lhsStart) + replacement + s.slice(closeParen + 1);
    }
    return s;
  }

  _evalPureJsSqlExpr(sqlExpr) {
    // Se l'espressione scalare contiene `CASE ... END`, delega direttamente a SQLite
    if (/\bCASE\b[\s\S]*\bEND\b/i.test(sqlExpr)) {
      const dbInst = this.ctx && this.ctx.getActiveDb ? this.ctx.getActiveDb() : null;
      if (dbInst) {
        const normalized = this.ctx.normalizeSql ? this.ctx.normalizeSql(sqlExpr) : sqlExpr;
        const res = dbInst.exec(`SELECT (${normalized});`);
        return (res.length && res[0].values.length > 0) ? (res[0].values[0][0] ?? null) : null;
      }
    }
    /* [PATCH: ROUTINES_EVAL_IN_ORDER_V2] */
    const helpers = {
      IN_LIST: (lhs, arr) => {
        if (lhs === null || lhs === undefined || !Array.isArray(arr)) return false;
        return arr.some(v => v !== null && v !== undefined && lhs == v);
      },
      CALL_UDF: (fnName, ...args) => {
        const dbInst = this.ctx.getActiveDb();
        const sqlArgs = args.map(a => this.ctx.toSqlLiteral(a)).join(', ');
        const res = dbInst.exec(`SELECT "${fnName}"(${sqlArgs});`);
        return (res.length && res[0].values.length) ? res[0].values[0][0] : null;
      },
      ROUND: (val, dec = 0) => {
        if (val === null || val === undefined) return null;
        const factor = Math.pow(10, Number(dec) || 0);
        return Math.round(Number(val) * factor) / factor;
      },
      FLOOR: (v) => (v === null ? null : Math.floor(Number(v))),
      CEIL: (v) => (v === null ? null : Math.ceil(Number(v))),
      CEILING: (v) => (v === null ? null : Math.ceil(Number(v))),
      ABS: (v) => (v === null ? null : Math.abs(Number(v))),
      COALESCE: (...args) => args.find(a => a !== null && a !== undefined) ?? null,
      IFNULL: (a, b) => (a !== null && a !== undefined ? a : b),
      IF: (cond, tVal, fVal) => (cond ? tVal : fVal),
      CONCAT: (...args) => args.map(a => (a === null || a === undefined ? '' : String(a))).join(''),
      LENGTH: (s) => (s === null || s === undefined ? null : String(s).length),
      CHAR_LENGTH: (s) => (s === null || s === undefined ? null : String(s).length),
      UPPER: (s) => (s === null || s === undefined ? null : String(s).toUpperCase()),
      LOWER: (s) => (s === null || s === undefined ? null : String(s).toLowerCase()),
      TRIM: (s) => (s === null || s === undefined ? null : String(s).trim()),
      SUBSTRING: (s, pos, len) => {
        if (s === null || s === undefined) return null;
        const str = String(s);
        const start = pos > 0 ? pos - 1 : Math.max(0, str.length + pos);
        return len !== undefined ? str.slice(start, start + len) : str.slice(start);
      },
      SUBSTR: (s, pos, len) => helpers.SUBSTRING(s, pos, len),
      /* [PATCH: ROUTINES_LAST_INSERT_ID_V1] */
      LAST_INSERT_ID: (...args) => {
        if (typeof setLastInsertIdForDb === 'function' && args.length >= 1) {
          return setLastInsertIdForDb(args[0]);
        }
        return typeof getLastInsertIdForDb === 'function' ? getLastInsertIdForDb() : 0;
      },
      LPAD: (str, len, pad) => {
        if (str === null || str === undefined || len === null || pad === null || pad === undefined) return null;
        const s = String(str);
        const targetLen = Number(len);
        if (!Number.isFinite(targetLen) || targetLen < 0) return null;
        if (s.length >= targetLen) return s.slice(0, targetLen);
        const p = String(pad);
        if (p.length === 0) return '';
        return p.repeat(Math.ceil((targetLen - s.length) / p.length)).slice(0, targetLen - s.length) + s;
      },
      RPAD: (str, len, pad) => {
        if (str === null || str === undefined || len === null || pad === null || pad === undefined) return null;
        const s = String(str);
        const targetLen = Number(len);
        if (!Number.isFinite(targetLen) || targetLen < 0) return null;
        if (s.length >= targetLen) return s.slice(0, targetLen);
        const p = String(pad);
        if (p.length === 0) return '';
        return s + p.repeat(Math.ceil((targetLen - s.length) / p.length)).slice(0, targetLen - s.length);
      },
      LEAST: (...args) => (args.some(a => a === null || a === undefined) ? null : args.reduce((m, v) => (v < m ? v : m))),
      GREATEST: (...args) => (args.some(a => a === null || a === undefined) ? null : args.reduce((m, v) => (v > m ? v : m))),
      NOW: () => new Date().toISOString().slice(0, 19).replace('T', ' '),
      CURDATE: () => new Date().toISOString().slice(0, 10)
    };

    // Traduce operatori SQL in espressione JS sicura fuori dalle stringhe
    let jsCode = '';
    let i = 0;
    let _safetySteps = 0;
    while (i < sqlExpr.length) {
      if (++_safetySteps > 50000) {
        throw new Error(`Loop rilevato nel parser espressioni su: ${sqlExpr}`);
      }
      const ch = sqlExpr[i];
      if (ch === "'" || ch === '"') {
        const quote = ch;
        let strLit = quote;
        i++;
        while (i < sqlExpr.length) {
          const c = sqlExpr[i];
          if (c === quote && sqlExpr[i + 1] === quote) {
            strLit += '\\' + quote;
            i += 2;
            continue;
          }
          if (c === quote && sqlExpr[i - 1] !== '\\') {
            strLit += quote;
            i++;
            break;
          }
          strLit += c;
          i++;
        }
        jsCode += strLit;
        continue;
      }

      const rest = sqlExpr.slice(i);
      const prev = i > 0 ? sqlExpr[i - 1] : '';
      const atWordBoundary = (i === 0 || !/[a-zA-Z0-9_]/.test(prev));

      if (atWordBoundary) {
        let m;
        if ((m = rest.match(/^IS\s+NOT\s+NULL\b/i))) {
          jsCode += ' !== null ';
          i += m[0].length;
          continue;
        }
        if ((m = rest.match(/^IS\s+NULL\b/i))) {
          jsCode += ' === null ';
          i += m[0].length;
          continue;
        }
        if ((m = rest.match(/^AND\b/i))) {
          jsCode += ' && ';
          i += m[0].length;
          continue;
        }
        if ((m = rest.match(/^OR\b/i))) {
          jsCode += ' || ';
          i += m[0].length;
          continue;
        }
        if ((m = rest.match(/^NOT\b/i))) {
          jsCode += ' !';
          i += m[0].length;
          continue;
        }
        if ((m = rest.match(/^NULL\b/i))) {
          jsCode += 'null';
          i += m[0].length;
          continue;
        }
        if ((m = rest.match(/^TRUE\b/i))) {
          jsCode += 'true';
          i += m[0].length;
          continue;
        }
        if ((m = rest.match(/^FALSE\b/i))) {
          jsCode += 'false';
          i += m[0].length;
          continue;
        }
        if ((m = rest.match(/^([a-zA-Z_][a-zA-Z0-9_]*)\s*(?=\()/))) {
          const fnUpper = m[1].toUpperCase();
          if (Object.prototype.hasOwnProperty.call(helpers, fnUpper)) {
            jsCode += `helpers.${fnUpper}`;
            i += m[1].length;
            continue;
          }
        }
      }

      if (rest.startsWith('<>') || rest.startsWith('!=')) {
        jsCode += ' != ';
        i += 2;
        continue;
      }
      if (ch === '=' && prev !== '<' && prev !== '>' && prev !== '!' && sqlExpr[i + 1] !== '=') {
        jsCode += ' == ';
        i++;
        continue;
      }

      jsCode += ch;
      i++;
    }

    try {
      const _udfStore = this.getDbStore();
      if (_udfStore && _udfStore.functions) {
        const _udfKeys = Object.keys(_udfStore.functions);
        if (_udfKeys.length > 0) {
          let _out = '';
          let _inS = false;
          let _inD = false;
          let _idx = 0;
          while (_idx < jsCode.length) {
            const _c = jsCode[_idx];
            const _p = _idx > 0 ? jsCode[_idx - 1] : '';
            if (_c === "'" && !_inD && _p !== '\\') _inS = !_inS;
            if (_c === '"' && !_inS && _p !== '\\') _inD = !_inD;
            if (!_inS && !_inD && (_idx === 0 || !/[a-zA-Z0-9_.]/.test(_p))) {
              const _sub = jsCode.slice(_idx);
              const _m = _sub.match(/^([a-zA-Z_][a-zA-Z0-9_]*)\s*\(\s*(\))?/);
              if (_m && Object.prototype.hasOwnProperty.call(_udfStore.functions, _m[1].toLowerCase())) {
                const _fnLow = _m[1].toLowerCase();
                _out += _m[2] ? `helpers.CALL_UDF('${_fnLow}')` : `helpers.CALL_UDF('${_fnLow}', `;
                _idx += _m[0].length;
                continue;
              }
            }
            _out += _c;
            _idx++;
          }
          jsCode = _out;
        }
      }
      const fn = new Function('helpers', `return (${this._rewriteSqlInOperators(jsCode)});`);
      const out = fn(helpers);
      if (typeof out === 'number' && Number.isFinite(out) && !Number.isInteger(out)) {
        return Math.round(out * 1e10) / 1e10;
      }
      return out === undefined ? null : out;
    } catch (e) {
      /* [PATCH: SQLITE_EXPR_FALLBACK_V1] */
      // Fallback su SQLite per costrutti SQL puri (es. CAST(x AS CHAR), CASE WHEN, EXTRACT, ecc.)
      try {
        const dbInst = this.ctx && this.ctx.getActiveDb ? this.ctx.getActiveDb() : null;
        if (dbInst) {
          const normalized = this.ctx.normalizeSql ? this.ctx.normalizeSql(sqlExpr) : sqlExpr;
          const res = dbInst.exec(`SELECT (${normalized});`);
          if (res.length && res[0].values.length > 0) {
            const val = res[0].values[0][0];
            return val === undefined ? null : val;
          }
          return null;
        }
      } catch (sqlErr) {
        throw new Error(`Impossibile valutare l'espressione "${sqlExpr}": ${sqlErr.message || e.message}`);
      }
      throw new Error(`Impossibile valutare l'espressione "${sqlExpr}": ${e.message}`);
    }
  }

  _substituteVariables(sql, localVars, state = null) {
    let result = '';
    let inSingle = false;
    let inDouble = false;
    let inBacktick = false;
    let i = 0;

    while (i < sql.length) {
      const ch = sql[i];
      const prev = i > 0 ? sql[i - 1] : '';

      if (ch === "'" && !inDouble && !inBacktick && prev !== '\\') inSingle = !inSingle;
      if (ch === '"' && !inSingle && !inBacktick && prev !== '\\') inDouble = !inDouble;
      if (ch === '`' && !inSingle && !inDouble) inBacktick = !inBacktick;

      if (!inSingle && !inDouble && !inBacktick) {
        // Riferimenti NEW.colonna / OLD.colonna nei Trigger
        if (state && state.triggerContext && (i === 0 || !/[a-zA-Z0-9_.]/.test(prev))) {
          const trigRef = sql.slice(i).match(/^(NEW|OLD)\.([`"']?)([a-zA-Z0-9_]+)\2/i);
          if (trigRef) {
            const qual = trigRef[1].toUpperCase();
            const colName = trigRef[3].toLowerCase();
            const rowObj = qual === 'NEW' ? state.triggerContext.newRow : state.triggerContext.oldRow;
            if (!rowObj) {
              throw new Error(`Riferimento ${qual}.${trigRef[3]} non disponibile per eventi ${state.triggerContext.event}.`);
            }
            const matchedKey = Object.keys(rowObj).find(k => k.toLowerCase() === colName);
            const val = matchedKey !== undefined ? rowObj[matchedKey] : null;
            result += this.ctx.toSqlLiteral(val);
            i += trigRef[0].length;
            continue;
          }
        }

        // Variabile di sessione @var
        if (ch === '@' && sql[i + 1] !== '@') {
          const m = sql.slice(i).match(/^@([a-zA-Z0-9_.$]+)/);
          if (m) {
            const key = m[1].toLowerCase();
            const val = Object.prototype.hasOwnProperty.call(this.ctx.sessionVars, key)
              ? this.ctx.sessionVars[key]
              : null;
            result += this.ctx.toSqlLiteral(val);
            i += m[0].length;
            continue;
          }
        }

        // Identificatore: verifica se corrisponde a una variabile locale o parametro
        if (/[a-zA-Z_]/.test(ch) && (i === 0 || !/[a-zA-Z0-9_.]/.test(prev))) {
          const m = sql.slice(i).match(/^([a-zA-Z_][a-zA-Z0-9_]*)/);
          if (m) {
            const ident = m[1];
            const lower = ident.toLowerCase();
            const after = sql[i + ident.length] || '';
            // Evita di sostituire nomi di funzioni seguiti da '('
            if (after !== '(' && Object.prototype.hasOwnProperty.call(localVars, lower)) {
              result += this.ctx.toSqlLiteral(localVars[lower]);
              i += ident.length;
              continue;
            }
          }
        }
      }

      result += ch;
      i++;
    }

    return result;
  }
}