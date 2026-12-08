# SheetGuard

**Protect ranges and sheets in Google Sheets, choose exactly who can edit them, and keep an audit log of the edits.**

**Author:** [Isreal Oyarinde](https://github.com/Primus-Izzy) ·
Repository: <https://github.com/Primus-Izzy/SheetGuard> ·
Website: <https://primus-izzy.github.io/SheetGuard/>

SheetGuard is a Google Sheets editor add-on. It manages Google Sheets' own protections from a
sidebar: you protect a range, a sheet or every sheet or column that matches a pattern, pick who may
edit, and review or change the editors later. When you turn on change auditing, edits to protected
ranges (and to the sheets you choose) are written to a hidden audit log in the same spreadsheet.

## Features

- **Protect a range or a whole sheet.** Choose who can edit:
  - **Only the editors listed below**: the people you enter, plus you and the spreadsheet owner,
    who always keep access. Everyone else with edit access to the spreadsheet can no longer edit those
    cells. Domain-wide editing is switched off for the protection, so the list is what decides.
  - **Anyone, after a warning**: everyone with edit access can still edit, after confirming a
    warning. While change auditing is on, each such edit is flagged in the log and can be emailed
    to you.
- **Confirmation before every change.** Protecting, changing editors and removing protections all
  ask a YES/NO question in the spreadsheet that names the ranges or protections and lists exactly
  who will be able to edit. Nothing changes if you answer NO.
- **Bulk protection by pattern.** Protect every sheet whose name contains, starts with, ends with or
  equals some text (or matches a regular expression), or every column whose header matches across
  those sheets, with or without the header row. **Preview Matches** lists what would be protected;
  anything already protected is skipped, so running the same bulk protection twice changes nothing.
- **Manage tab.** Every protection in the spreadsheet with its description, sheet, range and
  editors. **Editors** adds or removes people on one protection; **Remove Selected**,
  **Remove All Range Protections** and **Remove All Protections** remove exactly the protections
  listed in the confirmation. SheetGuard never removes you or the spreadsheet owner from a
  protection, refuses a change that would leave a protection with no editor, and never touches a
  protection you cannot edit or another protection that covers the same cells.
- **Change auditing** (turn it on per spreadsheet on the Audit tab). One edit trigger logs, for each
  edit to a protected range or to an audited sheet: the time, the editor's email address (or
  "unknown"), the sheet, the range and, for a single cell, the old and new value. Protection changes
  made with SheetGuard, turning auditing on or off, compliance schedule changes and settings changes
  are logged too, with who made them. The newest 5,000 entries are kept.
- **Alerts** for edits made past a warning-only protection, emailed to the alert address in
  Settings (or the spreadsheet owner), not to the editor (no email is sent when the edit came from
  that address), and at most one email per editor every ten minutes. Every edit is still logged.
- **Audit export** to a new sheet `SheetGuard Audit Export <date>`; an existing sheet is never
  replaced (a second export the same day gets "(2)").
- **Compliance report** in a `_SheetGuard_Compliance` sheet: every protection with its editors and
  warning-only status, whether auditing is on, and counts of recent audited edits. Run it on demand
  or daily, weekly (Mondays) or monthly (on the 1st) at an hour you choose in the spreadsheet's time
  zone, optionally emailed to the alert address.
- **Quick Protect Range** from the menu for the selected cells (restricted to you and the owner).
- **Settings**: email alerts on or off, the alert address, and whether to audit every sheet or only
  the sheets you tick (protected ranges are always audited while auditing is on).
- Text that starts with `=`, `+`, `-` or `@` is always stored as plain text in the log and reports,
  never as a formula.

## Limitations

- **Sheets enforces protections, not SheetGuard.** A person who is not an editor of a restricted
  range cannot edit it at all, so such attempts never reach the add-on and cannot be logged or
  alerted. What SheetGuard can detect is an edit made past a warning-only protection.
- **The audit log is not complete.** It is written by an installable edit trigger, which does not
  run for changes made by scripts, other add-ons or the Sheets API, nor for some paste, fill and
  undo operations. Multi-cell edits are logged without their old and new values (Google does not
  provide them).
- **The editor is not always known.** Google only shares an editor's email address inside the same
  Google Workspace domain; other editors (for example personal Gmail accounts editing a Workspace
  file) are recorded as "unknown".
- **The audit log is not tamper-proof.** It is a hidden sheet in the same spreadsheet with a
  warning-only protection: anyone who can edit the spreadsheet can unhide it and edit it after a
  warning, and anyone who can open the spreadsheet can read it (hidden is not private). Edits made
  by hand to the log are not logged.
- **Settings are shared.** Settings are stored with the spreadsheet. While change auditing is on,
  only the person running it or the spreadsheet owner can change them; while it is off any editor
  can, so turning auditing on tells you where alerts will be emailed. Each change is logged with the
  old and new value and who made it.
- **Who runs change auditing.** The edit trigger belongs to the person who turned auditing on.
  Only that person or the spreadsheet owner can turn it off or take it over. A file in a shared
  drive has no owner, so there any editor whose email address Google provides can take it over.
- Google's daily email quota applies to alerts and scheduled reports (about 100 recipients a day
  for personal accounts, 1,500 for Google Workspace).

## Install

**Google Workspace Marketplace:** coming soon.

### Try it from source

**(a) Without tools**

1. Create a new Google Sheets spreadsheet.
2. Open **Extensions > Apps Script** and rename the project to `SheetGuard` (the menu is named
   after the project).
3. In **Project Settings** (gear icon), tick **Show "appsscript.json" manifest file in editor**.
4. Copy every file from [`src/`](src/) into the project with the same name: `Code.gs`,
   `Sidebar.html` and `Settings.html` (use **+ > HTML** for the HTML files), and replace the
   contents of `appsscript.json`.
5. Save, go back to the spreadsheet and reload it. The menu appears under **Extensions >
   SheetGuard**.
6. The first time you use it, Google asks you to authorize the permissions listed below.

**(b) With [clasp](https://github.com/google/clasp)**

1. Turn on the Apps Script API at <https://script.google.com/home/usersettings>.
2. In this folder run:

   ```bash
   npm install
   npm run deploy -- login    # sign in to Google (once per computer)
   npm run deploy -- setup    # create the Apps Script project and .clasp.json (once)
   npm run deploy -- push     # upload src/
   ```

3. Run `npm run deploy -- open` (or open the project from <https://script.google.com>), then choose
   **Deploy > Test deployments**, select **Editor add-on**, pick a test spreadsheet and click
   **Install** (or **Execute**). Open that spreadsheet and use **Extensions > SheetGuard**.

## Usage

1. **Extensions > SheetGuard > Open Protection Manager** opens the sidebar on the **Protect** tab,
   which shows how many protections exist and whether change auditing is on.
2. **Protect Range**: type a range such as `B2:D20` or `Budget!B2:D20` (or select cells and click
   **Use Selected Range**), enter a description, choose **Who can edit** and, for "Only the editors
   listed below", any extra editors (one email address per line). Click **Protect Range** and answer
   **YES** to the question that lists who will be able to edit.
3. **Protect Sheet** works the same way for a whole sheet. A sheet that is already protected is
   left alone; change its editors on the Manage tab.
4. **Bulk Protect by Pattern**: choose sheets or columns, the patterns and who can edit, click
   **Preview Matches**, then **Protect Matches** and confirm.
5. **Manage** tab: click **Editors** on a protection, tick the people to remove and/or enter people
   to add, then **Apply Changes** and confirm. Tick protections and click **Remove Selected** to
   remove them. **Extensions > SheetGuard > Manage Permissions** opens the sidebar on this tab.
6. **Audit** tab: click **Turn On Change Auditing**. From then on edits are logged; **Recent
   Activity** shows the newest entries, **Export Full Report** copies the log to a new sheet and
   **View Full Log** (also **Extensions > SheetGuard > View Audit Log**) shows the hidden log sheet.
   **Turn Off Change Auditing** asks for confirmation and keeps the existing log.
7. **Compliance Export** (Protect tab): **Export Now** writes the report sheet; choose a schedule,
   hour and whether to email it, then **Save Schedule**.
8. **Extensions > SheetGuard > Settings**: alert emails on or off, the alert address (blank means
   the spreadsheet owner), and which sheets to audit besides protected ranges.
9. **Extensions > SheetGuard > Quick Protect Range** protects the selected cells for you and the
   owner after a prompt that names the range; **Export Audit Report** exports the log from the
   menu.

## Permissions

| Scope | Why |
|---|---|
| `https://www.googleapis.com/auth/spreadsheets.currentonly` | Read and change the protections of this spreadsheet, and write SheetGuard's hidden audit log, audit exports and compliance report in it. Only the spreadsheet where you use SheetGuard. |
| `https://www.googleapis.com/auth/script.container.ui` | Show the sidebar, the Settings dialog and the YES/NO confirmations. |
| `https://www.googleapis.com/auth/script.scriptapp` | Create the one edit trigger that logs changes after you turn on change auditing, and the one time-driven trigger for a scheduled compliance report; remove them when you turn them off. |
| `https://www.googleapis.com/auth/script.send_mail` | Send alert emails and scheduled report summaries with `MailApp` to the alert address in Settings or the spreadsheet owner (send only; SheetGuard cannot read your mail). |
| `https://www.googleapis.com/auth/userinfo.email` | Read your email address (and the editor's, in the edit trigger, where Google provides it) to keep you as an editor, refuse changes that would remove you or the owner, and record who made each change. |

## Privacy

- Your data stays in your Google account. Protections are Google Sheets' own; the audit log
  (`_SheetGuard_Audit_Log`, hidden), audit exports and the compliance report are sheets in the same
  spreadsheet.
- The audit log holds, for each logged edit, the time, the editor's email address (or "unknown"),
  the sheet, the range and the old and new value of single-cell edits. Everyone who can open the
  spreadsheet can read it.
- Settings, which user's trigger runs change auditing and the compliance schedule are stored in this
  spreadsheet's add-on properties (document properties); the IDs of your own triggers are stored in
  your user properties. After an alert, the editor's address is kept in the add-on's document cache
  for ten minutes so that no second alert is sent for the same editor.
- Emails (alerts and compliance summaries) are sent from your account only to the alert address in
  Settings or the spreadsheet owner. Alerts contain the editor, sheet, range, time and protection
  description; compliance summaries contain counts.
- SheetGuard does not call any service outside Google and loads no external scripts, fonts or
  stylesheets.

## Development

```bash
npm install
npm test          # static checks, runtime smoke tests and unit tests (node:test)
npm run test:ui   # renders the sidebar and dialog in headless Chromium (npx playwright install chromium)
npm run check     # readable static-check report
```

Layout:

- `src/` - the add-on: `Code.gs`, `Sidebar.html`, `Settings.html`, `appsscript.json`
- `test/` - unit tests (`sheetguard.test.mjs`) plus the shared static and smoke tests
- `test-ui/` - browser tests (`ui.test.mjs` clicks every button, `sheetguard-flows.test.mjs` drives
  the main flows)
- `tools/` - static checker, Apps Script mock runtime (`gas-mock`), UI harness and the clasp deploy
  helper (synced from a shared template; do not edit here)
- `specs/` - original design documents (they describe a larger roadmap than what is implemented)

See [TESTING.md](TESTING.md) for the test report and [CHANGELOG.md](CHANGELOG.md) for changes.

## Contributing

Issues and pull requests are welcome on
[GitHub](https://github.com/Primus-Izzy/SheetGuard/issues). Please run `npm test` and
`npm run test:ui` before opening a pull request.

## License

[MIT](LICENSE)
