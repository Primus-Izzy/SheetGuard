# SheetGuard test report

Version 1.1.0, tested 2026-12-08.

This version starts from the owner's August 2026 remediation of SheetGuard, which added the
Settings dialog, bulk protection by pattern, the compliance export with a schedule, alerts that go
to the owner instead of the editor, a working server side for **Use Selected Range** and escaping in
the sidebar. No earlier review of SheetGuard existed, so this is a full review of the owner's
version; the four January problems named in the task were used as hints. Line numbers refer to the
owner's August 2026 files unless a section says otherwise.

SheetGuard changes who may edit parts of a spreadsheet, so permissions, identity and the audit log
were treated as security-critical: every change is confirmed in the spreadsheet with an exact list,
SheetGuard never acts on more than the user picked, and each refusal path has a test.

## Permissions, identity and the audit log

| Rule | How the code enforces it | Tests |
|---|---|---|
| Confirm before changing who can edit, listing exactly what changes | `protectRange`, `protectSheet`, `bulkProtectByPattern`, `updateProtectionEditors`, `removeProtections` and `stopAuditing` ask a YES/NO question on the server that names the ranges or protections and the editors (who keeps access, who is added, who is removed); NO changes nothing and logs nothing. Quick Protect Range's prompt names the range and who keeps access. | unit 1, 3, 6, 7, 8, 10, 24; flow 1, 2 |
| Never lock out the current user or the owner | Both are always kept on new protections (`alwaysKeptEditors_`); `updateProtectionEditors` refuses to remove either; a protection is never restricted when neither the user nor the owner is known and no editor was listed. | unit 1, 4, 5 |
| Never leave a protection with no editor | `planEditors_` and `updateProtectionEditors` refuse such a change before asking. | unit 4, 5 |
| Act only on what the user picked | Protections are identified by sheet, type, range, position and description; a list that changed since it was loaded is refused. Overlapping protections on the same range are never removed together. A sheet that is already protected is not overwritten; bulk protection skips anything already protected. | unit 3, 5, 7, 8 |
| Record the right person, or "unknown" | Menu and sidebar actions record the person using SheetGuard. In the edit trigger the editor comes from the event or `Session.getActiveUser()`, never `Session.getEffectiveUser()` (the trigger's owner); a blank address is recorded as "unknown". | unit 4, 11; flow 1 |
| A blank or unknown email is never authorised | It is never treated as the owner, cannot take over or turn off another user's change auditing, cannot change the settings while someone else runs auditing, and cannot restrict a protection to nobody. (SheetGuard has no approval workflow, so there is no self-approval path.) | unit 4, 10, 21 |
| The audit log is written only by SheetGuard | The log and compliance sheets are recognised by a header or title SheetGuard wrote; a sheet of the same name that SheetGuard did not write is never written to, trimmed or cleared. Both get a warning-only protection, and SheetGuard refuses to change or remove their protections. The docs say plainly that this is a speed bump, not tamper-proofing. | unit 2, 7, 16 |
| Pages reach only what the sidebar, dialogs, menu and triggers need | Every other server function ends in `_`, which `google.script.run` cannot call, so no page or browser console can write audit rows or send alerts directly; a test pins the list of public functions. The compliance export handler does nothing without a trigger ID, and the edit handler needs a real edit event. | unit 13, 23 |
| Only the people who may turn auditing off may weaken it | While change auditing is on, only the person whose trigger runs it or the spreadsheet owner may change the settings (email alerts, the alert address, the audited sheets); scheduling the compliance export never changes the alert address for someone else. Turning auditing on says where alerts will be emailed. | unit 21, 22 |
| Mail only to the add-on's own records, safely | Alerts and reports go only to the alert address in Settings or the spreadsheet owner, never to the editor; plain text (no HTML to escape); at most one email per trigger run and one per editor every ten minutes; the quota is checked and send errors are caught. | unit 12, 14, 23 |
| Values that look like formulas stay text | `safeCell_` prefixes an apostrophe to text starting with `=`, `+`, `-` or `@` in the log, the export and the compliance report. | unit 11, 18 |
| Triggers belong to one spreadsheet | Trigger IDs are stored per user and spreadsheet; only that trigger (or this spreadsheet's triggers in `getUserTriggers`) is replaced or deleted; a trigger that is no longer the registered one retires itself; handlers stop with a log message when there is no active spreadsheet. | unit 9, 15, 19, 23 |

## How it was tested

| Suite | Command | What it covers | Result |
|---|---|---|---|
| Static checks | `npm run check` (also part of `npm test`) | Syntax, sidebar and dialog wiring, menu handlers, HTML file references, Apps Script API usage typechecked against `@types/google-apps-script`, add-on structure (`onOpen`/`onInstall`/`createAddonMenu`, AuthMode.NONE safety), manifest scopes, unescaped `innerHTML`, secrets | 0 errors, 0 warnings |
| Runtime smoke tests | `npm test` (`test/smoke.test.mjs`) | The code loads in the Apps Script mock, the menu builds in AuthMode.NONE and FULL, `onInstall` adds the menu, every menu item runs alone and in sequence | 12/12 pass |
| Unit tests | `npm test` (`test/sheetguard.test.mjs`) | 24 tests, listed below | 24/24 pass |
| Browser test | `npm run test:ui` (`test-ui/ui.test.mjs`) | Renders the sidebar and the Settings dialog in headless Chromium with `google.script.run` wired to the real server code, fills in fields and clicks every button | pass |
| Browser flow tests | `npm run test:ui` (`test-ui/sheetguard-flows.test.mjs`) | 2 tests that drive the 300 px sidebar and the Settings dialog like a user, answering the YES/NO confirmations | 2/2 pass |
| Owner's checkers | the owner's `tools/*.js`, run on the final `src/` | wiring, smoke, ux, xss, honesty, callgraph, scopes, apisig, run, idtest, crud, formula, injection, undo, finance, logic, tz, locale, silent, stub, dead, addon, blast, preview | 0 findings, see below |

### Unit tests (`test/sheetguard.test.mjs`)

1. Protecting a range asks first (NO protects and logs nothing), the confirmation lists you, the owner and the listed editor, editor addresses are matched case-insensitively, and the change is logged under the person who made it.
2. Invalid editor addresses, editors on a warning-only protection, SheetGuard's own sheets and invalid ranges are refused before any confirmation is shown.
3. Protecting a whole sheet with a warning (no editor list) works; protecting a sheet that is already protected is refused before asking and its editor list stays untouched.
4. With a blank email address and no known owner, restricting a range is refused (it would lock everyone out); with a known owner, the owner keeps access and the change is logged as "unknown".
5. Changing editors refuses to remove you or the owner, to leave a protection without an editor, to edit a warning-only protection, to act on a list that changed since it was loaded, and invalid addresses, all before asking.
6. Changing editors adds and removes exactly the people picked; the confirmation lists "Add:" and "Remove:"; NO changes nothing; the change is logged with both lists; for a protection that allows domain-wide editing the confirmation says everyone in the organization can also edit it.
7. Removing one of two protections on the same range removes only that one (the confirmation names only it); SheetGuard's own log protection cannot be removed.
8. Bulk protection previews the matching sheets, NO protects nothing, YES protects and logs them, a second run is refused because everything is already protected (nothing stacks), column protection leaves out the header row and keeps the listed editor and the owner, and an invalid regular expression is reported.
9. Turning auditing on twice leaves exactly one edit trigger for this spreadsheet, stored per user and spreadsheet and registered in the document; turning it off (after a confirmation) removes it while another spreadsheet's SheetGuard trigger survives.
10. Another user cannot turn off or take over someone else's change auditing, a blank email address cannot either, and the spreadsheet owner can take over (logged). In a file without an owner (shared drive) a blank address still cannot take over, an identified editor can.
11. Edits are logged under the editor from the event, "unknown" when Google gives no address (even though the trigger's owner is known), `@SUM(1)` is stored as text, and unprotected cells of unaudited sheets are not logged.
12. An edit past a warning-only protection is flagged, emailed once with `MailApp` to the alert address in plain text (the protection description `Example <b>warning</b>` appears as text), throttled to one email per editor, every edit still logged and counted in the statistics; nobody is emailed about their own edit.
13. The public server functions are exactly the sidebar, dialog, menu and trigger functions (31 names); calling `logChange`, `logProtectionAction`, `sendUnauthorizedEditAlert` and the four other former helpers through `google.script.run` fails with "is not a function", and nothing is logged or emailed.
14. With the email quota used up the edit is still logged and the reason is logged; a send that fails after the quota check is caught.
15. Both trigger handlers log a clear message and stop when there is no active spreadsheet; nothing is logged or emailed.
16. A sheet named `_SheetGuard_Audit_Log` or `_SheetGuard_Compliance` that SheetGuard did not write is never written to or cleared; SheetGuard's own compliance report is rewritten without piling up rows.
17. A full log (5,000 entries on a sheet that has to grow) keeps the newest 5,000 and removes only the oldest; exporting 5,000 entries works; the sidebar receives the newest entries first, as plain text, with times in the spreadsheet's time zone.
18. Thirteen sidebar calls return plain data through `google.script.run` (nothing arrives as `null`); the audit export goes to a new "(2)" sheet when a sheet of that name exists, which stays intact; a description starting with `=` stays text in the export.
19. The scheduled compliance export uses the spreadsheet's time zone, keeps exactly one trigger for this spreadsheet while another spreadsheet's trigger survives, writes the report and emails the alert address, logs each schedule change under the person who made it, and a trigger that is no longer the registered one retires itself without sending anything.
20. Settings are validated, and each change is logged with the old and new values and who made it.
21. While another user runs change auditing, an editor cannot turn alerts off, change the alert address, audit fewer sheets or audit all of them (nothing changes and nothing is logged), and scheduling the compliance export does not make them the alert address; a blank address cannot change settings either; the person running auditing and the owner can. With auditing off, any editor can.
22. Turning auditing on says where alerts will be emailed: an address someone else set, the person turning it on when none was set, "Email alerts are off", or that no address is known.
23. Calling the compliance export handler from a page (no event, an empty event, a blank trigger ID) writes no report, sends nothing and leaves the schedule's trigger alone; the schedule's own trigger still exports and emails.
24. Quick Protect Range: Cancel leaves the range alone; OK protects it for you and the owner.

### Browser flow tests (`test-ui/sheetguard-flows.test.mjs`)

1. In the 300 px sidebar: **Use Selected Range** fills in the selection; **Protect Range** with NO and then YES (the confirmation lists the editors); a warning-only sheet protection disables the editor field; the Manage tab lists every protection (descriptions escaped, "(you)" and "(owner)" labels, no buttons on SheetGuard's own protection); the Editors panel offers only removable people, and the confirmation reads exactly "Add: new@example.com / Remove: colleague@example.com"; **Remove Selected** removes the ticked protection; change auditing is turned on, another user's edit appears in Recent Activity, and turning it off asks first; the export reports its sheet. The spreadsheet's time zone is Europe/Berlin.
2. Bulk protection preview, apply and a second preview ("Nothing new matches ... 1 already protected"); **Manage Permissions** opens the sidebar on the Manage tab; the Settings dialog rejects an invalid alert address, saves a valid one and the audited sheets, and logs one settings change.

## Problems known before this review, checked against the owner's version

### The January problems named in the task

Of the four, the owner had fixed one; three were still present and are fixed here.

| # | January problem | Owner's version | Final version |
|---|---|---|---|
| J1 | The edit trigger was built with `ScriptApp.newTrigger('onEditTrigger').onEdit()` without `forSpreadsheet()`, which throws. | Still present (`Code.gs:77-79`). | Fixed; see bug 2 below. |
| J2 | `exportAuditLog()` returned a Sheet object, so the sidebar received `null`. | Still present (`Code.gs:1051`). | Returns the sheet name; see bug 14. |
| J3 | The `onInstall` smoke test failed. | Still present: `onInstall` (`Code.gs:40-46`) does not call `onOpen`. | Fixed; see bug 1. |
| J4 | The Settings dialog was never written. | Fixed: `Settings.html` added. | Kept, with three fixes (new bug N8). |

### Our static checker on the owner's version

| Finding | Final version |
|---|---|
| error `MANIFEST_SCOPE_MISSING`: `GmailApp` (`Code.gs:973`, `1270`) needs `https://mail.google.com/`, which the manifest did not request | Fixed: mail is sent with `MailApp` and `script.send_mail`. |
| error `API_NOT_FOUND` `Code.gs:78`: `onEdit` does not exist on `TriggerBuilder` | Fixed (`forSpreadsheet(spreadsheet).onEdit()`). |
| warning `MANIFEST_SCOPE_EXTRA`: `gmail.send` requested but not needed | Removed. |
| warning `SCOPE_RESTRICTED`: `https://mail.google.com/` is restricted | Gone: no restricted scope is used. |

`npm run check` now reports 0 errors and 0 warnings.

### Already fixed in the owner's version

These came from the portfolio audits of the January code. The owner's fixes were kept.

| January problem | The owner's fix | Final version |
|---|---|---|
| Settings menu item opened a missing `Settings.html`. | The Settings dialog. | Kept (N8). |
| Alerts were emailed to `Session.getActiveUser()`, the person who made the edit. | `getAlertRecipient_` / `seedAlertRecipient_` (`Code.gs:898-942`): the alert address in Settings, else the owner. | Kept. The address is now recorded when someone turns on auditing or schedules a report, and no email is sent when the alert address made the edit itself. |
| Sheet names were inserted into the sidebar unescaped. | `escapeHtml` on sheet names and `jsArg` for `onclick` arguments (`Sidebar.html:1153`, `1580`). | Kept; the protection list was rebuilt with every value escaped and buttons that pass an index instead of text. |
| **Use Selected Range** only told the user to select a range and click again. | `getSelectedRangeA1` (`Code.gs:1590-1611`) reads the real selection. | Kept; it now returns the range with its sheet name. The button calling it was broken (N1). |
| Dates rendered in the script's time zone. | `userTimeZone_` (`Code.gs:1573-1580`). | Kept and used for every date shown or emailed. |

## Bugs still present in the owner's version, fixed here

These are in code that came from the January original and that the owner kept.

| # | Owner's file:line | Symptom | Fix |
|---|---|---|---|
| 1 | `Code.gs:40-46` | `onInstall` did not call `onOpen`, so the menu did not appear right after installing; instead it installed the edit trigger silently. | `onInstall(e)` calls `onOpen(e)`; change auditing is turned on explicitly on the Audit tab. |
| 2 | `Code.gs:66-90` | `installEditTrigger` built the trigger without `forSpreadsheet()` (`77-79`), which throws, so change auditing never started; before that it deleted every `onEditTrigger` trigger from `ScriptApp.getProjectTriggers()` (`69-74`), which in an add-on lists the user's triggers in every spreadsheet. | `startAuditing` / `stopAuditing`: the trigger is created with `forSpreadsheet()`, its ID is stored in user properties per spreadsheet and registered in the document; only that trigger (and this spreadsheet's in `getUserTriggers`) is ever replaced or deleted; only its creator or the owner can turn it off or take it over; a trigger that is no longer registered removes itself. |
| 3 | `Code.gs:95-129` | The editor came from `Session.getActiveUser()` (`99`) and was logged blank when Google did not provide it; `e.oldValue \|\| ''` and `e.value \|\| ''` (`111-112`) logged `0` and `FALSE` as blank and multi-cell edits as empty changes; no guard for a missing active spreadsheet or event. | Editor from `e.user` or the active user, "unknown" when blank; values kept as they are (dates as text in the spreadsheet's zone); multi-cell edits say how many cells changed; guards that log a message and stop. |
| 4 | `Code.gs:117-124`, `693-723` | The "unauthorized edit" alert could not work: Sheets blocks people who may not edit a restricted range before any trigger runs, so the branch only fired when the editor's address was blank (authorised editors outside the domain) and `isAuthorizedEditor` returned `true` on any error (`721`). | Edits made past a warning-only protection, the one case that can be detected, are logged as `EDIT_PAST_WARNING` and alerted. |
| 5 | `Code.gs:134-185` | `protectRange` changed who could edit without asking and without saying that everyone else loses access; looked the range up on the active sheet (`136-137`), so a range picked on another sheet was protected on the wrong one; created the protection (`140`) before the editors were checked, so an invalid address threw after it existed, leaving a listed protection that, per the Apps Script documentation, still mirrors the spreadsheet's own permissions (everyone can edit); left domain-wide editing on; compared addresses case-sensitively; logged a blank user for personal accounts (`167`). | Addresses validated first; a YES/NO confirmation lists who will be able to edit; the range may carry its sheet name; `configureNewProtection_` removes a protection whose setup fails; `setDomainEdit(false)`; addresses normalised; "unknown" when blank. |
| 6 | `Code.gs:173`, `234` | `protectRange` and `protectSheet` returned `protectionId: protection.getProtectionType()`, an enum, so `google.script.run` delivered `null` and the sidebar's success handler failed (`Sidebar.html:1213`, `1250`): the protection was created but never confirmed. | Plain results (range, description, editors, warning-only). |
| 7 | `Code.gs:190-246` | Besides the problems of bug 5, `sheet.protect()` (`202`) returns a sheet's existing protection, so protecting an already protected sheet silently replaced its description and editor list. | An already protected sheet is refused before asking; its editors are changed on the Manage tab. |
| 8 | `Code.gs:526-571` | `protection.getEditors()` (`540`, `554`) throws for a protection the user cannot edit, so the whole protection list (and the statistics) failed for any collaborator who was not an editor of every protection. | Editors are read only when `canEdit()`; such protections are listed as "You cannot edit this protection". |
| 9 | `Code.gs:578-633` | `removeProtection(sheet, range)` removed every range protection with that A1 notation (`595`), including other overlapping protections, and every protection of a sheet; logged a removal even when nothing was removed; no confirmation on the server. | `removeProtections(keys)` resolves exactly the listed protections, refuses SheetGuard's own and ones the user cannot edit, asks with the list, and logs each removal. |
| 10 | `Code.gs:741-795` | `appendRow` of raw values (`756`, `784`): a value or description starting with `=` (also `+`, `-`, `@`) became a live formula in the audit log. | Every log, export and report row goes through `safeCell_`. |
| 11 | `Code.gs:797-831` | The audit log was found by name only (`800`), so a sheet of the user's with that name would be appended to and trimmed; the log was unprotected; inserting it left the user on the new hidden sheet. | Recognised by its header row, otherwise left alone and nothing is logged; a warning-only protection is added; the user's sheet is reactivated. |
| 12 | `Code.gs:836-846` | Trimming deleted `numRows - 5000` rows (`840`), keeping 4,999 entries. | Deletes `numRows - 1 - 5000`. |
| 13 | `Code.gs:851-889` | `getAuditLogData` returned `Date` timestamps (`867`), so the sidebar received `null` and its audit list failed (`Sidebar.html:1437`); `values.slice(1, limit + 1)` (`866`) took the oldest entries, so after 100 entries "recent activity" (and the statistics and compliance counts, which read 1,000) showed the oldest. | Reads only the newest rows, returns plain text (ISO timestamp and a formatted time in the spreadsheet's zone), newest first. |
| 14 | `Code.gs:983-1062` | `exportAuditLog` named the sheet with `toLocaleDateString()` (`991`) in the server's locale and zone, deleted an existing sheet of that name (`997`: a second export the same day destroyed the first), returned the Sheet object (`1051`, `null` in the sidebar, `Sidebar.html:1501`), and `getRange(2, 1, data.length, …)` (`1029`) failed past 999 entries on the new 1,000-row sheet. | A new uniquely named sheet (`yyyy-MM-dd` in the spreadsheet's zone, then "(2)"); the sheet grows as needed; returns the sheet name; values sanitised again. |
| 15 | `Code.gs:944-981` | Alerts used `GmailApp.sendEmail` (`973`), which needs the restricted `https://mail.google.com/` scope that the manifest lacked, so every alert failed and the error was swallowed; the time used `toLocaleString()` (`965`); one email per edit with no quota check. | `MailApp` (`script.send_mail`), quota check, errors caught and logged, time in the spreadsheet's zone, at most one email per editor every ten minutes (document cache). |
| 16 | `Code.gs:1350-1407` | "Recent Violations" (`unauthorizedAttempts`, `1366`) used the same filter as protected edits, so every edit of a protected range by an authorised editor counted as a violation. | Replaced by "Edits Past a Warning"; SheetGuard's own protections are left out of the counts. |
| 17 | `Code.gs:1322-1348` | `updateUserSettings` merged any keys without checking them (`1336`), and nothing recorded who changed the alert address. | Only the four known settings, each validated; every change is logged with old and new values and who made it. |
| 18 | `Code.gs:1503-1510` | **Manage Permissions** showed an alert and then opened the sidebar on the Protect tab. | Opens the sidebar on the Manage tab. |
| 19 | `Code.gs:1525-1544`; `Sidebar.html:897-901` | The About box and the sidebar help promised "real-time protection monitoring", "email alerts for unauthorized edit attempts" and "complete audit trails". | Both describe what SheetGuard does and its limits. |
| 20 | `Code.gs:55` | `setWidth(400)` on the sidebar (sidebars are always 300 px). | Removed; the sidebar was checked at 300 px. |
| 21 | `Code.gs:1546-1559`, `1294-1296` | Unused `include` and `getVersion` (the owner's `dead.js` flags `getVersion`), and settings nothing read (`maxAuditEntries`, `autoTrimAudit`, `warningOnlyMode`). | Removed. |
| 22 | `Sidebar.html:1105-1124` | `switchTab` relied on the browser's global `event`; called from the Protect Sheet quick action it highlighted the quick action instead of the tab. | Tabs carry `data-tab`; `showTab(name)` needs no event. |
| 23 | `Sidebar.html:1135-1138`, `1222-1225`, `1259-1262`, `1292-1295`, `1367-1370`, `1445-1448`, `1507-1510`, `1521-1523`, `1492-1494`, `1534-1540` | Failure handlers that showed no error message (or only logged to the console), and calls (`viewAuditLog`, `openSettings`) with no handlers at all. | Every call has a failure handler that shows the message. |
| 24 | `Sidebar.html:1373-1429` | **Remove All** asked only in a browser `confirm()`, then sent one `removeProtection` per protection on timers, without failure handlers, counting `success: false` results as removed and (by range) removing protections that were not listed. | One `removeProtections(keys)` call with the server's confirmation. |
| 25 | `Sidebar.html:1469` | Audit times formatted with `toLocaleString()` in the browser's zone. | Server-formatted times in the spreadsheet's zone. |
| 26 | `Sidebar.html:1`, `907-911` | A UTF-8 byte-order mark before `<!DOCTYPE html>`, and the loading overlay sat at the bottom of the page instead of over it. | Removed; the overlay is fixed over the sidebar. |

## New bugs found in the owner's version, fixed here

These are in code the owner added in August 2026.

| # | Owner's file:line | Symptom | Fix |
|---|---|---|---|
| N1 | `Sidebar.html:1176` | **Use Selected Range** passed `handleError`, which is not defined anywhere, to `withFailureHandler`, so clicking the button threw a `ReferenceError` before the server was called and the box was never filled. | A defined failure handler; the flow test clicks the button. |
| N2 | `Code.gs:334-405`, `416-503`, `254-271` | Bulk protection of sheets called `sheet.protect()` (`463`) on sheets that were already protected, replacing their descriptions, editor lists and warning mode; column protection added a duplicate protection on every run; the confirmation (`436-438`) did not say who would keep access; editors listed with "warning only" were silently ignored; with no editors and a blank user address, `addEditor('')` failed after each protection had been created. | The preview lists already protected sheets and ranges as skipped; the confirmation lists the sheets or columns and who will be able to edit; editors with warning-only are refused; the new protections are configured by `configureNewProtection_` (removed again on failure) with you and the owner kept. |
| N3 | `Code.gs:509-521` | `appendAuditRows_` wrote with `getRange(lastRow + 1, …)` (`516`), which throws past the sheet's last row, so once the log filled the 1,000 rows of a new sheet, bulk protection log rows were lost silently. | `writeAuditRows_` grows the sheet first (`ensureRows_`), under a document lock. |
| N4 | `Code.gs:1080-1142` | The compliance report cleared any sheet named `_SheetGuard_Compliance` (`1095`) without checking that SheetGuard wrote it; its values were written unsanitised; its counts came from the oldest 1,000 log entries (bug 13); it listed editors through the failing `getAllProtections` (bug 8). | Clears the sheet only when A1 holds the report title, otherwise refuses with a message; values sanitised; newest entries; "(not visible to you)" for protections the user cannot edit; SheetGuard's own protections counted in a note instead of listed; the report sheet gets a warning-only protection. |
| N5 | `Code.gs:1184-1228` | `scheduleComplianceExport` deleted every `complianceExportTrigger` trigger in `getProjectTriggers()` (`1191-1195`), that is the user's schedules in all their other spreadsheets; `atHour()` without `inTimezone()` (`1199-1203`) ran in the script's time zone (`Africa/Lagos`) although the message (`1220`) said "in this spreadsheet's time zone"; when two users saved a schedule, both triggers ran. | Only this user's trigger for this spreadsheet is replaced; `inTimezone(spreadsheet time zone)`; the schedule records which trigger runs it, and any other trigger retires itself at its next run; each schedule change is logged. |
| N6 | `Code.gs:1237-1275` | The scheduled export emailed with `GmailApp` (`1270`, the missing restricted scope); no guard for a missing active spreadsheet. | `MailApp` through `sendMail_`; the handler logs a message and stops without a spreadsheet. |
| N7 | `appsscript.json` | `"timeZone": "Africa/Lagos"` and the `gmail.send` scope (not enough for `GmailApp`, which needs the restricted full-Gmail scope). | `Etc/UTC`; five scopes: `spreadsheets.currentonly`, `script.container.ui`, `script.scriptapp`, `script.send_mail`, `userinfo.email`. |
| N8 | `Settings.html:122-129`, `142`, `251-252`, `228` | The dialog promised alerts for "unauthorized edit attempts"; it did not say that edits are only logged while auditing is on; saving sent an empty audited-sheet list when the sheet list had failed to load, wiping the saved choice; a load failure showed no reason. | Accurate texts (including that settings apply to everyone and are logged); the audited sheets are only saved once the list has loaded; the error is shown. |

## Found in the final review, fixed here

| # | Owner's file:line | Symptom | Fix |
|---|---|---|---|
| F1 | `Code.gs:665`, `728`, `741`, `769`, `797`, `836`, `944` | `logChange`, `logProtectionAction` and `sendUnauthorizedEditAlert`, and four other helpers no page uses, were public server functions, so any page or the browser console could call them through `google.script.run`: write rows to the audit log under any name and action (for example "change auditing turned off" by the owner) and email alerts about edits that never happened to the alert address. | All seven are private (trailing `_`); unit 13 pins the list of public functions and checks that the forged calls fail with nothing logged or emailed. |
| F2 | `Code.gs:1237` | `complianceExportTrigger`, which has to be public for its trigger, wrote the report and emailed it whenever anyone called it from a page. | It does nothing without a trigger ID, and a trigger that is not the schedule's retires itself (unit 23). |
| F3 | `Code.gs:1322` | Any editor could change the settings at any time: turn email alerts off, send them to themselves, or stop their own sheet being audited while auditing was on, although only the person running auditing or the owner may turn auditing off. Scheduling the compliance export also made the scheduler the alert address when none was set. | While auditing is on, only those two can change the settings (a blank address never can); turning auditing on says where alerts will be emailed, since anyone may change the settings while it is off (unit 21, 22). |
| F4 | `updateProtectionEditors` (added in this review) | The confirmation said "Afterwards these people can edit it" even when the protection, made outside SheetGuard, allows domain-wide editing, so everyone in the organization could still edit it. | The confirmation says so and how to limit it; SheetGuard does not change it unasked (unit 6). |

## Features

**Kept from the owner's version:** the Settings dialog; bulk protection by sheet name or column
header pattern with Preview Matches and a YES/NO confirmation; the compliance report with its
daily, weekly or monthly schedule and email; alerts to the configured address or the owner, never
to the editor; Use Selected Range reading the real selection; Quick Protect Range; the audit export;
the statistics; the menu. Nothing of the owner's was removed except dead code and the pieces
replaced by working versions (listed under Removed in CHANGELOG.md).

**Added in this review:** confirmations that list exactly who will be able to edit (for single,
bulk, editor changes and removals); the warning-only option ("Anyone, after a warning") for ranges,
sheets and bulk protection; the Editors panel to add or remove people on one protection; Remove
Selected; change auditing turned on and off from the Audit tab, with who runs it and the
owner-only takeover; logging of settings changes and compliance schedule changes; a warning-only
protection on SheetGuard's own sheets; Manage Permissions opening on the Manage tab; honest help
and About texts.

## The owner's checkers

Run with a copy of the owner's `tools` folder on `layout/SheetGuard` (the final `src/` files):

| Checker | Result |
|---|---|
| wiring, smoke, ux, xss, honesty, callgraph, scopes, apisig, addon, tz, stub | 0 issues |
| dead | 91 functions, 0 unreachable (an intermediate version had two leftovers, `installEditTrigger` and `isRangeProtected`, both removed) |
| run | 16 functions executed, 0 errors |
| formula, blast | 4 transforms kept formulas; 3 stayed inside the selection |
| silent | 3 menu items give feedback or do work, 0 do not |
| injection, crud, idtest, undo, preview, locale, finance, logic | nothing to exercise in this add-on (SheetGuard has no record-creating or transform functions they recognise) |

On the owner's own version the same checkers reported only one finding (`dead`: `getVersion`). They
did not catch the problems above, and where they disagree with our checker the Apps Script
documentation decides:

- **Scopes.** `scopes.js` accepts `gmail.send` for `GmailApp`. `GmailApp` needs
  `https://mail.google.com/` (a restricted scope); `gmail.send` only covers the Gmail API's send
  method. Our checker reported the missing scope. Fixed by sending with `MailApp` and
  `script.send_mail`; both checkers now agree.
- **APIs.** `apisig.js` checks argument counts, so `newTrigger(...).onEdit()` without
  `forSpreadsheet()` passed; our checker's typecheck reports it (`API_NOT_FOUND`).
- **Values sent to the sidebar.** No owner checker looks at what server functions return to
  `google.script.run`; the enum, `Sheet` and `Date` results (bugs 6, 13, 14) were found with the
  mock's `callFromClient`, which reports them.
- **Clicks.** `smoke.js` loads each page but does not click, so it reported no problem on the owner's
  sidebar although **Use Selected Range** threw when clicked (N1). Our browser test clicks every
  button and the flow test clicks this one.
- **Time zones.** `tz.js` looks for `Session.getScriptTimeZone()`; it does not flag `atHour()`
  without `inTimezone()` (N5) or `toLocaleString()` (bugs 15, 25).

## Known limitations

- Sheets enforces protections itself: a person who may not edit a restricted range is blocked
  before any script runs, so those attempts are never logged or alerted. Only edits past a
  warning-only protection can be detected.
- The audit log comes from an installable edit trigger, which does not run for changes made by
  scripts, other add-ons or the Sheets API, nor for some paste, fill and undo operations. Multi-cell
  edits are logged without old and new values (Google does not send them). The log is therefore not
  complete.
- Google only reveals an editor's email address inside the same Google Workspace domain; other
  editors are recorded as "unknown".
- The audit log is a hidden sheet with a warning-only protection. Anyone who can edit the
  spreadsheet can unhide it and change it after a warning, and anyone who can open the spreadsheet
  can read it (including old values of protected cells). It is a record, not tamper-proof evidence;
  manual changes to it are not logged. A restricting protection was not used because SheetGuard
  writes to the log as the person using it (protection and settings changes), so a log only the owner
  could edit would stop other editors' changes from being logged.
- Settings are stored with the spreadsheet. While change auditing is on, only the person running it
  or the spreadsheet owner can change them; while it is off any editor can, so turning auditing on
  says where alerts will be emailed. Each change is logged with old and new values and who made it.
- The edit trigger runs as the person who turned auditing on. If that person loses access, nothing is
  logged until the owner (or, in a shared drive, another identified editor) turns it on again from
  their account; the Audit tab shows whose trigger runs it.
- Google's daily email quota applies (about 100 recipients a day for personal accounts, 1,500 for
  Google Workspace); alerts are limited to one per editor every ten minutes.
- The audit log keeps the newest 5,000 entries; older ones are deleted.

## Mock differences worked around in the tests

- `Spreadsheet.getOwner()` always returns the current user in the mock; each test runtime patches it
  to return a separate owner (or none, for a shared drive).
- `Protection.removeEditors()` in the mock removes the owner and the current user, which real Apps
  Script never does; the tests check that SheetGuard never asks for that.
- `Protection.canEdit()` is always `true` and `canDomainEdit()` always `false` in the mock, so the
  "protection you cannot edit" listing and `setDomainEdit(false)` are not exercised; both are in the
  manual checklist. The domain-wide editing note in the editor confirmation is tested by overriding
  `canDomainEdit()` on one protection.
- Triggers and user properties are shared by every simulated user of one runtime, so another user's
  trigger is simulated by writing only its document registration.
- `rt.edit()` fires every edit trigger, including ones created for other spreadsheets, so the
  "other spreadsheet" tests do not call it; time-driven triggers in the mock are not tied to a
  spreadsheet, so the test ties the other spreadsheet's trigger to another document by hand.
- `SpreadsheetApp.getActiveSpreadsheet()` never returns `null` in the mock; the trigger tests
  replace `SpreadsheetApp` with a proxy that does.
- The test helper `rt.setValues()` writes past a sheet's last row without growing it, so the
  full-log test grows the audit sheet with `insertRowsAfter` first (real `getRange` past the last row
  throws, which is what `ensureRows_` handles).
- The mock only turns text starting with `=` into a formula, so the `+`, `-` and `@` cases of the
  formula guard are checked through the stored text value.
- `LockService` locks always succeed in the mock, so lock contention is not exercised.

## Manual checklist in real Google Sheets

1. Install a test deployment (README, "Try it from source"). **Extensions > SheetGuard** shows the
   seven menu items right after installing; each opens or answers.
2. **Open Protection Manager**: the sidebar is 300 px wide. Select `B2:C5` on another sheet, click
   **Use Selected Range**: the box shows the sheet-qualified range. Protect it with one extra editor:
   the YES/NO question lists you, the owner and that editor; after YES, **Data > Protect sheets and
   ranges** shows the protection with exactly those editors.
3. With a second account that is not an editor of that range, try to edit it: Sheets blocks the
   edit and the Manage tab (opened by that account) lists the protection as one it cannot edit,
   without failing.
4. In a Google Workspace file shared with the whole domain, protect a range: the protection's
   "Restrict who can edit" does not include "everyone in the domain".
5. Protect a sheet "Anyone, after a warning", turn on change auditing, set an alert address in
   Settings and edit the sheet from a second account (click through the warning): the edit appears in
   Recent Activity as `EDIT_PAST_WARNING` and one email arrives; a second edit within ten minutes is
   logged without another email.
6. Type the text `'=1+1` into an audited cell (so the cell holds the text `=1+1`): in the hidden log
   the New Value cell shows `=1+1` and the formula bar shows no formula (`LIVE_TEST_FINDINGS.md`,
   formula injection: the apostrophe guard stores text and reads back without the apostrophe). Do the
   same with a protection description starting with `=` and export the log.
7. Edit a protected range from an account outside your domain (or a personal Gmail account): the
   log shows "unknown", not the trigger owner's address.
8. Open a second spreadsheet with SheetGuard and turn auditing on there, then turn it off in the
   first: in the Apps Script editor's **Triggers** page the second spreadsheet's `onEditTrigger` is
   still there. Do the same with a compliance schedule.
9. Schedule a daily compliance export for the next hour: it runs once during that hour in the
   spreadsheet's time zone (File > Settings), even if your computer is in another zone, and the email
   arrives at the alert address.
10. From a second account (not the owner) open the Audit tab: it says who runs auditing, offers no
    Turn Off button, and **Run It From My Account** is not offered; as the owner it is.
11. Two protections on the same range: remove one from the Manage tab; the other stays.
12. Rename one of your own sheets to `_SheetGuard_Compliance` with your own data, then click
    **Export Now**: SheetGuard refuses and your data is untouched.
13. **Quick Protect Range** names the range and who keeps access before protecting
    (`LIVE_TEST_FINDINGS.md`: quick actions should always name the range they touched), and every
    menu item gives visible feedback.
14. Run **Preview Matches** and then **Protect Matches** for a column pattern: exactly the previewed
    ranges are protected, nothing outside them, and a second preview says they are already protected.
