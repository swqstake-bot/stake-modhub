const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const context = { window: {} };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../renderer/mod-policy.js'), 'utf8'), context);
const P = context.window.StakeModPolicy;
const ids = (text) => Array.from(P.detectedReasonsToCategories(text));
function mute(message, minutes, createdAt = '2026-10-01T12:00:00Z') {
  return { message, createdAt, expireAt: minutes === 0 ? null : new Date(Date.parse(createdAt) + minutes * 60000).toISOString() };
}

test('all four standard groups use the confirmed ladder and repeat 7 days', () => {
  for (const category of ['begging', 'minor_spam_caps', 'low_quality', 'wrong_language']) {
    assert.deepEqual(Array.from(P.POLICY_CATEGORIES[category].minutes), [10, 60, 240, 1440, 2880, 4320, 7200, 10080]);
    assert.equal(P.getSuggestedMinutes(category, 100), 10080);
  }
});

test('Mladen example: one 1-day passive begging mute advances begging and tag spam to 2 days', () => {
  const history = [mute('Muted! Passives Betteln im Chat', 1440)];
  assert.equal(P.getMuteSuggestion(history, ids('Begging')).minutes, 2880);
  assert.equal(P.getMuteSuggestion(history, ids('Tag Spamming')).minutes, 2880);
});

test('Missed Raintalk is selectable and shares every escalation step with begging and tag spam', () => {
  assert.equal(P.VIOLATIONS.find(v => v.id === 'missed_raintalk').categoryId, 'begging');
  for (const reason of ['Missed Raintalk', 'missed rain talk', 'miissed raintalk', 'Missed Rain', 'verpasster Regen Kommentar']) {
    assert.deepEqual(Array.from(P.detectedReasonToViolations(reason)), ['missed_raintalk']);
    assert.deepEqual(ids(reason), ['begging']);
  }
  const steps = Array.from(P.POLICY_CATEGORIES.begging.minutes);
  for (const reason of ['Passive Begging', 'Begging', 'Tag Spamming', 'Missed Raintalk']) {
    for (const [i, minutes] of steps.entries()) {
      const history = [mute(reason, minutes)];
      assert.equal(P.getMuteSuggestion(history, P.categoriesForViolations(['missed_raintalk'])).minutes, steps[Math.min(i + 1, steps.length - 1)]);
      assert.equal(P.getMuteSuggestion([mute('Missed Raintalk', minutes)], ids(reason)).minutes, steps[Math.min(i + 1, steps.length - 1)]);
    }
  }
  assert.equal(P.buildMuteMessage('', ['missed_raintalk']), 'Missed Raintalk');
  assert.equal(P.buildMuteChatText('Tester', ['missed_raintalk'], '', 'https://example.test/rules'),
    '@Tester Muted! Missed Raintalk -> 📜Deutsche Chatregeln📜 https://example.test/rules');
});

test('several violations of the same color count as one strike per historical mute', () => {
  const history = [mute('Caps & Spam & Chat Abuse', 10), mute('Begging & Tag Spamming', 10)];
  assert.equal(P.countStrikesInCategory(history, 'minor_spam_caps'), 1);
  assert.equal(P.countStrikesInCategory(history, 'begging'), 1);
  assert.equal(P.getMuteSuggestion(history, ids('Chat Abuse')).minutes, 60);
});

test('Low Quality and Wrong Language retain independent history', () => {
  assert.equal(P.getMuteSuggestion([mute('Low Quality Chat', 1440)], ids('Wrong Language')).minutes, 10);
  assert.deepEqual(ids('Falsche Sprache im Chat'), ['wrong_language']);
  assert.deepEqual(ids('Nonsense Taggs'), ['begging']);
});

test('Low Quality Chat escalation excludes the entire begging group', () => {
  const lowQuality = P.categoriesForViolations(['low_quality']);
  assert.deepEqual(Array.from(lowQuality), ['low_quality']);
  const beggingHistory = ['Begging', 'Passive Begging', 'Tag Spamming', 'Missed Raintalk']
    .map(reason => mute(reason, 7200));
  const first = P.getMuteSuggestion(beggingHistory, lowQuality);
  assert.equal(first.minutes, 10);
  assert.equal(first.suggestions[0].strikes, 0);

  const history = [...beggingHistory, mute('Low Quality Chat', 10, '2026-09-30T12:00:00Z')];
  const next = P.getMuteSuggestion(history, lowQuality);
  assert.equal(next.minutes, 60);
  assert.equal(next.suggestions[0].strikes, 1);

  const combined = P.getMuteSuggestion(history, P.categoriesForViolations(['low_quality', 'begging']));
  assert.equal(combined.suggestions.find(s => s.categoryId === 'low_quality').minutes, 60);
  assert.equal(combined.minutes, 10080);
});

test('Low Quality counts the two visible mutes even when the latest was 5 days', () => {
  const history = [
    mute('begging', 2100, '2026-10-14T22:43:00Z'),
    mute('Low Quality / Spam', 7200, '2026-09-02T22:56:00Z'),
    mute('begging', 10080, '2026-08-21T23:16:00Z'),
    mute('low Qualität Chat / Spam', 30, '2026-08-15T00:42:00Z')
  ];
  const suggestion = P.getCategorySuggestion(history, 'low_quality');
  assert.equal(suggestion.strikes, 2);
  assert.equal(suggestion.minutes, 240);
  assert.equal(P.getCategorySuggestion(history, 'minor_spam_caps').strikes, 2);
});

test('only the latest Low Quality mute can preserve the 7-day cap', () => {
  const capped = mute('Low Quality Chat', 10080, '2026-11-03T09:43:00Z');
  assert.equal(P.getCategorySuggestion([capped], 'low_quality').minutes, 10080);
  const later = mute('Low Quality Chat', 7200, '2026-11-05T09:43:00Z');
  assert.equal(P.getCategorySuggestion([capped, later], 'low_quality').minutes, 240);
});

test('legacy German, English and mixed-language low-quality reasons use the same category', () => {
  for (const reason of ['Low Quality Chat', 'low Qualität Chat', 'LOW QUALITÄT CHAT', 'Sehr schlechte Chat-Qualität', 'low Qualität Chat / Spam']) {
    assert.ok(ids(reason).includes('low_quality'), reason);
  }
  assert.equal(P.countStrikesInCategory([{ message: 'low Qualität Chat / Spam' }], 'low_quality'), 1);
  assert.equal(P.getMuteSuggestion([mute('low Qualität Chat / Spam', 10080)], ['low_quality']).minutes, 10080);
});

test('both multi-rule examples use the longest applicable duration', () => {
  assert.equal(P.getMuteSuggestion([], ids('Chat jumping & Begging')).minutes, 1440);
  assert.equal(P.getMuteSuggestion([mute('Passive begging', 7200)], ids('Chat jumping & Begging')).minutes, 10080);
  const history = [mute('Chat jumping & Begging', 1440)];
  assert.equal(P.countStrikesInCategory(history, 'chat_jumping'), 1);
  assert.equal(P.countStrikesInCategory(history, 'begging'), 1);
});

test('latest chronological mute drives escalation even when history order differs', () => {
  const history = [mute('Begging', 10, '2026-09-01T00:00:00Z'), mute('Tag Spamming', 4320, '2026-10-01T00:00:00Z')];
  assert.equal(P.getMuteSuggestion(history, ['begging']).minutes, 7200);
});

test('history without dates falls back to shared strike count', () => {
  assert.equal(P.getMuteSuggestion([{ message: 'Passive begging' }, { message: 'Tag Spamming' }], ['begging']).minutes, 240);
});

test('old repeated mutes cannot skip steps beyond the most recent actual timer', () => {
  const history = Array.from({ length: 12 }, (_, i) => mute('Passive begging', 10, `2026-09-${String(i + 1).padStart(2, '0')}T00:00:00Z`));
  history.push(mute('Tag Spamming', 1440));
  assert.equal(P.getMuteSuggestion(history, ['begging']).minutes, 2880);
});

test('new categories follow the source timers, including permanent final steps', () => {
  const expected = {
    scam_social: [1440, 259200, 0], telegram_connect: [1440, 10080],
    selling_accounts: [43200, 129600, 259200, 0], racism_hate: [1440, 43200, 129600, 259200, 0],
    inappropriate_talk: [1440, 10080, 20160, 43200], fake_trivia: [60, 1440, 10080],
    account_sharing: [60, 240, 1440, 10080, 43200],
    chat_jumping: [1440, 10080, 43200], suicidal_addiction: [43200],
    advertising_streamers: [1440, 10080], politics_religion: [1440, 10080],
    other_casinos: [1440, 10080, 20160, 43200, 86400, 129600, 259200], chat_bot: [1440, 259200, 0],
    fake_information: [60, 240, 1440, 10080, 43200]
  };
  for (const [id, steps] of Object.entries(expected)) {
    assert.deepEqual(Array.from(P.POLICY_CATEGORIES[id].minutes), steps, id);
    assert.equal(P.getSuggestedMinutes(id, 99), steps.at(-1));
  }
  assert.equal(P.getMuteSuggestion([mute('Scam links', 259200)], ['scam_social']).minutes, 0);
  assert.equal(P.getMuteSuggestion([mute('Scam links', 0)], ['scam_social']).minutes, 0);
  assert.equal(P.getMuteSuggestion([mute('Scam links', 259200)], ['begging', 'scam_social']).minutes, 0);
});

test('toxic is in the racism group; ordinary sharing is distinct from spam', () => {
  assert.deepEqual(ids('Toxisches Verhalten'), ['racism_hate']);
  assert.deepEqual(ids('sharing socials/codes/wallet (normal use)'), ['telegram_connect']);
  assert.deepEqual(ids('Spamming social media'), ['scam_social']);
  assert.deepEqual(ids('Telegram'), ['scam_social']);
  assert.deepEqual(ids('Muted! Betteln -> https://stakecommunity.com/topic/119796-spam/'), ['begging']);
});

test('every suggested timer maps exactly to an available select option', () => {
  for (const c of Object.values(P.POLICY_CATEGORIES)) {
    for (const m of c.minutes) assert.ok(P.DURATION_OPTIONS.includes(P.minutesToDurationString(m)), `${c.id}: ${m}`);
  }
  assert.equal(P.minutesToDurationString(60), '1 hour');
  assert.equal(P.minutesToDurationString(1440), '1 day');
  assert.equal(P.minutesToDurationString(0), 'indefinite');
});

test('selected violations are saved together and corrected checkboxes control later history', () => {
  const message = P.buildMuteMessage('Muted 1 month ! Chat jumping & Begging', ['begging', 'tag_spamming']);
  assert.match(message, /\| Begging; Tag Spamming$/);
  assert.doesNotMatch(message, /1 month/);
  assert.deepEqual(ids(message), ['begging']);
  const corrected = P.buildMuteMessage(message, ['caps']);
  assert.deepEqual(ids(corrected), ['minor_spam_caps']);
  assert.doesNotMatch(corrected, /Regeln:/i);
});

test('mute notes show the selected reasons without the Regeln prefix and preserve extra notes', () => {
  assert.equal(P.buildMuteMessage('', ['low_quality']), 'Low Quality Chat');
  assert.equal(P.buildMuteMessage('Zusatznotiz', ['low_quality']), 'Zusatznotiz | Low Quality Chat');
  assert.equal(P.buildMuteMessage('Regeln: Low Quality Chat', ['caps']), 'Caps');
  assert.equal(P.buildMuteMessage('Zusatznotiz | Regeln: Low Quality Chat', ['caps']), 'Zusatznotiz | Caps');
  assert.equal(P.buildMuteMessage('Zusatznotiz | Low Quality Chat', ['caps']), 'Zusatznotiz | Caps');
  assert.deepEqual(ids('Scam in einer Zusatznotiz | Low Quality Chat'), ['low_quality']);
  assert.deepEqual(ids('Scam in einer Zusatznotiz | Regeln: Low Quality Chat'), ['low_quality']);
});

test('outgoing mute blueprint contains the user, all selected reasons and German chat rules', () => {
  const text = P.buildMuteChatText('@Tester', ['begging', 'chat_jumping', 'begging'], 'Private evidence', 'https://example.test/rules');
  assert.equal(text, '@Tester Muted! Betteln im Chat; Chat Jumping -> 📜Deutsche Chatregeln📜 https://example.test/rules');
  assert.doesNotMatch(text, /Private evidence/);
  assert.equal((text.match(/@Tester/g) || []).length, 1);
});

test('manual mute reason remains available when no violation was checked', () => {
  const text = P.buildMuteChatText('Tester', [], 'Eigener Mute-Grund');
  assert.match(text, /^@Tester Muted! Eigener Mute-Grund -> 📜Deutsche Chatregeln📜 https:/);
  assert.match(P.buildMuteChatText('Tester', [], 'Low Quality Chat'), /^@Tester Muted! Low Quality Chat ->/);
});

test('fake information uses its own history and the November source ladder', () => {
  const category = 'fake_information';
  assert.equal(P.VIOLATIONS.find(v => v.id === category).categoryId, category);
  for (const reason of ['Sharing fake information', 'fake info', 'Fake News', 'fakenews', 'False information',
    'Misinformation', 'Falschinformationen', 'Verbreiten falscher Informationen']) {
    assert.deepEqual(ids(reason), [category], reason);
    for (const [previous, next] of [[60, 240], [240, 1440], [1440, 10080], [10080, 43200], [43200, 43200]]) {
      assert.equal(P.getMuteSuggestion([mute(reason, previous)], [category]).minutes, next, reason);
    }
  }
  assert.equal(P.getMuteSuggestion([mute('Begging', 1440)], [category]).minutes, 60);
  assert.equal(P.getMuteSuggestion([mute('Sharing fake information', 43200)], ['begging']).minutes, 10);
  assert.equal(P.getMuteSuggestion([mute('Sharing fake information', 240)], [category, 'chat_jumping']).minutes, 1440);
  const note = P.buildMuteMessage('', [category, 'chat_jumping']);
  assert.deepEqual(ids(note), ['chat_jumping', category]);
  assert.match(note, /Fake-Info/);
  const chat = P.buildMuteChatText('Tester', [category], 'Private evidence', 'https://example.test/rules');
  assert.equal(chat, '@Tester Muted! Verbreiten von Falschinformationen -> 📜Deutsche Chatregeln📜 https://example.test/rules');
  assert.deepEqual(ids(chat), [category]);
  assert.deepEqual(ids('Falsche Sprache'), ['wrong_language']);
  assert.deepEqual(ids('Information zum Rain'), []);
});

test('Regeln aus dem Mute-Timer-Doc (Dez. 2026): Drogen/Illegales, Fake Trivia, Commenting Rains, Account Sharing', () => {
  const first = (id) => P.getMuteSuggestion([], P.categoriesForViolations([id])).minutes;
  assert.equal(first('inappropriate_talk'), 1440);
  assert.equal(first('fake_trivia'), 60);
  assert.equal(first('commenting_rains'), 10);
  assert.equal(first('account_sharing'), 60);
  assert.equal(P.getMuteSuggestion([mute('Drug talk', 1440)], ['inappropriate_talk']).minutes, 10080);
  assert.equal(P.getMuteSuggestion([mute('Drogen Talk', 10080)], ['inappropriate_talk']).minutes, 20160);
  assert.equal(P.getMuteSuggestion([mute('Commenting Rains', 10)], ['begging']).minutes, 60);
  // Fake-Info und Account Sharing haben die gleichen Stufen, aber getrennte Historie
  assert.equal(P.getMuteSuggestion([mute('Sharing fake information', 1440)], ['account_sharing']).minutes, 60);
  // Verhalten bleibt Toxic, nur Themen/Witze sind die neue Regel
  assert.deepEqual(ids('Unangemessenes Verhalten'), ['racism_hate']);
  assert.deepEqual(Array.from(P.detectedReasonToViolations('verpasster Regen Kommentar')), ['missed_raintalk']);
  for (const id of ['inappropriate_talk', 'fake_trivia', 'commenting_rains', 'account_sharing']) {
    const cat = Array.from(P.categoriesForViolations([id]));
    assert.deepEqual(ids(P.buildMuteMessage('', [id])), cat);
    assert.deepEqual(ids(P.buildMuteChatText('Tester', [id], '', 'https://example.test/rules')), cat, id);
  }
});

test('Sammel-Gründe sind einzelne Häkchen mit gemeinsamer Historie je Gruppe', () => {
  const groups = { racism_hate: ['toxic', 'racism', 'hate_speech'], inappropriate_talk: ['drug_talk', 'illegal_talk', 'inappropriate_talk'],
    politics_religion: ['politics', 'religion'], suicidal_addiction: ['suicidal', 'addiction'] };
  for (const [category, members] of Object.entries(groups)) {
    assert.deepEqual(Array.from(P.VIOLATIONS.filter(v => v.categoryId === category).map(v => v.id)), members);
    assert.ok(P.POLICY_CATEGORIES[category].color, category);
    for (const id of members) assert.deepEqual(Array.from(P.categoriesForViolations([id])), [category]);
  }
  assert.equal(P.buildMuteMessage('', ['caps', 'toxic']), 'Caps; Toxic');
  assert.equal(P.getMuteSuggestion([mute('Toxic', 1440)], P.categoriesForViolations(['racism'])).minutes, 43200);
  assert.equal(P.countStrikesInCategory([mute('Toxic; Rassismus', 1440)], 'racism_hate'), 1);
  assert.deepEqual(Array.from(P.detectedReasonToViolations('Beleidigung')), ['toxic']);
  assert.deepEqual(Array.from(P.detectedReasonToViolations('Rassismus')), ['racism']);
});

test('bis 0.4.115 gespeicherte Sammel-Gründe zählen weiter in ihrer Gruppe', () => {
  for (const c of Object.values(P.POLICY_CATEGORIES)) {
    assert.deepEqual(ids(`Notiz mit Scam und Toxic | ${c.label}`), [c.id], c.label);
    assert.equal(P.getCategorySuggestion([mute(c.label, c.minutes[0])], c.id).strikes, 1, c.label);
  }
  assert.equal(P.buildMuteMessage('Notiz | Rassismus / Hate Speech / Toxic', ['caps']), 'Notiz | Caps');
});

test('Chat-Zeile beim Muten bleibt auch mit mehreren Gründen unter 160 Zeichen', () => {
  const link = 'https://stakecommunity.com/topic/119796-📜deutsche-chatregeln📜/';
  const name = 'EinSehrLangerName1234';
  const all = Array.from(P.VIOLATIONS, v => v.id);
  for (const a of all) for (const b of all) {
    const text = P.buildMuteChatText(name, [a, b], '', link);
    assert.ok(text.length <= 160, `${text.length}: ${text}`);
    assert.ok(text.endsWith(link));
    if (a !== b) assert.doesNotMatch(text, /u\. a\./, text);
  }
  const both = P.buildMuteChatText(name, ['caps', 'toxic'], '', link);
  assert.match(both, /Caps/);
  assert.match(both, /Toxi/);
  assert.ok(P.buildMuteChatText(name, all, '', link).length <= 160);
  assert.match(P.buildMuteChatText(name, all, '', link), /u\. a\./);
});
