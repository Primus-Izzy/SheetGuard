// Unit tests for SheetGuard, run through the gas-mock runtime.
//
// Mock gaps worked around here (see TESTING.md):
// - Spreadsheet.getOwner() always returns the current user, so each runtime patches it.
// - Protection.removeEditors() in the mock can remove the owner and the current user (real
//   Apps Script never removes them), so the tests check that SheetGuard never asks it to.
// - Triggers and user properties are shared by every "user" of one runtime, so another
//   user's trigger is simulated by writing its registration without a trigger behind it.
// - rt.edit() fires every ON_EDIT trigger, including ones made for other spreadsheets, so
//   the "other spreadsheet" tests do not call rt.edit().
// - SpreadsheetApp.getActiveSpreadsheet() never returns null in the mock, so the trigger
//   tests replace SpreadsheetApp with a proxy that does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createAddonRuntime } from '../tools/gas-mock/index.mjs';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));
const AUDIT = '_SheetGuard_Audit_Log';
const COMPLIANCE = '_SheetGuard_Compliance';
const ME = 'me@example.com';
const OWNER = 'owner@example.com';

function ledger() {
  return {
    Sheet1: [
      ['Item (example)', 'Amount', 'Approved by'],
      ['Example item A', 100, 'Example Person'],
      ['Example item B', 250, 'Example Person'],
    ],
  };
}

function runtime({ user = ME, owner = OWNER, sheets = ledger(), alert, promptButton, promptText, mailQuota } = {}) {
  const uiResponses = {};
  if (alert !== undefined) uiResponses.alert = alert;
  if (promptButton !== undefined) uiResponses.promptButton = promptButton;
  if (promptText !== undefined) uiResponses.promptText = promptText;
  const options = { user: { email: user }, spreadsheet: { name: 'Example ledger', sheets }, uiResponses };
  if (mailQuota !== undefined) options.mailQuota = mailQuota;
  const rt = createAddonRuntime(SRC, options);
  // Mock gap: getOwner() returns the current user; give the file a separate owner.
  rt.spreadsheet.getOwner = () => (owner ? rt.env.makeUser(owner) : null);
  return rt;
}

// Values from the add-on's V8 context are copied so deepEqual compares plain data.
const plain = value => JSON.parse(JSON.stringify(value));
const protections = rt => plain(rt.call('getAllProtections').protections);
const userProtections = rt => protections(rt).filter(p => !p.internal);
const auditRows = rt => (rt.sheetNames().includes(AUDIT) ? rt.values(AUDIT).slice(1) : []);
const lastAlert = rt => rt.state.alerts[rt.state.alerts.length - 1];
const keyOf = p => ({ sheet: p.sheet, type: p.type, range: p.range, ordinal: p.ordinal, description: p.description });
const rawCell = (rt, sheet, row, col) => {
  const s = rt.sheet(sheet);
  return s._values.get(s._key(row, col));
};

/** Makes SpreadsheetApp.getActiveSpreadsheet() return null, as it can in a trigger. */
function withoutActiveSpreadsheet(rt) {
  const original = rt.context.SpreadsheetApp;
  rt.context.SpreadsheetApp = new Proxy(original, {
    get(target, key) {
      if (key === 'getActiveSpreadsheet' || key === 'getActive') return () => null;
      return Reflect.get(target, key);
    },
  });
}

test('protecting a range asks first, lists who can edit, and keeps you and the owner', () => {
  let answer = 'NO';
  const rt = runtime({ alert: () => answer });

  const cancelled = rt.call('protectRange', 'Sheet1!A1:C3', 'Example totals', ['colleague@example.com']);
  assert.equal(cancelled.cancelled, true);
  assert.equal(userProtections(rt).length, 0, 'answering NO protects nothing');
  assert.equal(auditRows(rt).length, 0, 'nothing is logged for a cancelled change');
  const question = lastAlert(rt);
  assert.match(question.buttons, /YES_NO/);
  for (const email of [ME, OWNER, 'colleague@example.com']) assert.ok(question.prompt.includes(email), `confirmation lists ${email}`);

  answer = 'YES';
  const result = rt.call('protectRange', 'Sheet1!A1:C3', 'Example totals', 'Colleague@Example.com');
  assert.equal(result.success, true, result.error);
  const [protection] = userProtections(rt);
  assert.equal(protection.range, 'A1:C3');
  assert.equal(protection.isWarningOnly, false);
  assert.deepEqual([...protection.editors].sort(), ['colleague@example.com', ME, OWNER].sort());

  const row = auditRows(rt).find(r => r[7] === 'PROTECT_RANGE');
  assert.equal(row[1], ME, 'logged under the person who made the change');
  assert.match(String(row[5]), /colleague@example\.com/);
});

test('invalid editors, editors on a warning-only protection and SheetGuard sheets are refused before asking', () => {
  const rt = runtime();
  rt.call('startAuditing'); // creates the audit sheet
  const alertsBefore = rt.state.alerts.length;

  const bad = rt.call('protectRange', 'Sheet1!A1:B2', 'Example', ['not an email']);
  assert.equal(bad.success, false);
  assert.match(bad.error, /Not a valid email address/);

  const mixed = rt.call('protectRange', 'Sheet1!A1:B2', 'Example', ['colleague@example.com'], true);
  assert.equal(mixed.success, false);
  assert.match(mixed.error, /no editor list/);

  const internal = rt.call('protectRange', `${AUDIT}!A1:B2`, 'Example', []);
  assert.equal(internal.success, false);
  assert.match(internal.error, /own sheets/);

  const badRange = rt.call('protectRange', 'not a range!!', 'Example', []);
  assert.equal(badRange.success, false);
  assert.match(badRange.error, /not a valid range/);

  assert.equal(rt.state.alerts.length, alertsBefore, 'no confirmation is shown for a refused change');
  assert.equal(userProtections(rt).length, 0);
});

test('protecting a whole sheet: warning-only has no editor list, and an existing protection is never overwritten', () => {
  const rt = runtime({ sheets: { ...ledger(), Archive: [['Example archive'], ['Example row']] } });
  const result = rt.call('protectSheet', 'Archive', 'Example warning', [], true);
  assert.equal(result.success, true, result.error);
  assert.equal(result.warningOnly, true);
  assert.match(lastAlert(rt).prompt, /after confirming a warning/);
  const archive = userProtections(rt).find(p => p.sheet === 'Archive');
  assert.equal(archive.type, 'SHEET');
  assert.equal(archive.isWarningOnly, true);
  assert.match(String(auditRows(rt).find(r => r[7] === 'PROTECT_SHEET')[5]), /warning only/);

  rt.eval(`var p = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Sheet1').protect();
    p.setDescription('Existing example protection'); p.addEditors(['keep@example.com']);`);
  const alertsBefore = rt.state.alerts.length;
  const again = rt.call('protectSheet', 'Sheet1', 'Example', []);
  assert.equal(again.success, false);
  assert.match(again.error, /already protected/);
  assert.equal(rt.state.alerts.length, alertsBefore, 'refused before asking');
  const sheet1 = userProtections(rt).filter(p => p.sheet === 'Sheet1');
  assert.equal(sheet1.length, 1);
  assert.ok(sheet1[0].editors.includes('keep@example.com'), 'the existing editor list is untouched');
});

test('with a blank email the change is logged as "unknown", and SheetGuard refuses to lock everyone out', () => {
  const noOwner = runtime({ user: '', owner: null });
  const refused = noOwner.call('protectRange', 'Sheet1!A1:B2', 'Example', []);
  assert.equal(refused.success, false);
  assert.match(refused.error, /could not determine your email/);
  assert.equal(userProtections(noOwner).length, 0);

  const withOwner = runtime({ user: '' });
  const result = withOwner.call('protectRange', 'Sheet1!A1:B2', 'Example', []);
  assert.equal(result.success, true, result.error);
  assert.deepEqual(plain(result.editors), [OWNER], 'the owner keeps access');
  assert.equal(auditRows(withOwner).find(r => r[7] === 'PROTECT_RANGE')[1], 'unknown');
});

test('changing editors refuses to remove you or the owner, to empty a protection, or to act on a stale list', () => {
  const rt = runtime();
  rt.call('protectRange', 'Sheet1!A1:B2', 'Example editors', ['colleague@example.com']);
  rt.call('protectRange', 'Sheet1!C1:C2', 'Example warning', [], true);
  rt.eval(`var solo = SpreadsheetApp.getActiveSpreadsheet().getRange('Sheet1!D1:D2').protect();
    solo.setDescription('Example solo'); solo.removeEditors(['${ME}']); solo.addEditors(['solo@example.com']);`);
  const byDescription = d => userProtections(rt).find(p => p.description === d);
  const key = keyOf(byDescription('Example editors'));
  const alertsBefore = rt.state.alerts.length;

  for (const [remove, pattern] of [[[ME], /never removes you or the spreadsheet owner/], [[OWNER], /never removes you or the spreadsheet owner/]]) {
    const result = rt.call('updateProtectionEditors', key, [], remove);
    assert.equal(result.success, false);
    assert.match(result.error, pattern);
  }
  const empty = rt.call('updateProtectionEditors', keyOf(byDescription('Example solo')), [], ['solo@example.com']);
  assert.match(empty.error, /no editor/);
  const warning = rt.call('updateProtectionEditors', keyOf(byDescription('Example warning')), ['x@example.com'], []);
  assert.match(warning.error, /only shows a warning/);
  const stale = rt.call('updateProtectionEditors', { ...key, description: 'Renamed since' }, ['x@example.com'], []);
  assert.match(stale.error, /has changed since the list was loaded/);
  const invalid = rt.call('updateProtectionEditors', key, ['nope'], []);
  assert.match(invalid.error, /Not a valid email address/);

  assert.equal(rt.state.alerts.length, alertsBefore, 'refused changes never reach the confirmation');
  assert.deepEqual([...byDescription('Example editors').editors].sort(), ['colleague@example.com', ME, OWNER].sort());
});

test('changing editors adds and removes exactly the people picked, after a confirmation that lists them', () => {
  let answer = 'NO';
  const rt = runtime({ alert: () => answer });
  answer = 'YES';
  rt.call('protectRange', 'Sheet1!A1:B2', 'Example editors', ['colleague@example.com', 'stays@example.com']);
  const key = keyOf(userProtections(rt)[0]);

  answer = 'NO';
  const cancelled = rt.call('updateProtectionEditors', key, ['new@example.com'], ['colleague@example.com']);
  assert.equal(cancelled.cancelled, true);
  assert.match(lastAlert(rt).prompt, /Add: new@example\.com/);
  assert.match(lastAlert(rt).prompt, /Remove: colleague@example\.com/);
  assert.ok(userProtections(rt)[0].editors.includes('colleague@example.com'), 'NO changes nothing');

  answer = 'YES';
  const result = rt.call('updateProtectionEditors', key, ['new@example.com'], ['colleague@example.com']);
  assert.equal(result.success, true, result.error);
  assert.deepEqual([...userProtections(rt)[0].editors].sort(), [ME, OWNER, 'new@example.com', 'stays@example.com'].sort());
  const row = auditRows(rt).find(r => r[7] === 'CHANGE_EDITORS');
  assert.equal(row[1], ME);
  assert.match(String(row[5]), /added: new@example\.com/);
  assert.match(String(row[5]), /removed: colleague@example\.com/);
  assert.doesNotMatch(lastAlert(rt).prompt, /domain-wide/);

  // A protection made outside SheetGuard may let the whole organization edit: the confirmation says so.
  rt.sheet('Sheet1')._protections.find(p => p._description === 'Example editors')._proxy.canDomainEdit = () => true;
  rt.call('updateProtectionEditors', key, [], ['new@example.com']);
  assert.match(lastAlert(rt).prompt, /Afterwards these people can edit it: [^\n]*\.\n\nEveryone in your organization can also edit it/);
});

test('removing protections touches only the ones picked, even when another covers the same range', () => {
  let answer = 'YES';
  const rt = runtime({ alert: () => answer });
  rt.call('protectRange', 'Sheet1!A1:B2', 'Example first', []);
  rt.call('protectRange', 'Sheet1!A1:B2', 'Example second', []);
  rt.call('protectRange', 'Sheet1!C1:C3', 'Example third', []);
  rt.call('startAuditing');
  const second = userProtections(rt).find(p => p.description === 'Example second');
  assert.equal(second.ordinal, 1);

  answer = 'NO';
  assert.equal(rt.call('removeProtections', [keyOf(second)]).cancelled, true);
  assert.equal(userProtections(rt).length, 3);

  answer = 'YES';
  const result = rt.call('removeProtections', [keyOf(second)]);
  assert.equal(result.success, true, result.error);
  assert.match(lastAlert(rt).prompt, /Example second/);
  assert.doesNotMatch(lastAlert(rt).prompt, /Example first|Example third/);
  assert.deepEqual(userProtections(rt).map(p => p.description).sort(), ['Example first', 'Example third']);
  assert.equal(auditRows(rt).filter(r => r[7] === 'REMOVE_RANGE_PROTECTION').length, 1);

  const internal = protections(rt).find(p => p.internal);
  const refused = rt.call('removeProtections', [keyOf(internal)]);
  assert.equal(refused.success, false);
  assert.match(refused.error, /managed by the add-on/);
  assert.ok(protections(rt).some(p => p.internal), 'the audit log keeps its protection');
});

test('bulk protection previews, confirms, and skips what is already protected when run again', () => {
  let answer = 'NO';
  const rt = runtime({
    alert: () => answer,
    sheets: {
      'Q1 Sales': [['Region', 'Salary (example)'], ['North', 1], ['South', 2]],
      'Q2 Sales': [['Region', 'Salary (example)'], ['East', 3]],
      Notes: [['Note'], ['Example note']],
    },
  });
  const config = { target: 'sheets', pattern: 'sales', patternType: 'contains', description: 'Example bulk' };

  const preview = rt.call('previewBulkProtection', config);
  assert.deepEqual(plain(preview.matches).map(m => m.sheet), ['Q1 Sales', 'Q2 Sales']);
  assert.equal(rt.call('bulkProtectByPattern', config).cancelled, true);
  assert.match(lastAlert(rt).prompt, /Q1 Sales[\s\S]*Q2 Sales/);
  assert.equal(userProtections(rt).length, 0);

  answer = 'YES';
  const result = rt.call('bulkProtectByPattern', config);
  assert.equal(result.protectedCount, 2, result.error);
  assert.equal(auditRows(rt).filter(r => r[7] === 'BULK_PROTECT_SHEET').length, 2);

  const again = rt.call('bulkProtectByPattern', config);
  assert.equal(again.success, false);
  assert.match(again.error, /already protected/);
  assert.equal(userProtections(rt).length, 2, 're-running never stacks protections');

  const columns = rt.call('bulkProtectByPattern', { target: 'columns', pattern: 'Q1', patternType: 'starts_with', columnPattern: 'salary', columnPatternType: 'contains', editors: ['payroll@example.com'] });
  assert.equal(columns.protectedCount, 1, columns.error);
  const column = userProtections(rt).find(p => p.type === 'RANGE');
  assert.equal(column.range, 'B2:B3', 'header row left out by default');
  assert.ok(column.editors.includes('payroll@example.com') && column.editors.includes(OWNER));

  const badRegex = rt.call('previewBulkProtection', { target: 'sheets', pattern: '([', patternType: 'regex' });
  assert.match(badRegex.error, /not a valid regular expression/);
});

test('turning auditing on and off replaces only this spreadsheet\'s own trigger', () => {
  const rt = runtime();
  rt.eval("ScriptApp.newTrigger('onEditTrigger').forSpreadsheet('other-spreadsheet-id').onEdit().create()");
  const otherId = rt.state.triggers[0].getUniqueId();

  assert.equal(rt.call('startAuditing').success, true);
  assert.equal(rt.call('startAuditing').success, true, 'running it twice is fine');
  const own = rt.state.triggers.filter(t => t.getUniqueId() !== otherId);
  assert.equal(own.length, 1, 'exactly one edit trigger for this spreadsheet');
  assert.equal(own[0].getTriggerSourceId(), 'mock-active-spreadsheet');
  assert.equal(rt.state.properties.user.get('sheetguard_trigger_audit_mock-active-spreadsheet'), own[0].getUniqueId());
  assert.equal(JSON.parse(rt.state.properties.document.get('sheetguard_audit_trigger')).uid, own[0].getUniqueId());

  const stopped = rt.call('stopAuditing');
  assert.equal(stopped.success, true, stopped.error);
  assert.match(lastAlert(rt).prompt, /Turn off change auditing/);
  assert.deepEqual(rt.state.triggers.map(t => t.getUniqueId()), [otherId], 'the other spreadsheet\'s trigger survives');
  assert.equal(rt.state.properties.document.get('sheetguard_audit_trigger'), undefined);
  assert.equal(rt.call('getAuditStatus').on, false);
});

test('only the person running auditing or the owner can turn it off or take it over', () => {
  const rt = runtime({ user: 'bob@example.com' });
  // Alice's trigger is hers, so Bob cannot see it: only the registration is visible.
  rt.state.properties.document.set('sheetguard_audit_trigger', JSON.stringify({ uid: 'alice-trigger', by: 'alice@example.com', since: '2026-12-01T10:00:00Z' }));

  const status = rt.call('getAuditStatus');
  assert.equal(status.on, true);
  assert.equal(status.canTurnOff, false);
  assert.equal(status.canTakeOver, false);
  assert.match(rt.call('stopAuditing').error, /Only they or the spreadsheet owner/);
  assert.match(rt.call('startAuditing').error, /Only they or the spreadsheet owner/);
  assert.equal(rt.state.triggers.length, 0);

  rt.env.user.email = ''; // a blank email is never treated as the owner
  assert.equal(rt.call('startAuditing').success, false);

  rt.env.user.email = OWNER;
  assert.equal(rt.call('getAuditStatus').canTakeOver, true);
  const takeover = rt.call('startAuditing');
  assert.equal(takeover.success, true, takeover.error);
  assert.match(String(auditRows(rt).find(r => r[7] === 'AUDIT_ON')[4]), /taken over from alice@example\.com/);
  assert.equal(JSON.parse(rt.state.properties.document.get('sheetguard_audit_trigger')).by, OWNER);

  // A file in a shared drive has no owner: an identified editor may take over, a blank email never.
  const shared = runtime({ user: '', owner: null });
  shared.state.properties.document.set('sheetguard_audit_trigger', JSON.stringify({ uid: 'alice-trigger', by: 'alice@example.com', since: '2026-12-01T10:00:00Z' }));
  assert.equal(shared.call('getAuditStatus').canTakeOver, false);
  assert.match(shared.call('startAuditing').error, /could not determine your email address/);
  assert.equal(shared.state.triggers.length, 0);
  shared.env.user.email = 'carol@example.com';
  assert.equal(shared.call('getAuditStatus').canTakeOver, true);
  assert.equal(shared.call('startAuditing').success, true);
  assert.equal(JSON.parse(shared.state.properties.document.get('sheetguard_audit_trigger')).by, 'carol@example.com');
});

test('edits are logged under the editor from the event, "unknown" when blank, never the trigger owner', () => {
  const rt = runtime();
  rt.call('updateUserSettings', { auditedSheets: ['Sheet1'], alertEmail: 'security@example.com' });
  rt.call('startAuditing');

  rt.env.user.email = 'editor@example.com';
  rt.edit('Sheet1!B2', 150);
  let row = auditRows(rt).at(-1);
  assert.deepEqual([row[1], row[2], row[3], row[4], row[5], row[7]], ['editor@example.com', 'Sheet1', 'B2', 100, 150, 'EDIT']);

  // Outside the domain Google gives no email; the effective user is the trigger's owner.
  rt.env.user.email = '';
  rt.env.user.effectiveEmail = ME;
  rt.edit('Sheet1!A3', '@SUM(1)');
  row = auditRows(rt).at(-1);
  assert.equal(row[1], 'unknown');
  const lastRow = rt.values(AUDIT).length;
  assert.deepEqual(rawCell(rt, AUDIT, lastRow, 6), { __text: '@SUM(1)' }, 'a value that starts with @ is stored as text');

  const rowsBefore = auditRows(rt).length;
  rt.call('updateUserSettings', { auditedSheets: [] });
  const settingsRows = auditRows(rt).length - rowsBefore;
  rt.edit('Sheet1!A2', 'Example change on an unaudited sheet');
  assert.equal(auditRows(rt).length, rowsBefore + settingsRows, 'unprotected cells of unaudited sheets are not logged');
});

test('an edit past a warning is flagged and emailed to the alert address, throttled, never to the editor', () => {
  const rt = runtime();
  rt.call('updateUserSettings', { alertEmail: 'security@example.com' });
  rt.call('protectRange', 'Sheet1!A1:C3', 'Example <b>warning</b>', [], true);
  rt.call('startAuditing');

  rt.env.user.email = 'editor@example.com';
  rt.edit('Sheet1!B3', 999);
  rt.edit('Sheet1!B2', 998);
  assert.equal(rt.state.emails.length, 1, 'one email per editor per ten minutes');
  const [mail] = rt.state.emails;
  assert.equal(mail.service, 'MailApp');
  assert.equal(mail.to, 'security@example.com');
  assert.equal(mail.htmlBody, undefined, 'plain text, so sheet values cannot inject HTML');
  assert.match(mail.body, /Editor: editor@example\.com/);
  assert.match(mail.body, /Example <b>warning<\/b>/);
  assert.equal(auditRows(rt).filter(r => r[7] === 'EDIT_PAST_WARNING').length, 2, 'every edit is still logged');
  assert.equal(rt.call('getProtectionStatistics').statistics.flaggedEdits, 2);

  rt.env.user.email = 'security@example.com';
  rt.edit('Sheet1!C2', 'Example');
  assert.equal(rt.state.emails.length, 1, 'nobody is emailed about their own edit');
});

test('a page can call only the sidebar, menu and trigger functions, so it cannot forge audit rows or alerts', () => {
  const rt = runtime();
  // Everything else is private (trailing underscore), which google.script.run cannot reach.
  const publicFunctions = [
    'bulkProtectByPattern', 'complianceExportTrigger', 'exportAuditLog', 'exportAuditReport', 'exportComplianceReport',
    'getAllProtections', 'getAllSheets', 'getAuditLogData', 'getAuditStatus', 'getComplianceSchedule',
    'getProtectionStatistics', 'getSelectedRangeA1', 'getUserSettings', 'onEditTrigger', 'onInstall', 'onOpen',
    'openPermissionManager', 'openProtectionManager', 'openSettings', 'previewBulkProtection', 'protectRange',
    'protectSheet', 'quickProtectRange', 'removeProtections', 'scheduleComplianceExport', 'showAbout', 'startAuditing',
    'stopAuditing', 'updateProtectionEditors', 'updateUserSettings', 'viewAuditLog',
  ];
  assert.deepEqual(rt.functionNames().filter(n => !n.endsWith('_')).sort(), publicFunctions);

  const forged = [
    ['logChange', { timestamp: new Date(), user: OWNER, sheet: 'Sheet1', range: 'A1', oldValue: '1', newValue: '2', isProtectedRange: true }],
    ['logProtectionAction', { action: 'AUDIT_OFF', user: OWNER, description: 'Change auditing turned off', timestamp: new Date() }],
    ['sendUnauthorizedEditAlert', { user: OWNER, sheet: 'Sheet1', range: 'A1', timestamp: new Date() }],
    ['getOrCreateAuditSheet'], ['trimAuditLog'], ['shouldAuditSheet', 'Sheet1'], ['rangesOverlap'],
  ];
  for (const [fn, ...args] of forged) {
    assert.throws(() => rt.callFromClient(fn, ...args), /is not a function/, `a page cannot call ${fn}`);
  }
  assert.deepEqual(auditRows(rt), [], 'nothing was written to the audit log');
  assert.equal(rt.state.emails.length, 0, 'no alert was sent');
});

test('when the email quota is used up, the edit is still logged and nothing throws', () => {
  const rt = runtime({ mailQuota: 0 });
  rt.call('updateUserSettings', { alertEmail: 'security@example.com' });
  rt.call('protectRange', 'Sheet1!A1:C3', 'Example warning', [], true);
  rt.call('startAuditing');
  rt.env.user.email = 'editor@example.com';
  rt.edit('Sheet1!B2', 5);
  assert.equal(rt.state.emails.length, 0);
  assert.equal(auditRows(rt).at(-1)[7], 'EDIT_PAST_WARNING');
  assert.ok(rt.state.logs.some(l => /quota is used up/.test(l.message)));

  // The quota can also run out between the check and the send.
  const original = rt.context.MailApp;
  rt.context.MailApp = new Proxy(original, { get: (t, k) => (k === 'getRemainingDailyQuota' ? () => 5 : Reflect.get(t, k)) });
  assert.equal(rt.call('sendUnauthorizedEditAlert_', { user: 'other@example.com', sheet: 'Sheet1', range: 'B2', timestamp: new Date() }), false);
  assert.ok(rt.state.logs.some(l => /could not send/.test(l.message)));
});

test('trigger handlers log a clear message and stop when there is no active spreadsheet', () => {
  const rt = runtime();
  rt.call('startAuditing');
  const rows = auditRows(rt).length;
  withoutActiveSpreadsheet(rt);
  assert.doesNotThrow(() => rt.call('onEditTrigger', { triggerUid: 'trigger-1' }));
  assert.doesNotThrow(() => rt.call('complianceExportTrigger', { triggerUid: 'trigger-2' }));
  const messages = rt.state.logs.map(l => l.message).join('\n');
  assert.match(messages, /edit trigger ran without an active spreadsheet/);
  assert.match(messages, /compliance export ran without an active spreadsheet/);
  assert.equal(rt.state.emails.length, 0);
  assert.equal(auditRows(rt).length, rows, 'nothing was logged');
});

test('sheets SheetGuard did not write are never written to or cleared', () => {
  const rt = runtime({
    sheets: {
      ...ledger(),
      [AUDIT]: [['My own data'], ['keep me']],
      [COMPLIANCE]: [['My own report'], ['keep me too']],
    },
  });
  rt.call('protectRange', 'Sheet1!A1:B2', 'Example', []);
  assert.deepEqual(rt.values(AUDIT), [['My own data'], ['keep me']], 'not logged into a sheet with other headers');

  const report = rt.call('exportComplianceReport');
  assert.equal(report.success, false);
  assert.match(report.error, /was not written by SheetGuard/);
  assert.deepEqual(rt.values(COMPLIANCE), [['My own report'], ['keep me too']]);

  const fresh = runtime();
  assert.equal(fresh.call('exportComplianceReport').success, true);
  assert.equal(fresh.call('exportComplianceReport').success, true, 'its own report is rewritten');
  const secondRun = fresh.values(COMPLIANCE);
  assert.equal(fresh.call('exportComplianceReport').success, true);
  assert.equal(fresh.values(COMPLIANCE).length, secondRun.length, 'without piling up rows');
  assert.equal(secondRun.filter(r => r[0] === 'SheetGuard compliance report').length, 1);
});

test('the audit log keeps the newest entries, and the sidebar gets plain text, newest first', () => {
  const rt = runtime();
  rt.call('startAuditing');
  const header = rt.values(AUDIT)[0];
  // A full log: 5000 entries on a sheet with exactly that many rows, so the next
  // write has to grow the sheet (getRange past the last row throws).
  rt.eval(`SpreadsheetApp.getActiveSpreadsheet().getSheetByName('${AUDIT}').insertRowsAfter(1000, 4001)`);
  const filler = Array.from({ length: 5000 }, (_, i) => [new Date(Date.UTC(2026, 0, 1, 0, i)), 'example@example.com', 'Sheet1', 'A1', '', `old ${i}`, 'No', 'EDIT']);
  rt.setValues(AUDIT, [header, ...filler]);
  rt.call('protectRange', 'Sheet1!A1:B2', 'Example newest', []);

  const values = rt.values(AUDIT);
  assert.deepEqual(values[0], header, 'the header row stays');
  assert.equal(values.length, 5001, 'header plus the newest 5000 entries');
  assert.equal(values[1][5], 'old 1', 'only the oldest entry was removed');
  assert.equal(values.at(-1)[7], 'PROTECT_RANGE');

  const exported = rt.call('exportAuditLog');
  assert.equal(exported.entriesExported, 5000, exported.error);
  assert.equal(rt.values(exported.sheetName).length, 5001, 'exports of more than 999 entries grow the new sheet');

  const data = rt.callFromClient('getAuditLogData', 3);
  assert.equal(data.entries.length, 3);
  assert.equal(data.entries[0].actionType, 'PROTECT_RANGE', 'newest first');
  assert.equal(data.total, 5000);
  const expected = rt.eval(`Utilities.formatDate(new Date('${data.entries[0].timestamp}'), 'America/New_York', 'yyyy-MM-dd HH:mm:ss')`);
  assert.equal(data.entries[0].time, expected, 'times shown in the spreadsheet time zone');
});

test('values reach the sidebar intact and exports never replace an existing sheet', () => {
  const rt = runtime();
  rt.call('protectRange', 'Sheet1!A1:B2', '=Example formula-looking description', []);
  rt.call('startAuditing');
  const today = rt.eval("Utilities.formatDate(new Date(), SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone(), 'yyyy-MM-dd')");
  const exportName = `SheetGuard Audit Export ${today}`;
  rt.eval(`SpreadsheetApp.getActiveSpreadsheet().insertSheet('${exportName}').getRange('A1').setValue('user data')`);

  const calls = [
    ['getAllProtections'], ['getAuditStatus'], ['getAuditLogData', 50], ['getProtectionStatistics'], ['getAllSheets'],
    ['getComplianceSchedule'], ['getUserSettings'], ['getSelectedRangeA1'], ['previewBulkProtection', { target: 'sheets' }],
    ['startAuditing'], ['exportAuditLog'], ['exportComplianceReport'], ['scheduleComplianceExport', { enabled: false }],
  ];
  for (const [fn, ...args] of calls) {
    assert.notEqual(rt.callFromClient(fn, ...args), null, `${fn} returns plain data`);
  }
  assert.deepEqual(rt.state.clientProblems, []);

  assert.equal(rt.values(exportName)[0][0], 'user data', 'the existing sheet is untouched');
  const exportSheet = rt.sheetNames().find(n => n === `${exportName} (2)`);
  assert.ok(exportSheet, 'the export went to a new sheet');
  const row = rt.values(exportSheet).findIndex(r => r[7] === 'PROTECT_RANGE');
  assert.deepEqual(rawCell(rt, exportSheet, row + 1, 5), { __text: '=Example formula-looking description' }, 'still text in the export');
});

test('the scheduled compliance export runs in the spreadsheet time zone and replaces only its own trigger', () => {
  const rt = runtime();
  rt.call('updateUserSettings', { alertEmail: 'security@example.com' });
  rt.eval(`var other = ScriptApp.newTrigger('complianceExportTrigger').timeBased().everyDays(1).atHour(8).create();
    Object.defineProperty(other._spec, 'docId', { value: 'other-spreadsheet-id', configurable: true, writable: true });`);
  const otherId = rt.state.triggers[0].getUniqueId();

  rt.call('scheduleComplianceExport', { enabled: true, frequency: 'daily', hour: 7 });
  const saved = rt.call('scheduleComplianceExport', { enabled: true, frequency: 'weekly', hour: 6 });
  assert.match(saved.message, /weekly on Mondays at 06:00 \(America\/New_York\), emailed/);
  const logged = auditRows(rt).filter(r => r[7] === 'COMPLIANCE_SCHEDULE');
  assert.equal(logged.length, 2, 'each schedule change is logged');
  assert.equal(logged[1][1], ME, 'under the person who changed it');
  assert.match(String(logged[1][4]), /weekly on Mondays at 06:00/);
  const own = rt.state.triggers.filter(t => t.getUniqueId() !== otherId);
  assert.equal(own.length, 1, 'one time-driven trigger for this spreadsheet');
  assert.equal(own[0]._spec.tz, 'America/New_York');
  assert.equal(own[0]._spec.atHour, 6);

  rt.call('complianceExportTrigger', { triggerUid: own[0].getUniqueId() });
  assert.equal(rt.values(COMPLIANCE)[0][0], 'SheetGuard compliance report');
  assert.equal(rt.state.emails.length, 1);
  assert.equal(rt.state.emails[0].to, 'security@example.com');
  assert.match(rt.state.emails[0].body, /Protections in place: 0/);

  // Another user saved the schedule since: this trigger retires itself.
  const schedule = JSON.parse(rt.state.properties.document.get('sheetguard_compliance_schedule'));
  rt.state.properties.document.set('sheetguard_compliance_schedule', JSON.stringify({ ...schedule, triggerUid: 'someone-elses-trigger' }));
  rt.call('complianceExportTrigger', { triggerUid: own[0].getUniqueId() });
  assert.deepEqual(rt.state.triggers.map(t => t.getUniqueId()), [otherId]);
  assert.equal(rt.state.emails.length, 1, 'a retired trigger sends nothing');

  rt.call('scheduleComplianceExport', { enabled: false });
  assert.deepEqual(rt.state.triggers.map(t => t.getUniqueId()), [otherId], 'the other spreadsheet\'s trigger survives');
  const last = auditRows(rt).at(-1);
  assert.deepEqual([last[1], last[7], last[4]], [ME, 'COMPLIANCE_SCHEDULE', 'Scheduled compliance export turned off.']);
});

test('settings are validated and every change is logged with who made it', () => {
  const rt = runtime();
  const bad = rt.call('updateUserSettings', { alertEmail: 'not-an-email' });
  assert.equal(bad.success, false);
  assert.match(bad.error, /not a valid email/);

  rt.call('updateUserSettings', { alertEmail: 'security@example.com', emailAlerts: false });
  const row = auditRows(rt).find(r => r[7] === 'SETTINGS_CHANGED');
  assert.equal(row[1], ME);
  assert.match(String(row[4]), /alert email: \(blank: spreadsheet owner\); email alerts: on/);
  assert.match(String(row[5]), /alert email: security@example\.com; email alerts: off/);
  assert.equal(rt.call('getUserSettings').alertEmail, 'security@example.com');
});

test('while auditing is on, only the person running it or the owner can change the settings', () => {
  const rt = runtime({ user: 'bob@example.com' });
  // Auditing is off: any editor may change the settings.
  assert.equal(rt.call('updateUserSettings', { auditedSheets: ['Sheet1'] }).success, true);

  // Alice turned auditing on; her trigger is hers, so Bob sees only the registration.
  rt.state.properties.document.set('sheetguard_audit_trigger', JSON.stringify({ uid: 'alice-trigger', by: 'alice@example.com', since: '2026-12-01T10:00:00Z' }));
  const before = plain(rt.call('getUserSettings'));
  for (const change of [{ emailAlerts: false }, { alertEmail: 'bob@example.com' }, { auditedSheets: [] }, { auditAllSheets: true }]) {
    const refused = rt.call('updateUserSettings', change);
    assert.equal(refused.success, false, JSON.stringify(change));
    assert.match(refused.error, /run by alice@example\.com\. While it is on, only they or the spreadsheet owner/);
  }
  // Scheduling the compliance export does not make Bob the alert address either.
  assert.equal(rt.call('scheduleComplianceExport', { enabled: true, frequency: 'daily', hour: 7 }).success, true);
  assert.deepEqual(plain(rt.call('getUserSettings')), before, 'nothing changed');
  assert.equal(auditRows(rt).filter(r => r[7] === 'SETTINGS_CHANGED').length, 1, 'only the change made while auditing was off');

  rt.env.user.email = ''; // a blank email is never treated as the owner
  assert.equal(rt.call('updateUserSettings', { emailAlerts: false }).success, false);
  rt.env.user.email = 'alice@example.com';
  assert.equal(rt.call('updateUserSettings', { emailAlerts: false }).success, true, 'the person running auditing may');
  rt.env.user.email = OWNER;
  assert.equal(rt.call('updateUserSettings', { emailAlerts: true, alertEmail: 'security@example.com' }).success, true, 'and so may the owner');
  assert.equal(rt.call('getUserSettings').alertEmail, 'security@example.com');
});

test('turning auditing on says where alerts will be emailed', () => {
  // Settings may be changed by any editor while auditing is off, so the address is shown when it starts.
  const redirected = runtime();
  redirected.call('updateUserSettings', { alertEmail: 'someone-else@example.com' });
  assert.match(redirected.call('startAuditing').message, /Alerts about edits made past a warning are emailed to someone-else@example\.com\. You can change this in Settings\./);

  const seeded = runtime();
  assert.match(seeded.call('startAuditing').message, new RegExp(`emailed to ${ME.replace('.', '\\.')}\\.`));

  const off = runtime();
  off.call('updateUserSettings', { emailAlerts: false });
  assert.match(off.call('startAuditing').message, /Email alerts are off\./);

  const unknown = runtime({ user: '', owner: null });
  assert.match(unknown.call('startAuditing').message, /No alert address is known/);
});

test('the compliance export handler does nothing unless a trigger runs it', () => {
  const rt = runtime();
  rt.call('updateUserSettings', { alertEmail: 'security@example.com' });
  rt.call('scheduleComplianceExport', { enabled: true, frequency: 'daily', hour: 7 });
  const [own] = rt.state.triggers;

  // google.script.run passes plain data, never a trigger event with the schedule's trigger ID.
  for (const event of [undefined, {}, { triggerUid: '' }]) {
    assert.equal(rt.callFromClient('complianceExportTrigger', event), undefined);
  }
  assert.ok(!rt.sheetNames().includes(COMPLIANCE), 'no report was written');
  assert.equal(rt.state.emails.length, 0, 'and none was emailed');
  assert.equal(rt.state.triggers.length, 1, 'the schedule\'s trigger is untouched');

  rt.call('complianceExportTrigger', { triggerUid: own.getUniqueId() });
  assert.equal(rt.values(COMPLIANCE)[0][0], 'SheetGuard compliance report');
  assert.equal(rt.state.emails.length, 1);
});

test('Quick Protect Range protects the selection only after OK, and Cancel leaves it alone', () => {
  const cancel = runtime({ promptButton: 'CANCEL' });
  cancel.select('Sheet1!A2:B3');
  cancel.call('quickProtectRange');
  assert.equal(userProtections(cancel).length, 0);
  assert.match(cancel.state.prompts[0].prompt, new RegExp(`Sheet1!A2:B3[\\s\\S]*${ME.replace('.', '\\.')}`));

  const ok = runtime({ promptButton: 'OK', promptText: 'Example quick protection' });
  ok.select('Sheet1!A2:B3');
  ok.call('quickProtectRange');
  const [protection] = userProtections(ok);
  assert.equal(protection.range, 'A2:B3');
  assert.equal(protection.description, 'Example quick protection');
  assert.deepEqual([...protection.editors].sort(), [ME, OWNER].sort());
});
