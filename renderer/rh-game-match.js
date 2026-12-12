/**
 * Rollhunt: zählt eine Wette für das gewählte Spiel?
 * Nur exakte Treffer (Spielname oder Alias, normalisiert) — kein Teilstring mehr,
 * sonst landet z. B. „Samurai Frogs“ in der „Blue Samurai“-RH oder „Pumpkin …“ in „Pump“.
 * UMD: im Renderer als window.RhGameMatch, in Tests per require().
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.RhGameMatch = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  /** „slotsSamurai“ → „slots samurai“, „Dragon-Tower“ → „dragon tower“ */
  function normalizeGameName(name) {
    return String(name || '')
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  }

  const compact = (s) => s.replace(/ /g, '');

  function rhGamePatterns(rhGame, aliases) {
    return [normalizeGameName(rhGame), ...((aliases && aliases[rhGame]) || []).map(normalizeGameName)].filter(Boolean);
  }

  /**
   * @param {string} betGame  Spielname aus dem Bet-Lookup (z. B. „Blue Samurai“)
   * @param {string} rhGame   Spiel der RH (Dropdown-Label)
   * @param {Record<string,string[]>} [aliases]  C.GAME_ALIASES
   */
  function gameMatches(betGame, rhGame, aliases) {
    if (!betGame || !rhGame) return false;
    const bet = normalizeGameName(betGame);
    if (!bet) return false;
    const betCompact = compact(bet);
    return rhGamePatterns(rhGame, aliases).some((p) => bet === p || betCompact === compact(p));
  }

  return { normalizeGameName, gameMatches, rhGamePatterns };
});
