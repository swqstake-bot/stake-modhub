const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function fakeEl() {
  const handlers = {};
  return {
    checked: false,
    value: '',
    textContent: '',
    innerHTML: '',
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    addEventListener(type, fn) {
      (handlers[type] = handlers[type] || []).push(fn);
    },
    fire(type) {
      return Promise.all((handlers[type] || []).map((fn) => fn({ target: this })));
    }
  };
}

function loadPanel(settings) {
  const window = {};
  const src = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'automute-panel.js'), 'utf8');
  vm.runInNewContext(src, { window, document: { querySelectorAll: () => [] }, localStorage: { getItem: () => null, setItem() {} } });
  const els = {};
  const saved = [];
  const state = { activeSite: 'com', settings };
  const ctx = {
    $: (id) => (els[id] = els[id] || fakeEl()),
    esc: (s) => String(s ?? ''),
    state,
    C: { MUTE_PERIODS: ['10 minutes', '1 hour'] },
    modHub: {
      saveSettings: async (partial) => {
        saved.push(partial);
        return { ...state.settings, ...partial };
      }
    }
  };
  window.AutomutePanel.init(ctx);
  return { els, saved, state };
}

test('Betteln-selbst-muten speichert sofort beim Umschalten', async () => {
  const { els, saved } = loadPanel({ automuteEnabled: true, automuteDryRun: true, hubBySite: { com: { autoMuteRules: [{ id: 'r', label: 'R', patterns: ['x'] }] } } });
  const box = els.automuteTabLearnedBegging;
  assert.strictEqual(box.checked, false);
  box.checked = true;
  await box.fire('change');
  assert.strictEqual(saved.length, 1);
  assert.strictEqual(saved[0].automuteLearnedBegging, true);
  box.checked = false;
  await box.fire('change');
  assert.strictEqual(saved[1].automuteLearnedBegging, false);
});

test('Betteln-selbst-muten wird aus der globalen Einstellung angezeigt', () => {
  // flach gespeichert (kein Hub-Schlüssel), Hub pro Seite kennt den Wert nicht
  const { els } = loadPanel({ automuteLearnedBegging: true, hubBySite: { com: { automuteEnabled: true, autoMuteRules: [] } } });
  assert.strictEqual(els.automuteTabLearnedBegging.checked, true);
});
