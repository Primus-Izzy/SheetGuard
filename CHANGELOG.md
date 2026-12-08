# Changelog

## 1.1.0 - 2026-12-08

Compared with the original 1.0.0.

### Fixed

- Change auditing never started: the edit trigger was built without `forSpreadsheet()`, which throws in Apps Script, and setting it up deleted the user's SheetGuard edit triggers in every other spreadsheet. Auditing is now turned on per spreadsheet from the Audit tab, and only this spreadsheet's own trigger (found by its stored ID) is ever replaced or removed.
- `onInstall` did not add the menu.
- The sidebar received `null` instead of a result after protecting a range or a sheet (the result held an Apps Script enum), after exporting the audit log (it held a Sheet object) and when loading the audit log (it held dates), so it never confirmed the action or showed the log. All results are now plain data.
- **Use Selected Range** only told you to select a range and click the button again; it now fills in the selected range with its sheet name.
- Protecting a range or sheet changed who could edit without asking, and did not say that everyone else would lose edit access. Every protection, editor change and removal now asks a YES/NO question that lists exactly who will be able to edit, or which protections will be removed.
- An invalid editor address made protecting fail after the protection had been created, leaving a listed protection that, unconfigured, still let everyone edit. Addresses are now checked first, and a protection whose setup fails is removed again.
- Protections left domain-wide editing on, so in a Google Workspace domain everyone in the domain could still edit a "restricted" range; editor addresses were compared case-sensitively; a range was always looked up on the active sheet, even if the user had switched sheets after choosing it.
- Protecting a sheet that was already protected silently replaced its description and editor list.
- Removing a protection removed every protection on the same range; **Remove All** asked only in a browser pop-up, sent one request per protection and counted failed removals as removed.
- The protection list failed entirely for a collaborator who could not edit one of the protections (Google does not reveal the editors of those); such protections are now listed without their editors.
- Edits: values of `0` and `FALSE` were logged as blank, multi-cell edits were logged as empty changes, and the editor was recorded as blank when Google did not provide it (now "unknown").
- The "unauthorized edit" alert could not detect unauthorized edits (Sheets blocks them before any trigger runs) but fired for authorized editors whose email address Google did not share. Alerts now report edits made past a warning-only protection.
- Alerts were sent with `GmailApp`, which needs the restricted full-Gmail scope that the manifest did not request, so every alert failed silently; the January version also emailed the person who made the edit. Alerts now use `MailApp` and go to the alert address in Settings (or the spreadsheet owner), with at most one email per editor every ten minutes and a quota check.
- Text starting with `=`, `+`, `-` or `@` was written into the audit log as a live formula; it is now stored as plain text in the log, the export and the compliance report.
- The audit log was found by name only, so a sheet of the user's with that name would have been written to and trimmed; it is now recognised by its header row. The log also had no protection; it now has a warning-only protection, and creating it no longer switches the user to the hidden sheet.
- Trimming kept 4,999 entries instead of 5,000; the sidebar's recent activity (and the statistics) showed the oldest entries once the log held more than 100; writing many log rows at once, and exporting more than 999 entries, failed once a sheet's 1,000 rows were used.
- Exporting the audit log deleted an existing sheet with the same name (a second export on the same day replaced the first).
- The "Recent Violations" count was every edit of a protected range, including authorized ones.
- Times were shown in the browser's or the server's time zone; they are now in the spreadsheet's time zone.
- Any page or the browser console could write made-up entries to the audit log and send alert emails about edits that never happened, through server functions no page used (`logChange`, `logProtectionAction`, `sendUnauthorizedEditAlert` and four helpers); they are now private. The scheduled compliance export also ran, and emailed its report, whenever a page called its handler; it now runs only from its trigger.
- Any editor could turn email alerts off, send them to themselves or stop their sheet being audited while change auditing was on. While it is on, only the person running it or the spreadsheet owner can change the settings, and scheduling the compliance export no longer makes the scheduler the alert address.
- The sidebar's tabs depended on the browser's global `event`, several failures showed no message or none at all, the loading overlay sat at the bottom of the page, and the Settings menu item opened a dialog that did not exist in 1.0.0.

### Added

- Settings dialog: email alerts on or off, the alert address (blank means the spreadsheet owner), and whether to audit every sheet or only the sheets you tick. Saving keeps the audited sheets if the sheet list failed to load, and every change is recorded in the audit log with who made it.
- "Anyone, after a warning" (warning-only) protection for ranges, sheets and bulk protection.
- Bulk protection by sheet name or column header pattern (contains, starts with, ends with, exact, regular expression), with **Preview Matches**; anything already protected is skipped, and the confirmation lists the sheets or columns and who will be able to edit.
- **Editors** panel on the Manage tab to add or remove people on one protection; **Remove Selected** for ticked protections. You and the spreadsheet owner are never removed, and a change that would leave a protection with no editor is refused.
- Change auditing controls on the Audit tab, showing whether auditing is on and whose trigger runs it. Only that person or the spreadsheet owner can turn it off or take it over; a blank email address is never treated as the owner. A trigger that is no longer the registered one removes itself at its next run.
- Compliance report (`_SheetGuard_Compliance` sheet) listing every protection, its editors and recent audit activity, on demand or daily, weekly or monthly at a chosen hour in the spreadsheet's time zone, optionally emailed to the alert address. A sheet of that name that SheetGuard did not write is never cleared, and only this user's trigger for this spreadsheet is replaced.
- Protection changes, turning auditing on or off, compliance schedule changes and settings changes are all recorded in the audit log.
- **Manage Permissions** opens the sidebar on the Manage tab.
- Turning auditing on says where alerts will be emailed (or that they are off).
- The editor change confirmation says when a protection made outside SheetGuard lets everyone in the organization edit it.
- Trigger handlers stop with a clear log message when no active spreadsheet is available.
- `appsscript.json` with the V8 runtime, Stackdriver logging, `Etc/UTC` and the five narrowest scopes the code needs.
- Unit tests, browser flow tests, README, TESTING.md and Marketplace listing data.

### Changed

- The statistics tile "Recent Violations" became "Edits Past a Warning".
- **Quick Protect Range** names the range and who keeps access in its prompt, and protects the range on its own sheet.
- The audit export sheet is named with the date in the spreadsheet's time zone (`SheetGuard Audit Export yyyy-MM-dd`, then "(2)", "(3)" for further exports that day).
- The About box and the sidebar's help describe what SheetGuard actually does and its limits.
- The sidebar is the standard 300 px wide (the 400 px width was ignored by Sheets), the quick actions are real buttons, and confirmations happen in the spreadsheet instead of browser pop-ups.

### Removed

- Installing the edit trigger silently at install time (`installEditTrigger`), replaced by **Turn On Change Auditing**.
- `removeProtection(sheet, range)`, `isRangeProtected` and `isAuthorizedEditor`, replaced by removal of exactly the listed protections and by detecting edits past a warning-only protection.
- The unused helpers `include` and `getVersion`, and the settings `maxAuditEntries`, `autoTrimAudit` and `warningOnlyMode`, which nothing read.
- The `gmail.send` scope (alerts use `MailApp` with `script.send_mail`).

## 1.0.0

- Original release: range and sheet protection, an edit trigger for change auditing to a hidden log sheet, unauthorized-edit email alerts, audit log export, statistics and a protection manager sidebar.
