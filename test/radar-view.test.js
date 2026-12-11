const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const tick = () => new Promise((r) => setImmediate(r));
const plain = (v) => JSON.parse(JSON.stringify(v));
const SOURCE = fs.readFileSync(path.join(__dirname, '../renderer/app.js'), 'utf8');

function fakeEl(props = {}) {
  const cls = new Set(props.cls || []);
  const handlers = {};
  const attrs = {};
  const el = {
    id: props.id || '',
    dataset: props.dataset || {},
    textContent: '',
    title: '',
    clicks: 0,
    classList: {
      add: (c) => cls.add(c),
      remove: (c) => cls.delete(c),
      contains: (c) => cls.has(c),
      toggle: (c, on) => {
        const want = on === undefined ? !cls.has(c) : !!on;
        if (want) cls.add(c);
        else cls.delete(c);
        return want;
      }
    },
    setAttribute: (k, v) => (attrs[k] = String(v)),
    getAttribute: (k) => attrs[k],
    addEventListener: (type, fn) => (handlers[type] = handlers[type] || []).push(fn),
    click() {
      el.clicks++;
      return Promise.all((handlers.click || []).map((fn) => fn({ stopPropagation() {} })));
    },
    querySelectorAll: (sel) => (props.children || []).filter((c) => c.matches(sel)),
    matches: props.matches || (() => false)
  };
  return el;
}

function extract(context, names) {
  for (const name of names) {
    let start = SOURCE.indexOf(`async function ${name}(`);
    if (start < 0) start = SOURCE.indexOf(`function ${name}(`);
    const end = SOURCE.indexOf('\n}', start) + 2;
    assert.ok(start >= 0 && end > start, name);
    vm.runInContext(SOURCE.slice(start, end), context);
  }
}

function constBlock(context, name) {
  const start = SOURCE.indexOf(`const ${name} = {`);
  const end = SOURCE.indexOf('\n};', start) + 3;
  assert.ok(start >= 0 && end > start, name);
  vm.runInContext(SOURCE.slice(start, end).replace(`const ${name}`, `var ${name}`), context);
}

function setup() {
  const btnList = fakeEl({ dataset: { radarView: 'list' }, cls: ['radar-view-btn', 'is-active'], matches: (s) => s === '.radar-view-btn' });
  const btnCols = fakeEl({ dataset: { radarView: 'columns' }, cls: ['radar-view-btn'], matches: (s) => s === '.radar-view-btn' });
  const card = fakeEl({ id: 'radarCard', children: [btnList, btnCols] });
  const els = { radarCard: card };
  for (const id of ['radarHint', 'btnRadarClear', 'btnOpenWatchlist', 'btnClearFlagged', 'btnClearTagged', 'btnClearWatch', 'btnClearRains']) {
    els[id] = fakeEl({ id });
  }
  const colClear = ['flagged', 'tag', 'watch', 'rain'].map((k) =>
    fakeEl({ dataset: { radarClear: k }, matches: (s) => s === '.radar-col-clear[data-radar-clear]' })
  );
  const saved = [];
  const state = { settings: { radarView: 'list' } };
  const context = {
    state,
    $: (id) => els[id] || null,
    modHub: { saveSettings: async (p) => (saved.push(p), { ...state.settings, ...p }) },
    document: {
      querySelector: () => null,
      querySelectorAll: (sel) => {
        if (sel === '.radar-view-btn') return [btnList, btnCols];
        if (sel === '.radar-col-clear[data-radar-clear]') return colClear;
        return [];
      }
    }
  };
  vm.createContext(context);
  constBlock(context, 'RADAR_KINDS');
  constBlock(context, 'RADAR_HINT');
  extract(context, ['radarActiveKind', 'radarView', 'applyRadarView', 'setRadarView', 'wireRadar']);
  context.wireRadar();
  return { context, els, card, btnList, btnCols, colClear, saved, state };
}

test('Radar: Umschalter „Spalten“ speichert die Wahl und schaltet die Ansicht um', async () => {
  const { card, btnCols, btnList, els, saved, state } = setup();
  await btnCols.click();
  await tick();
  assert.equal(card.classList.contains('radar-columns'), true);
  assert.deepEqual(plain(saved), [{ radarView: 'columns' }]);
  assert.equal(state.settings.radarView, 'columns');
  assert.equal(btnCols.getAttribute('aria-pressed'), 'true');
  assert.equal(btnList.getAttribute('aria-pressed'), 'false');
  assert.equal(els.btnRadarClear.textContent, 'Alle leeren');
  assert.match(els.radarHint.textContent, /vier Spalten/);
  await btnList.click();
  await tick();
  assert.equal(card.classList.contains('radar-columns'), false);
  assert.deepEqual(plain(saved.at(-1)), { radarView: 'list' });
  assert.equal(els.btnRadarClear.textContent, 'Liste leeren');
});

test('Radar: gespeicherte Ansicht wird beim Start wiederhergestellt', () => {
  const { context, card } = setup();
  context.applyRadarView('columns');
  assert.equal(card.classList.contains('radar-columns'), true);
  const start = SOURCE.indexOf('async function loadSettingsUi(');
  assert.match(SOURCE.slice(start, start + 300), /applyRadarView\(s\.radarView\)/);
  context.applyRadarView('quatsch');
  assert.equal(card.classList.contains('radar-columns'), false, 'unbekannt → Liste');
});

test('Radar: „leeren“ im Spaltenkopf leert nur diese Spalte, „Alle leeren“ alle vier', async () => {
  const { context, colClear, els } = setup();
  context.applyRadarView('columns');
  await colClear.find((b) => b.dataset.radarClear === 'tag').click();
  assert.equal(els.btnClearTagged.clicks, 1);
  assert.equal(els.btnClearFlagged.clicks + els.btnClearWatch.clicks + els.btnClearRains.clicks, 0);
  await els.btnRadarClear.click();
  assert.deepEqual([els.btnClearFlagged.clicks, els.btnClearTagged.clicks, els.btnClearWatch.clicks, els.btnClearRains.clicks], [1, 2, 1, 1]);
});

test('Radar: Einträge landen in ihrer Spalte, Spaltenzähler wie die Pillen', () => {
  const lists = {};
  const counts = {};
  const state = {
    settings: {},
    tagged: [{ username: 'A', text: '@mod hi' }],
    rains: [{ username: 'R', text: 'rain' }, { username: 'R2', text: 'rain' }],
    flagged: [{ username: 'F', text: 'spam' }],
    watchIndex: [{ username: 'W', text: 'hallo' }]
  };
  const context = {
    state,
    $: (id) => ({ id }),
    indexMatchesActiveSite: () => true,
    getWatchlist: () => [{ username: 'W' }],
    renderIndexList: (el, items) => (lists[el.id] = items.map((i) => i.username)),
    setIndexCount: (id, n) => (counts[id] = n),
    renderRadarAll: () => {},
    openTaggedItem() {},
    openFlaggedChatHistory() {},
    openWatchItem() {},
    scrollToLine() {}
  };
  vm.createContext(context);
  extract(context, ['renderHubIndexes']);
  context.renderHubIndexes();
  assert.deepEqual(plain(lists), { tagIndex: ['A'], rainIndex: ['R', 'R2'], flaggedIndex: ['F'], watchIndex: ['W'] });
  assert.deepEqual(
    [counts.radarColFlaggedCount, counts.radarColTagCount, counts.radarColWatchCount, counts.radarColRainCount],
    [1, 1, 1, 2]
  );
  assert.equal(counts.flaggedIndexCount, counts.radarColFlaggedCount);
});
