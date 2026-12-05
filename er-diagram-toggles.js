/* er-diagram-toggles.js — Bottoni bistabili/tri-stato non distruttivi per il diagramma ER nativo */
(function initNonDestructiveErToggles() {
  const state = {
    showUnique: true,     // UX
    showIndexes: true,    // IX
    showTypes: true,      // Tipi colonna
    showNullable: true,   // Nullabilità (NN / NULL)
    gridMode: 'lines'     // 'lines' | 'dots' | 'none'
  };

  function getActiveDbInstance() {
    if (typeof getActiveDb === 'function') return getActiveDb();
    if (typeof databases !== 'undefined' && typeof activeDbName !== 'undefined' && databases[activeDbName]) {
      return databases[activeDbName].db || databases[activeDbName];
    }
    return null;
  }

  function extractIdent(raw) {
    if (!raw) return '';
    const cleaned = String(raw).replace(/^[^a-zA-Z0-9_]+/, '').trim();
    const m = cleaned.match(/^([a-zA-Z0-9_]+)/);
    return m ? m[1] : '';
  }

  function findErRootContainer() {
    return (
      document.getElementById('erDiagramContainer') ||
      document.getElementById('schemaDiagramContainer') ||
      document.getElementById('erContainer') ||
      document.getElementById('diagramContainer') ||
      document.querySelector('[id*="diagram" i], [id*="schema" i]')
    );
  }

  function collectTableColumnsMeta(dbInst) {
    const meta = {};
    if (!dbInst) return meta;

    let tablesRes = [];
    try {
      tablesRes = dbInst.exec("SELECT name, sql FROM sqlite_master WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%';");
    } catch (_) {
      return meta;
    }
    if (!tablesRes.length || !tablesRes[0].values) return meta;

    tablesRes[0].values.forEach(([tName, ddlSql]) => {
      const safeTbl = String(tName).replace(/"/g, '""');
      const cols = {};

      try {
        const cRes = dbInst.exec(`PRAGMA table_info("${safeTbl}");`);
        if (cRes.length && cRes[0].values) {
          cRes[0].values.forEach(c => {
            cols[String(c[1]).toLowerCase()] = {
              name: c[1],
              type: c[2] || 'ANY',
              notNull: c[3] === 1,
              pk: c[5] > 0,
              ux: false,
              ix: false
            };
          });
        }
      } catch (_) {}

      try {
        const iRes = dbInst.exec(`PRAGMA index_list("${safeTbl}");`);
        if (iRes.length && iRes[0].values) {
          iRes[0].values.forEach(ir => {
            const idxName = ir[1];
            const isUnique = ir[2] === 1;
            const origin = ir[3]; // 'pk', 'u', 'c'
            if (!idxName) return;
            const iiRes = dbInst.exec(`PRAGMA index_info("${String(idxName).replace(/"/g, '""')}");`);
            if (iiRes.length && iiRes[0].values) {
              iiRes[0].values.forEach(ii => {
                const colKey = String(ii[2] || '').toLowerCase();
                if (cols[colKey]) {
                  if (isUnique && origin !== 'pk') cols[colKey].ux = true;
                  if (origin === 'c' || !isUnique) cols[colKey].ix = true;
                }
              });
            }
          });
        }
      } catch (_) {}

      // Rilevamento aggiuntivo dal DDL per vincoli UNIQUE inline o indici espliciti
      if (ddlSql) {
        const uqInlineRx = /[`"]?([a-zA-Z0-9_]+)[`"]?\s+[a-zA-Z0-9_(),\s]+?\bUNIQUE\b/gi;
        let m;
        while ((m = uqInlineRx.exec(String(ddlSql))) !== null) {
          const k = m[1].toLowerCase();
          if (cols[k] && !cols[k].pk) cols[k].ux = true;
        }
      }

      meta[String(tName).toLowerCase()] = cols;
    });

    return meta;
  }

  function applyGridMode(erRoot) {
    if (!erRoot) return;
    const targets = [erRoot, erRoot.parentElement, erRoot.querySelector('svg')].filter(Boolean);
    targets.forEach(el => {
      el.classList.remove('er-grid-lines', 'er-grid-dots', 'er-grid-none');
      el.classList.add(`er-grid-${state.gridMode}`);
    });
  }

  let renderGuard = false;
  function updateErSvgDetails() {
    if (renderGuard) return;
    const erRoot = findErRootContainer();
    if (!erRoot) return;

    renderGuard = true;
    try {
      applyGridMode(erRoot);

      const svg = erRoot.querySelector('svg');
      if (!svg) return;

      const dbInst = getActiveDbInstance();
      const metaByTable = collectTableColumnsMeta(dbInst);

      svg.querySelectorAll('g').forEach(g => {
        const texts = Array.from(g.querySelectorAll(':scope > text'));
        if (texts.length < 2) return;

        const titleEl = texts[0];
        const tblKey = extractIdent(titleEl.textContent || '').toLowerCase();
        const tblCols = metaByTable[tblKey];
        if (!tblCols) return;

        // 1. Piccola icona tabella a sinistra del titolo del rettangolo
        if (!g.querySelector('.er-native-tbl-icon')) {
          const origTitleX = parseFloat(titleEl.getAttribute('x') || '12');
          const origTitleY = parseFloat(titleEl.getAttribute('y') || '18');
          if (origTitleX < 25) {
            titleEl.setAttribute('x', String(origTitleX + 15));
          }

          const ns = 'http://www.w3.org/2000/svg';
          const iconG = document.createElementNS(ns, 'g');
          iconG.setAttribute('class', 'er-native-tbl-icon');
          iconG.setAttribute('transform', `translate(${Math.max(7, origTitleX - 1)}, ${Math.max(5, origTitleY - 10)})`);

          const r = document.createElementNS(ns, 'rect');
          r.setAttribute('width', '11');
          r.setAttribute('height', '11');
          r.setAttribute('rx', '1.8');
          r.setAttribute('fill', 'none');
          r.setAttribute('stroke', 'var(--accent, #38bdf8)');
          r.setAttribute('stroke-width', '1.2');
          iconG.appendChild(r);

          const hLine = document.createElementNS(ns, 'line');
          hLine.setAttribute('x1', '0');
          hLine.setAttribute('y1', '3.8');
          hLine.setAttribute('x2', '11');
          hLine.setAttribute('y2', '3.8');
          hLine.setAttribute('stroke', 'var(--accent, #38bdf8)');
          hLine.setAttribute('stroke-width', '1.1');
          iconG.appendChild(hLine);

          const vLine = document.createElementNS(ns, 'line');
          vLine.setAttribute('x1', '3.8');
          vLine.setAttribute('y1', '3.8');
          vLine.setAttribute('x2', '3.8');
          vLine.setAttribute('y2', '11');
          vLine.setAttribute('stroke', 'var(--accent, #38bdf8)');
          vLine.setAttribute('stroke-width', '1');
          iconG.appendChild(vLine);

          g.insertBefore(iconG, titleEl);
        }

        // 2. Aggiorna etichette UX, IX, Tipo e Nullabilità senza spostare il box
        const colTexts = texts.slice(1);

        // Prima associa ad ogni testo destro (text-anchor="end") il nome colonna della stessa riga Y
        colTexts.forEach(tEl => {
          if (!tEl.dataset.v36Orig) {
            tEl.dataset.v36Orig = tEl.textContent || '';
          }
          if (tEl.getAttribute('text-anchor') !== 'end') {
            const rawLeft = tEl.dataset.v36Orig.replace(/^\[[^\]]+\]\s*/, '');
            const cleanCol = extractIdent(rawLeft).toLowerCase();
            if (tblCols[cleanCol]) {
              tEl.dataset.v36Col = cleanCol;
              const rowY = tEl.getAttribute('y');
              colTexts.forEach(sib => {
                if (sib !== tEl && sib.getAttribute('y') === rowY && sib.getAttribute('text-anchor') === 'end') {
                  sib.dataset.v36Col = cleanCol;
                }
              });
            }
          }
        });

        colTexts.forEach(tEl => {
          const orig = tEl.dataset.v36Orig || tEl.textContent || '';
          const colKey = tEl.dataset.v36Col || '';
          const cInfo = colKey ? tblCols[colKey] : null;
          const isRightSide = tEl.getAttribute('text-anchor') === 'end';

          if (isRightSide) {
            const parts = [];
            if (state.showTypes) {
              const typeStr = cInfo
                ? cInfo.type
                : orig.replace(/\b(?:NOT\s+NULL|NULL|NN)\b/gi, '').trim();
              if (typeStr) parts.push(typeStr);
            }
            if (state.showNullable) {
              if (cInfo) {
                parts.push(cInfo.notNull ? 'NN' : 'NULL');
              } else if (/\b(?:NOT\s+NULL|NN)\b/i.test(orig)) {
                parts.push('NN');
              } else if (/\bNULL\b/i.test(orig)) {
                parts.push('NULL');
              }
            }
            tEl.textContent = parts.join(' ');
            tEl.style.display = parts.length ? '' : 'none';
          } else if (cInfo) {
            // Rimuove eventuali vecchi suffissi [UX]/[IX] aggiunti da cicli precedenti
            let baseText = orig
              .replace(/\s*\[(?:UX|IX|UQ|IDX)(?:\/(?:UX|IX|UQ|IDX))*\]\s*$/i, '')
              .trim();

            const badges = [];
            if (state.showUnique && cInfo.ux && !/\b(?:UX|UQ)\b/.test(baseText)) {
              badges.push('UX');
            }
            if (state.showIndexes && cInfo.ix && !/\b(?:IX|IDX)\b/.test(baseText)) {
              badges.push('IX');
            }

            if (!state.showUnique) {
              baseText = baseText.replace(/\b(?:UX|UQ)\b\/?|\/?\b(?:UX|UQ)\b/g, '');
            }
            if (!state.showIndexes) {
              baseText = baseText.replace(/\b(?:IX|IDX)\b\/?|\/?\b(?:IX|IDX)\b/g, '');
            }
            baseText = baseText.replace(/\[\s*\]\s*/g, '').trim();

            tEl.textContent = badges.length ? `${baseText} [${badges.join('/')}]` : baseText;
          }
        });
      });
    } finally {
      renderGuard = false;
    }
  }

  function findDiagramToolbar(erRoot) {
    if (!erRoot) return null;
    // Risale fino al pannello della vista schema/diagramma e cerca la barra dei pulsanti nativa
    let parent = erRoot.parentElement;
    for (let i = 0; i < 3 && parent; i++) {
      const candidate = parent.querySelector(
        '.er-controls, .schema-toolbar, .diagram-toolbar, .er-toolbar, .panel-toolbar, .view-toolbar'
      );
      if (candidate) return candidate;

      // In alternativa cerca un contenitore fratelli di erRoot che contenga <button>
      for (const sibling of Array.from(parent.children)) {
        if (sibling !== erRoot && !sibling.contains(erRoot) && sibling.querySelector('button')) {
          return sibling;
        }
      }
      parent = parent.parentElement;
    }
    return null;
  }

  function mountTogglesToolbar() {
    const erRoot = findErRootContainer();
    if (!erRoot) return;
    if (document.getElementById('erCustomTogglesBar')) return;

    const nativeToolbar = findDiagramToolbar(erRoot);

    const gridMeta = {
      lines: {
        title: 'Griglia: Reticolo (clicca per Griglia punteggiata)',
        svg: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><rect x="2" y="2" width="12" height="12" rx="1"/><path d="M6 2v12M10 2v12M2 6h12M2 10h12"/></svg>'
      },
      dots: {
        title: 'Griglia: Punteggiata (clicca per Nessuna griglia)',
        svg: '<svg viewBox="0 0 16 16" fill="currentColor"><circle cx="4" cy="4" r="1.1"/><circle cx="8" cy="4" r="1.1"/><circle cx="12" cy="4" r="1.1"/><circle cx="4" cy="8" r="1.1"/><circle cx="8" cy="8" r="1.1"/><circle cx="12" cy="8" r="1.1"/><circle cx="4" cy="12" r="1.1"/><circle cx="8" cy="12" r="1.1"/><circle cx="12" cy="12" r="1.1"/></svg>'
      },
      none: {
        title: 'Griglia: Nessuna (clicca per Griglia a reticolo)',
        svg: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"><rect x="2" y="2" width="12" height="12" rx="1"/><path d="M3 13L13 3" stroke-opacity="0.55"/></svg>'
      }
    };

    const bar = document.createElement('div');
    bar.id = 'erCustomTogglesBar';
    bar.className = 'er-custom-toggles-bar';
    bar.innerHTML = `
      <button type="button" id="btnErTogUx" class="er-bistable-btn is-pressed" aria-pressed="true" title="Mostra/nascondi vincoli di unicità (UX / UNIQUE)">
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><circle cx="8" cy="8" r="5.5"/><path d="M6 6.2v2.4a2 2 0 0 0 4 0V6.2"/></svg>
      </button>
      <button type="button" id="btnErTogIx" class="er-bistable-btn is-pressed" aria-pressed="true" title="Mostra/nascondi indici (IX / INDEX)">
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M3 4h10M3 8h7M3 12h5"/><path d="M12 7l2 2-2 2"/></svg>
      </button>
      <button type="button" id="btnErTogType" class="er-bistable-btn is-pressed" aria-pressed="true" title="Mostra/nascondi tipi dati delle colonne">
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M3 4h10M8 4v9"/></svg>
      </button>
      <button type="button" id="btnErTogNull" class="er-bistable-btn is-pressed" aria-pressed="true" title="Mostra/nascondi nullabilità delle colonne (NN / NULL)">
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><circle cx="8" cy="8" r="4.5"/><path d="M4.2 11.8L11.8 4.2"/></svg>
      </button>
      <button type="button" id="btnErTogGrid" class="er-bistable-btn is-pressed" aria-pressed="true" data-grid-state="lines" title="${gridMeta.lines.title}">
        ${gridMeta.lines.svg}
      </button>
    `;

    if (nativeToolbar) {
      nativeToolbar.appendChild(bar);
    } else if (erRoot.parentElement) {
      erRoot.parentElement.insertBefore(bar, erRoot);
    }

    const bindBistable = (btnId, stateKey) => {
      const btn = document.getElementById(btnId);
      if (!btn) return;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        state[stateKey] = !state[stateKey];
        btn.classList.toggle('is-pressed', state[stateKey]);
        btn.setAttribute('aria-pressed', String(state[stateKey]));
        updateErSvgDetails();
      });
    };

    bindBistable('btnErTogUx', 'showUnique');
    bindBistable('btnErTogIx', 'showIndexes');
    bindBistable('btnErTogType', 'showTypes');
    bindBistable('btnErTogNull', 'showNullable');

    const gridBtn = document.getElementById('btnErTogGrid');
    if (gridBtn) {
      gridBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const order = ['lines', 'dots', 'none'];
        state.gridMode = order[(order.indexOf(state.gridMode) + 1) % order.length];
        const info = gridMeta[state.gridMode];
        gridBtn.innerHTML = info.svg;
        gridBtn.title = info.title;
        gridBtn.dataset.gridState = state.gridMode;
        const active = state.gridMode !== 'none';
        gridBtn.classList.toggle('is-pressed', active);
        gridBtn.setAttribute('aria-pressed', String(active));
        updateErSvgDetails();
      });
    }
  }

  window.addEventListener('DOMContentLoaded', () => {
    mountTogglesToolbar();
    updateErSvgDetails();

    const erRoot = findErRootContainer();
    if (erRoot && typeof MutationObserver !== 'undefined') {
      const obs = new MutationObserver(() => {
        mountTogglesToolbar();
        updateErSvgDetails();
      });
      obs.observe(erRoot, { childList: true, subtree: true });
    }
  });
})();