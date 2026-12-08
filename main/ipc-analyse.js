/**
 * Analyse-IPC — synchron im Main-Prozess mit Fortschritts-Events (zuverlässiger als Worker in Electron).
 * @param {import('electron').IpcMain} ipcMain
 * @param {{ getDataDir: (site?: string) => string, analyseEngine: { runAnalyse: Function, listChatLogFiles: Function } }} deps
 */
const { runBotScan } = require('../lib/analyse/bot-scan');
const { listMuteEvidence } = require('../lib/mute-evidence-store');
const { botHistory } = require('../lib/analyse/bot-history');

function registerAnalyseIpc(ipcMain, { getDataDir, analyseEngine }) {
  let runSeq = 0;

  function resolveSite(options = {}) {
    return options.site === 'eu' ? 'eu' : 'com';
  }

  ipcMain.handle('modhub-analyse-run', async (event, options = {}) => {
    const sender = event.sender;
    const site = resolveSite(options);
    const dir = getDataDir(site);
    const mySeq = ++runSeq;

    const sendProgress = (payload) => {
      if (mySeq !== runSeq) return;
      if (!sender.isDestroyed()) {
        sender.send('modhub-analyse-progress', payload);
      }
    };

    sendProgress({ phase: 'init', percent: 2, detail: `Start (${site === 'eu' ? 'stake.eu' : 'stake.com'})…` });

    return new Promise((resolve) => {
      setImmediate(() => {
        if (mySeq !== runSeq) {
          resolve({ ok: false, aborted: true, error: 'aborted' });
          return;
        }
        try {
          const result = analyseEngine.runAnalyse(dir, {
            ...(options || {}),
            site,
            onProgress: (p) => sendProgress(p)
          });
          if (result && typeof result === 'object') result.site = site;
          resolve(result);
        } catch (err) {
          resolve({ ok: false, error: err.message || String(err), site });
        }
      });
    });
  });

  ipcMain.handle('modhub-botscan-run', async (_e, options = {}) => {
    try {
      const site = resolveSite(options);
      const result = runBotScan(getDataDir(site), {
        hours: options.hours,
        ignoreUsers: Array.isArray(options.ignoreUsers) ? options.ignoreUsers : []
      });
      if (result && typeof result === 'object') result.site = site;
      return result;
    } catch (err) {
      return { ok: false, error: err.message || String(err) };
    }
  });

  ipcMain.handle('modhub-botscan-history', async (_e, options = {}) => {
    try {
      const site = resolveSite(options);
      const result = botHistory(getDataDir(site), Array.isArray(options.usernames) ? options.usernames : [], {
        days: options.days
      });
      if (result && typeof result === 'object') result.site = site;
      return result;
    } catch (err) {
      return { ok: false, error: err.message || String(err) };
    }
  });

  ipcMain.handle('modhub-mute-evidence-list', async (_e, options = {}) => {
    try {
      const site = resolveSite(options);
      const username = String(options.username || '').trim();
      if (!username) return { ok: false, error: 'no_username' };
      return { ok: true, site, entries: listMuteEvidence(getDataDir(site), username) };
    } catch (err) {
      return { ok: false, error: err.message || String(err) };
    }
  });

  ipcMain.handle('modhub-analyse-list-files', async (_e, options = {}) => {
    try {
      const site = resolveSite(options);
      const files = analyseEngine.listChatLogFiles(getDataDir(site));
      return {
        ok: true,
        site,
        files: files.map((f) => ({ basename: f.basename, dateKey: f.dateKey, site: f.site }))
      };
    } catch (err) {
      return { ok: false, error: err.message || String(err) };
    }
  });
}

module.exports = { registerAnalyseIpc };
