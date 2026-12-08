// Browser test of SheetGuard's main flows with realistic example data (the generic ui.test.mjs only
// clicks around a sample spreadsheet): protect a range and a sheet from the sidebar, answer NO and
// YES to the confirmation, change a protection's editors, remove a protection, turn change
// auditing on and off and see an edit in the activity list, preview bulk protection, export the
// log, open the sidebar on the Manage tab, and save the Settings dialog. google.script.run is wired
// to the real server code running in tools/gas-mock.
//
// Requires Playwright with Chromium: npx playwright install chromium
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createAddonRuntime } from '../tools/gas-mock/index.mjs';
import { loadPlaywright } from '../tools/ui-harness.mjs';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));
const pw = loadPlaywright();
const ME = 'me@example.com';
const OWNER = 'owner@example.com';

function bridgeScript(serverFunctions) {
  return `(() => {
    const names = ${JSON.stringify(serverFunctions)};
    window.__pending = 0;
    const runner = (success, failure) => {
      const r = { withSuccessHandler: fn => runner(fn, failure), withFailureHandler: fn => runner(success, fn), withUserObject: () => r };
      for (const name of names) {
        r[name] = (...args) => {
          window.__pending++;
          window.__gasCall(name, JSON.stringify(args)).then(raw => {
            const res = JSON.parse(raw);
            setTimeout(() => {
              window.__pending--;
              if (res.ok) { if (success) success(res.value); }
              else if (failure) failure(new Error(res.error));
              else console.error('google.script.run.' + name + ' failed without a failure handler: ' + res.error);
            }, 0);
          });
        };
      }
      return r;
    };
    window.google = { script: { run: runner(null, null), host: { close() {}, setHeight() {}, setWidth() {} } } };
  })();`;
}

async function settle(page) {
  await page.waitForTimeout(50);
  for (let i = 0; i < 200 && (await page.evaluate(() => window.__pending)); i++) await page.waitForTimeout(25);
  await page.waitForTimeout(50);
}

async function openUi(browser, rt, ui, width = 300) {
  const page = await browser.newPage({ viewport: { width, height: 1100 } });
  const errors = [];
  page.on('pageerror', error => errors.push(`${error.name}: ${error.message}`));
  page.on('console', message => message.type() === 'error' && errors.push(message.text()));
  page.on('dialog', dialog => {
    errors.push(`unexpected browser dialog: ${dialog.message()}`);
    dialog.dismiss();
  });
  await page.route('**/*', route => (/^(data:|about:blank)/.test(route.request().url()) ? route.continue() : route.abort()));
  await page.exposeBinding('__gasCall', async (_source, name, json) => {
    try {
      const value = rt.callFromClient(name, ...JSON.parse(json));
      for (const problem of rt.state.clientProblems.splice(0)) errors.push(`unsendable return value from ${problem.fn}(): ${problem.problems.join('; ')}`);
      return JSON.stringify({ ok: true, value: value === undefined ? null : value });
    } catch (error) {
      return JSON.stringify({ ok: false, error: String(error.message) });
    }
  });
  const html = ui.html.replace(/<head[^>]*>/i, head => `${head}<script>${bridgeScript(rt.functionNames().filter(n => !n.endsWith('_')))}</script>`);
  await page.setContent(html, { waitUntil: 'load' });
  await settle(page);
  return { page, errors };
}

function exampleRuntime(answer) {
  const rt = createAddonRuntime(SRC, {
    user: { email: ME },
    timeZone: 'Europe/Berlin',
    uiResponses: { alert: () => answer.value },
    spreadsheet: {
      name: 'Example budget (sample data)',
      sheets: {
        Budget: [['Line item (example)', 'Q1', 'Q2'], ['Example rent', 1200, 1200], ['Example travel', 300, 450]],
        Archive: [['Example archived row'], ['Example 2025 total']],
      },
    },
  });
  rt.spreadsheet.getOwner = () => rt.env.makeUser(OWNER); // mock gap: getOwner() returns the current user
  return rt;
}

// The sidebar numbers protections in the order getAllProtections() lists them, internal ones included.
const allProtections = rt => JSON.parse(JSON.stringify(rt.call('getAllProtections').protections));
const userProtections = rt => allProtections(rt).filter(p => !p.internal);

test('protecting, changing editors, removing and auditing work from the sidebar', { skip: !pw && 'playwright is not installed', timeout: 180000 }, async () => {
  const answer = { value: 'YES' };
  const rt = exampleRuntime(answer);
  rt.call('openProtectionManager');
  const browser = await pw.chromium.launch();
  try {
    const { page, errors } = await openUi(browser, rt, rt.lastUi());
    const click = async selector => {
      await page.click(selector);
      await settle(page);
    };
    const text = async selector => (await page.textContent(selector)).replace(/\s+/g, ' ').trim();
    const alertText = () => text('.container > .alert');

    // Use Selected Range reads the real selection.
    rt.select('Budget!B2:C3');
    await click('button[onclick="useSelectedRange()"]');
    assert.equal(await page.inputValue('#protectRangeInput'), 'Budget!B2:C3');

    // Answering NO in the spreadsheet's confirmation protects nothing.
    await page.fill('#rangeDescription', 'Example <b>approved</b> figures');
    await page.fill('#rangeEditors', 'colleague@example.com\nstays@example.com');
    answer.value = 'NO';
    await click('button[onclick="protectRange()"]');
    assert.match(await alertText(), /Cancelled\. Nothing was protected\./);
    assert.equal(userProtections(rt).length, 0);
    assert.match(rt.state.alerts.at(-1).prompt, /colleague@example\.com[\s\S]*Everyone else/);

    answer.value = 'YES';
    await click('button[onclick="protectRange()"]');
    assert.match(await alertText(), /Protected Budget!B2:C3\. Who can edit: .*colleague@example\.com/);
    assert.equal(await page.inputValue('#protectRangeInput'), '', 'the form is cleared');

    // A warning-only sheet protection: the editors box is disabled.
    await page.selectOption('#sheetSelector', 'Archive');
    await page.fill('#sheetDescription', 'Example archive warning');
    await page.selectOption('#sheetMode', 'warning');
    assert.equal(await page.isDisabled('#sheetEditors'), true);
    await click('button[onclick="protectSheet()"]');
    assert.match(await alertText(), /Sheet "Archive" protected\. Anyone can edit it after confirming a warning\./);

    // Manage tab: sheet data is shown as text, and you and the owner are labelled.
    await click('.tab[data-tab="manage"]');
    const items = await page.locator('#protectionsList .protection-item').allTextContents();
    assert.equal(items.length, 3, 'two protections plus the audit log\'s own');
    assert.match(items[2], /SheetGuard's own sheet: warning only, managed by the add-on/);
    assert.equal(await page.locator('#protectionsList .protection-item').nth(2).locator('button, input').count(), 0, 'the audit log protection has no actions');
    const listHtml = await page.innerHTML('#protectionsList');
    assert.ok(listHtml.includes('Example &lt;b&gt;approved&lt;/b&gt; figures'), 'descriptions are escaped');
    assert.match(items.join(' '), /me@example\.com \(you\)/);
    assert.match(items.join(' '), /owner@example\.com \(owner\)/);
    assert.match(items.join(' '), /Warning only/);

    // Change editors: you and the owner cannot be ticked.
    const rangeIndex = allProtections(rt).findIndex(p => p.type === 'RANGE');
    await click(`button[onclick="openEditorPanel(${rangeIndex})"]`);
    assert.equal(await page.isVisible('#editorPanel'), true);
    const rows = await page.locator('#editorPanelCurrent .editor-row').allTextContents();
    assert.equal(rows.length, 4);
    assert.equal(await page.locator('#editorPanelCurrent .editor-remove').count(), 2, 'only colleague and stays can be removed');
    const colleagueBox = page.locator('#editorPanelCurrent .editor-row', { hasText: 'colleague@example.com' }).locator('input');
    await colleagueBox.check();
    await page.fill('#editorPanelAdd', 'new@example.com');
    await click('button[onclick="applyEditorChanges()"]');
    assert.match(await alertText(), /Editors of .* updated/);
    assert.match(rt.state.alerts.at(-1).prompt, /Add: new@example\.com\nRemove: colleague@example\.com/);
    const editors = userProtections(rt).find(p => p.type === 'RANGE').editors.sort();
    assert.deepEqual(editors, [ME, 'new@example.com', OWNER, 'stays@example.com'].sort());

    // Remove the ticked protection only.
    const archiveIndex = allProtections(rt).findIndex(p => p.sheet === 'Archive');
    await page.check(`#protectionsList .protection-select[data-index="${archiveIndex}"]`);
    await click('button[onclick="removeSelectedProtections()"]');
    assert.match(await alertText(), /Removed 1 protection/);
    assert.deepEqual(userProtections(rt).map(p => p.sheet), ['Budget']);
    assert.match(rt.state.alerts.at(-1).prompt, /Archive/);

    // Audit tab: turn auditing on, see another person's edit, turn it off.
    await click('.tab[data-tab="audit"]');
    assert.match(await text('#auditStatusText'), /^Off:/);
    await click('#auditOnButton');
    assert.match(await text('#auditStatusText'), /^On: edits are logged by your account since/);
    assert.equal(await page.isVisible('#auditOffButton'), true);
    rt.env.user.email = 'colleague@example.com';
    rt.edit('Budget!B2', 1300);
    rt.env.user.email = ME;
    await click('button[onclick="refreshAuditLog()"]');
    const entries = await page.locator('#auditLogList .audit-entry').allInnerTexts();
    assert.match(entries[0].replace(/\s+/g, ' '), /colleague@example\.com • Budget • B2 "1200" → "1300" EDIT \(PROTECTED\)/i);
    assert.match(entries[0], /\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/, 'time formatted by the server');

    answer.value = 'NO';
    await click('#auditOffButton');
    assert.match(await alertText(), /Cancelled\. Change auditing is still on\./);
    answer.value = 'YES';
    await click('#auditOffButton');
    assert.match(await text('#auditStatusText'), /^Off:/);
    assert.equal(rt.state.triggers.length, 0);

    // Export: a new sheet each time.
    await click('button[onclick="exportAuditReport()"]');
    assert.match(await alertText(), /Audit log exported: \d+ entries in the new sheet "SheetGuard Audit Export \d{4}-\d{2}-\d{2}"/);

    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});

test('bulk preview, the Manage start tab and the Settings dialog work in the browser', { skip: !pw && 'playwright is not installed', timeout: 180000 }, async () => {
  const answer = { value: 'YES' };
  const rt = exampleRuntime(answer);
  const browser = await pw.chromium.launch();
  try {
    rt.call('openProtectionManager');
    const { page, errors } = await openUi(browser, rt, rt.lastUi());
    const click = async selector => {
      await page.click(selector);
      await settle(page);
    };
    await page.fill('#bulkPattern', 'arch');
    await click('button[onclick="previewBulkProtection()"]');
    assert.match(await page.textContent('#bulkPreviewResult'), /1 match\(es\) across 1 sheet\(s\), 2 row\(s\): Archive\./);
    await page.selectOption('#bulkMode', 'warning');
    await click('button[onclick="applyBulkProtection()"]');
    assert.match(await page.textContent('.container > .alert'), /Protected 1 of 1 matching sheet/);
    await click('button[onclick="previewBulkProtection()"]');
    assert.match(await page.textContent('#bulkPreviewResult'), /Nothing new matches that pattern\. 1 already protected/);
    assert.deepEqual(errors, []);
    await page.close();

    // Manage Permissions opens the same sidebar on the Manage tab.
    rt.call('openPermissionManager');
    const manage = await openUi(browser, rt, rt.lastUi());
    assert.equal(await manage.page.isVisible('#manageTab'), true);
    assert.equal(await manage.page.isVisible('#protectTab'), false);
    assert.match(await manage.page.textContent('.tab.active'), /Manage/);
    assert.deepEqual(manage.errors, []);
    await manage.page.close();

    // Settings: a bad address is refused in the page; a good one is saved and logged.
    rt.call('openSettings');
    const settings = await openUi(browser, rt, rt.lastUi(), 600);
    await settings.page.fill('#alertEmail', 'not an address');
    await settings.page.click('#saveBtn');
    await settle(settings.page);
    assert.match(await settings.page.textContent('#alertHost'), /valid notification email/);
    await settings.page.fill('#alertEmail', 'security@example.com');
    await settings.page.check('#sheet-0');
    await settings.page.click('#saveBtn');
    await settle(settings.page);
    assert.match(await settings.page.textContent('#alertHost'), /Settings saved/);
    const saved = rt.call('getUserSettings');
    assert.equal(saved.alertEmail, 'security@example.com');
    assert.deepEqual(JSON.parse(JSON.stringify(saved.auditedSheets)), ['Budget']);
    const logged = rt.values('_SheetGuard_Audit_Log').filter(r => r[7] === 'SETTINGS_CHANGED');
    assert.equal(logged.length, 1);
    assert.equal(logged[0][1], ME);
    assert.deepEqual(settings.errors, []);
  } finally {
    await browser.close();
  }
});
