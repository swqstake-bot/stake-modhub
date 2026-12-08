(function () {
  const UUID_RE = /[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}/i;

  function digitCount(s) {
    return String(s || '').replace(/\D/g, '').length;
  }

  function isPlausibleBetId(raw) {
    const s = String(raw || '').trim();
    if (!s) return false;
    if (UUID_RE.test(s)) return true;
    if (/^casino:\d{12}$/i.test(s)) return true;
    if (/^house:\d{12}$/i.test(s)) return true;
    if (/^sport:\d{6,12}$/i.test(s)) return true;
    const n = digitCount(s);
    return n >= 12 && n <= 20;
  }

  function normalizeBetIdForLookup(raw) {
    const clean = String(raw || '').trim().replace(/\s+/g, '');
    if (!clean) return '';
    if (/^casino:/i.test(clean)) {
      const rest = clean.replace(/^casino:/i, '').replace(/\./g, '');
      if (UUID_RE.test(rest)) return `casino:${rest}`;
      if (/^\d+$/.test(rest)) return `house:${rest}`;
      return clean;
    }
    if (/^sport:\d+$/i.test(clean)) return clean.toLowerCase();
    if (/^house:/i.test(clean)) {
      const rest = clean.replace(/^house:/i, '').replace(/\./g, '');
      if (/^\d+$/.test(rest)) return `house:${rest}`;
      return clean;
    }
    if (UUID_RE.test(clean)) return `casino:${clean}`;
    const digits = clean.replace(/\./g, '');
    if (/^\d+$/.test(digits) && digits.length >= 12) return `house:${digits}`;
    return clean;
  }

  function extractBetIds(text) {
    // Geteilte Links: …&iid=sport%3A707964196 → „sport:707964196“
    const t = String(text || '').replace(/%3A/gi, ':');
    if (!t) return [];
    const found = new Set();
    const add = (raw) => {
      const id = String(raw || '').trim();
      if (id && isPlausibleBetId(id)) found.add(id);
    };
    let m;
    const casinoFull = /casino:\d{12}/gi;
    while ((m = casinoFull.exec(t))) add(m[0]);
    const houseFull = /house:\d{12}/gi;
    while ((m = houseFull.exec(t))) add(m[0]);
    const sportFull = /sport:\d{6,12}/gi;
    while ((m = sportFull.exec(t))) add(m[0].toLowerCase());
    const hashPat = /#([\d.]+|[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})/gi;
    while ((m = hashPat.exec(t))) add(m[1]);
    const prefixPat =
      /(?:casino:|house:|bet[\s_-]*id[:\s]*)\s*([0-9][0-9.]*|[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})/gi;
    while ((m = prefixPat.exec(t))) add(m[1]);
    const dottedPat = /\b(\d{1,4}(?:\.\d{3}){2,}(?:\.\d{1,4})?)\b/g;
    while ((m = dottedPat.exec(t))) add(m[1]);
    const barePat = /(?:^|[^\d])(\d{12})(?:[^\d]|$)/g;
    while ((m = barePat.exec(t))) add(m[1]);
    const uuidPat = new RegExp(UUID_RE.source, 'gi');
    while ((m = uuidPat.exec(t))) add(m[0]);
    return [...found];
  }

  function extractPrimaryBetId(text) {
    const ids = extractBetIds(text);
    if (!ids.length) return '';
    const ranked = ids.sort((a, b) => {
      const score = (id) => {
        if (/^casino:\d{12}$/i.test(id)) return 5;
        if (/^house:\d{12}$/i.test(id)) return 5;
        if (/^sport:\d{6,12}$/i.test(id)) return 5;
        if (id.includes('.')) return 4;
        if (UUID_RE.test(id)) return 3;
        return 2;
      };
      return score(b) - score(a);
    });
    return ranked[0];
  }

  /** Lookup-Schlüssel wie in lib/bet-registry.js: „com|house:…“, „eu|sport:…“. */
  function betRegistryKey(betId, site) {
    const id = normalizeBetIdForLookup(betId).toLowerCase();
    if (!id) return '';
    return `${site === 'eu' ? 'eu' : 'com'}|${id}`;
  }

  /**
   * Kurzinfo hinter der Bet-ID im Chat: „Plinko · 2000× · $200“, „18er-Kombi · 148,23× · offen“.
   * opts.fmtMulti(n) → Text, opts.money(amount, currency) → Text („$200“ oder Krypto).
   */
  /** Spielname groß: „keno“ → „Keno“, „dragon-tower“ → „Dragon Tower“. */
  function prettyGameName(name) {
    const s = String(name || '').trim();
    if (!s) return '';
    if (/^[a-z0-9]+(?:[-_][a-z0-9]+)*$/.test(s)) {
      return s
        .split(/[-_]/)
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
        .join(' ');
    }
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  function formatBetInline(rec, opts = {}) {
    if (!rec || !rec.lookupOk) return '';
    const parts = [];
    if (rec.game) parts.push(prettyGameName(rec.game));
    const multi = Number(rec.multiplier) || 0;
    if (multi > 0) {
      const m = typeof opts.fmtMulti === 'function' ? opts.fmtMulti(multi) : multi.toFixed(2);
      parts.push(`${m}×`);
    }
    if (rec.amount != null && typeof opts.money === 'function') {
      const amt = opts.money(rec.amount, rec.currency);
      if (amt) parts.push(amt);
    }
    // Mit opts.payoutSeparate steht „offen“ in der Auszahlung („→ ~$X offen“), nicht hier
    if (!opts.payoutSeparate && isOpenSportBet(rec)) parts.push('offen');
    if (rec.hidden) parts.push('versteckt');
    return parts.join(' · ');
  }

  function isOpenSportBet(rec) {
    return !!rec?.sport && /pending|active|open/i.test(String(rec.status || ''));
  }

  /**
   * Auszahlung für den Chip: { text, kind } mit kind 'win' (grün), 'zero' (gedämpft), 'open' (Sport offen).
   * opts.money(amount, currency) → „$80.00“. null, wenn nichts bekannt ist (z. B. versteckte Wette ohne Beträge).
   */
  function formatBetPayout(rec, opts = {}) {
    if (!rec || !rec.lookupOk) return null;
    const money = typeof opts.money === 'function' ? opts.money : (a) => String(a);
    const amount = rec.amount != null ? Number(rec.amount) : null;
    const multi = Number(rec.multiplier) || 0;
    if (isOpenSportBet(rec)) {
      if (amount > 0 && multi > 0) return { text: `→ ~${money(amount * multi, rec.currency)} offen`, kind: 'open' };
      return { text: 'offen', kind: 'open' };
    }
    let payout = rec.payout != null && rec.payout !== '' ? Number(rec.payout) : null;
    if (payout == null || !Number.isFinite(payout)) {
      if (rec.sport || amount == null || !Number.isFinite(amount)) return null;
      payout = amount * multi;
    }
    if (payout > 0) return { text: `→ ${money(payout, rec.currency)}`, kind: 'win' };
    return { text: '→ $0', kind: 'zero' };
  }

  // „casino:5001.1234.5678“, „house:…“, „sport:707964196“ und geteilte Links „…?iid=sport%3A707964196&modal=bet“
  // dazu „#5001.1234.5678“, „#<uuid>“, nackte UUIDs, „5001.1234.5678“ und 12-stellige Zahlen
  const UUID_SRC = '[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}';
  const BET_TOKEN_HTML_RE = new RegExp(
    [
      `https?:\\/\\/[^\\s<>"]*?[?&](?:amp;)?iid=(?:sport|house|casino)(?:%3A|:)(?:${UUID_SRC}|[\\d.]+)[^\\s<>"]*`,
      `\\b(?:casino|house):(?:${UUID_SRC}|\\d[\\d.]{4,}\\d)\\b`,
      `\\bsport:\\d{6,12}\\b`,
      `#(?:${UUID_SRC}|\\d[\\d.]{4,}\\d)\\b`,
      `\\b${UUID_SRC}\\b`,
      `\\b\\d{1,4}(?:\\.\\d{3}){2,}(?:\\.\\d{1,4})?\\b`,
      `(?<![\\d.])\\d{12}(?![\\d.])`
    ].join('|'),
    'gi'
  );

  /** Was beim Klick kopiert wird: Casino als „casino:500112345678“ (wie Stake), Sport als „sport:…“. */
  function betCopyId(token) {
    const raw = String(token || '').replace(/&amp;/g, '&');
    const id = extractPrimaryBetId(raw);
    if (!id) return '';
    return normalizeBetIdForLookup(id).replace(/^house:/i, 'casino:');
  }

  /** Kennzeichnung vorne im Chip: „SPORT“ für Sportwetten, sonst „BET“. */
  function betChipTag(key) {
    return /(?:^|\|)sport:/i.test(String(key || '')) ? 'SPORT' : 'BET';
  }

  /**
   * Ersetzt Bet-IDs im schon escapten Nachrichten-HTML durch einen Chip.
   * opts.site ('com'|'eu'), opts.esc, opts.textFor(key) → Kurzinfo oder ''.
   * Rückgabe { html, count }.
   */
  /** Auszahlungs-Teil des Chips (leer, solange nichts bekannt ist). */
  function betPayHtml(pay, esc) {
    if (!pay || !pay.text) return '';
    return `<span class="chat-bet-pay is-${esc(pay.kind || 'win')}">${esc(pay.text)}</span>`;
  }

  /**
   * opts.payoutFor(key) → { text, kind } | null: Auszahlung hinten im Chip.
   * opts.collapse: nur die erste Wette als Chip im Text, dahinter „+N ▾“; die übrigen kommen in
   * result.extras (fertige Chips) und werden beim Aufklappen unter der Zeile gezeigt.
   */
  function decorateBetIdsHtml(html, opts = {}) {
    const esc = typeof opts.esc === 'function' ? opts.esc : (s) => String(s);
    const textFor = typeof opts.textFor === 'function' ? opts.textFor : () => '';
    const payoutFor = typeof opts.payoutFor === 'function' ? opts.payoutFor : null;
    const MORE = '\u0000BETMORE\u0000';
    let count = 0;
    let firstKey = '';
    const extras = [];
    const extraKeys = new Set();
    const chip = (token, copy, key, extraCls) => {
      const text = textFor(key) || '';
      // Solange nichts geladen ist: Original-Text wie bisher (ohne &amp;-Doppel-Escape)
      const rawText = token.replace(/&amp;/g, '&');
      const tag = betChipTag(key);
      const cls = ['chat-bet-chip', text ? 'resolved' : '', tag === 'SPORT' ? 'is-sport' : '', extraCls || ''].filter(Boolean).join(' ');
      const pay = payoutFor && text ? betPayHtml(payoutFor(key), esc) : '';
      return `<span class="${cls}" data-bet-key="${esc(key)}" data-bet-copy="${esc(copy)}" data-bet-raw="${esc(rawText)}" title="${esc(copy)} — Klick = kopieren · Doppelklick = Bet-Lookup"><span class="chat-bet-tag">${tag}</span><span class="chat-bet-text">${text ? esc(text) : token}</span>${pay}</span>`;
    };
    let out = String(html || '').replace(BET_TOKEN_HTML_RE, (token) => {
      const copy = betCopyId(token);
      if (!copy) return token;
      const key = betRegistryKey(copy, opts.site);
      if (!key) return token;
      count += 1;
      if (!opts.collapse) return chip(token, copy, key);
      if (!firstKey) {
        firstKey = key;
        return chip(token, copy, key) + MORE;
      }
      if (key === firstKey) return chip(token, copy, key);
      if (!extraKeys.has(key)) {
        extraKeys.add(key);
        extras.push(chip(token, copy, key, 'is-extra'));
      }
      return '';
    });
    if (opts.collapse) {
      const btn = extras.length
        ? `<button type="button" class="chat-bet-more" aria-expanded="false" title="${extras.length} weitere Wette${extras.length === 1 ? '' : 'n'} in dieser Nachricht">+${extras.length} ▾</button>`
        : '';
      out = out.replace(MORE, btn);
    }
    return { html: out, count, extras };
  }

  window.BetIdParse = {
    extractBetIds,
    extractPrimaryBetId,
    normalizeBetIdForLookup,
    isPlausibleBetId,
    betRegistryKey,
    formatBetInline,
    formatBetPayout,
    isOpenSportBet,
    prettyGameName,
    betChipTag,
    betCopyId,
    decorateBetIdsHtml
  };
})();
