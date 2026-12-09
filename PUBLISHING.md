# Publishing SheetGuard on the Google Workspace Marketplace

This guide takes SheetGuard from this repository to a public listing on the
[Google Workspace Marketplace](https://workspace.google.com/marketplace). Steps 1 to 3 are done once
per Google account; the rest once per add-on. Google's reference:
[Publish an add-on](https://developers.google.com/workspace/add-ons/how-tos/publish-add-on-overview),
[Configure the Marketplace SDK](https://developers.google.com/workspace/marketplace/enable-configure-sdk),
[Create a store listing](https://developers.google.com/workspace/marketplace/create-listing).

**OAuth verification needed:** yes, sensitive-scope verification (free; Google asks for a demo video and it typically takes up to about 10 days).
Check the classification Google shows for each scope on the consent screen's Data Access page; it is authoritative.

## 1. Prepare your computer (once)

1. Install [Node.js](https://nodejs.org) 22 or later and [Git](https://git-scm.com).
2. Turn on the Apps Script API for your Google account: <https://script.google.com/home/usersettings>.
3. In this folder: `npm install`, then `npm run deploy -- login` (opens a browser to sign in).

## 2. Website and domain (once for all add-ons)

The listing needs a homepage, privacy policy, terms of service and support URL. They are already
written for SheetGuard and served by GitHub Pages:

| Page | URL |
|---|---|
| Homepage | https://primus-izzy.github.io/SheetGuard/ |
| Privacy policy | https://primus-izzy.github.io/SheetGuard/privacy.html |
| Terms of service | https://primus-izzy.github.io/SheetGuard/terms.html |
| Support | https://github.com/Primus-Izzy/SheetGuard/issues |

They are published from the `Primus-Izzy.github.io` repository (Settings > Pages > Deploy from
branch `main`, folder `/`). For the OAuth consent screen, Google must see that you own the domain:
in [Google Search Console](https://search.google.com/search-console) add the URL-prefix property
`https://primus-izzy.github.io/`, choose *HTML file* verification, and put the downloaded file in `publish/site-extra/` of
the GSheet-Addons repository (the website is rebuilt from that repository each time it is published,
so a file committed straight to `Primus-Izzy.github.io` would be removed). Once the website has been
published again with the file, press Verify. One verification covers all add-ons.

## 3. Create the Apps Script project

```bash
npm run deploy -- setup
npm run deploy -- push
```

`setup` creates a standalone Apps Script project called "SheetGuard" and writes `.clasp.json`
(keep it; it is ignored by git). To try the add-on before publishing: `npm run deploy -- open`, then
in the Apps Script editor **Deploy > Test deployments > Install**, open any spreadsheet and use
**Extensions > SheetGuard**.

## 4. Google Cloud project

1. In the [Google Cloud console](https://console.cloud.google.com/projectcreate) create a project
   named `sheetguard`. Note its **project number** (Dashboard).
   Publishing needs this *standard* project; the default one Apps Script creates cannot be used.
2. In the Apps Script editor: **Project Settings > Google Cloud Platform (GCP) Project > Change
   project**, paste the project number, and confirm.

## 5. OAuth consent screen (Google Auth Platform)

In the Cloud console open **Google Auth Platform** (formerly *OAuth consent screen*):

- **Branding**: App name `SheetGuard` (50 characters max, must not contain "Google"); user support
  email; app logo `docs/assets/logo-120.png`; app homepage, privacy policy and terms links from the
  table above; authorized domain `primus-izzy.github.io`; developer contact email.
- **Audience**: User type **External**, then **Publish app** so the status is *In production* (an app
  left in *Testing* or set to *Internal* is a common rejection reason).
- **Data access**: add exactly these scopes (the same list as `src/appsscript.json`):

| Scope | What users see | Justification to paste |
|---|---|---|
| `https://www.googleapis.com/auth/spreadsheets.currentonly` | View and manage the spreadsheet you use the add-on in | Reads and changes the protections of the current spreadsheet and writes SheetGuard's hidden audit log, audit exports and compliance report there, in the current spreadsheet only. |
| `https://www.googleapis.com/auth/script.container.ui` | Display and run third-party web content in prompts and sidebars inside Google applications | Shows the Protection Manager sidebar, the Settings dialog and the YES/NO confirmations inside Google Sheets. |
| `https://www.googleapis.com/auth/script.scriptapp` | Allow the add-on to run when you are not present (triggers) | Creates the one edit trigger that logs changes after the user turns on change auditing, and the one time-driven trigger for a scheduled compliance report, and removes them when they are turned off. |
| `https://www.googleapis.com/auth/script.send_mail` | Send email as you | Sends alert emails and scheduled compliance report summaries with MailApp to the alert address set in Settings, or the spreadsheet owner (send only; SheetGuard cannot read email). |
| `https://www.googleapis.com/auth/userinfo.email` | See your primary Google Account email address | Reads the email address of the person using SheetGuard, and of the editor in the edit trigger where Google provides it, to keep that person as an editor, to refuse changes that would remove them or the owner, and to record who made each change. |

- **Verification**: submit the app for verification. Record a short screen video (unlisted YouTube
  link) that shows installing SheetGuard, the consent screen with the scopes above, and each feature
  that uses them.
  You can configure the Marketplace listing while verification is pending, but cannot publish until
  it is approved.

## 6. Google Workspace Marketplace SDK

1. **APIs & Services > Library**: enable **Google Workspace Marketplace SDK**.
2. Create a version to publish:
   ```bash
   npm run deploy -- release "SheetGuard 1.1.0"
   ```
   It prints the **Script ID** and **version number**.
3. Marketplace SDK > **App Configuration**:
   - App visibility: **Public**. This choice is permanent.
   - Installation settings: Individual + Admin install.
   - App integration: **Google Workspace add-on > Editor add-on > Sheets add-on**: enter the Script
     ID and the version number.
   - OAuth scopes: the same scopes as in step 5.
   - Developer information: name, website `https://primus-izzy.github.io/SheetGuard/`, email.
4. Marketplace SDK > **Store Listing**:

| Field | Value |
|---|---|
| App name | SheetGuard |
| Short description (200 characters max) | Protect cells, ranges and whole sheets in Google Sheets, add or remove their editors after a clear confirmation, and log edits to protected areas with alerts and compliance reports. |
| Detailed description | the `description` text in `marketplace.json` (copy below) |
| Category | Administration & management |
| Application icon 128x128 | `docs/assets/icon-128.png` |
| Application icon 32x32 | `docs/assets/icon-32.png` |
| Card banner 220x140 | `docs/assets/banner-220x140.png` |
| Screenshots (1280x800) | `docs/assets/screenshot-1.png`; add real screenshots from your own spreadsheets too |
| Terms of service URL | https://primus-izzy.github.io/SheetGuard/terms.html |
| Privacy policy URL | https://primus-izzy.github.io/SheetGuard/privacy.html |
| Support URL | https://github.com/Primus-Izzy/SheetGuard/issues |

Detailed description to paste:

```text
SheetGuard manages Google Sheets protections from one sidebar. Protect a range, a whole sheet, or every sheet or column whose name matches a pattern, and either let only the people you list edit it or let anyone edit after a warning. Before anything changes, SheetGuard asks you to confirm in the spreadsheet and lists exactly who will be able to edit. You and the spreadsheet owner always keep access.

The Manage tab lists every protection with its description and editors. Add or remove the editors of one protection, or remove the protections you tick, again after a confirmation that names them. SheetGuard never removes you or the owner, refuses a change that would leave a protection without an editor, and never touches a protection you did not pick.

Turn on change auditing to log edits to protected ranges, and to the sheets you choose, in a hidden audit log sheet in the same spreadsheet. Every protection change made with SheetGuard and every settings change is logged too, with who made it. Edits made past a warning-only protection are flagged and can be emailed to an alert address, at most once per editor every ten minutes.

The log records what Google tells SheetGuard: an editor's email address is only shared inside the same Google Workspace domain, so other editors are recorded as "unknown", and edits made by scripts, other add-ons or the Sheets API, and some paste or undo operations, never reach the edit trigger. The log is a helpful record, not a complete or tamper-proof history.

Export the audit log to a new sheet at any time, or write a compliance report that lists every protection, its editors and recent audit activity, on demand or daily, weekly or monthly at an hour you choose in the spreadsheet's time zone, optionally emailed to the alert address.

SheetGuard runs entirely inside your Google account. Protections are Google Sheets' own, the audit log and reports are sheets in the same spreadsheet, settings are stored with the spreadsheet, emails are sent with your account, and no data is sent to any other service.

Features:
- Protect a range or a whole sheet: only the editors you list, or anyone after a warning
- Bulk protection by sheet name or column header pattern (contains, starts with, ends with, exact, regular expression), with a preview; anything already protected is skipped
- A YES/NO confirmation that lists exactly who will be able to edit, before any protection or editor changes
- You and the spreadsheet owner always keep access; a change that would leave a protection without an editor is refused
- Manage tab: every protection with its description and editors; add or remove editors of one protection; remove the protections you tick
- Change auditing that you turn on per spreadsheet: edits to protected ranges and to the sheets you choose are logged to a hidden audit log (newest 5,000 entries)
- Protection changes, auditing on/off and settings changes are logged with who made them
- Email alerts for edits made past a warning-only protection, sent to the alert address rather than the editor and throttled to one per editor every ten minutes
- Audit export to a new sheet (an existing sheet is never replaced)
- Compliance report of every protection and recent audit activity, on demand or on a daily, weekly or monthly schedule in the spreadsheet's time zone
- Quick Protect Range from the menu for the selected cells
- Text that looks like a formula is always stored as plain text in the log and reports

How to use:
1. Open your spreadsheet and choose Extensions > SheetGuard > Open Protection Manager.
2. On the Protect tab, type a range (or select cells and click Use Selected Range), add a description, choose who can edit, list any extra editors and click Protect Range. Answer YES to the question that lists who will be able to edit.
3. To protect many sheets or columns at once, fill in Bulk Protect by Pattern, click Preview Matches, then Protect Matches and confirm.
4. On the Manage tab, click Editors on a protection to add or remove people, or tick protections and click Remove Selected. Each change is confirmed first.
5. On the Audit tab, click Turn On Change Auditing to start logging edits. Set the alert address and the sheets to audit in Extensions > SheetGuard > Settings.
6. Use Export Full Report on the Audit tab, or Export Now and Save Schedule under Compliance Export on the Protect tab, to write reports to sheets.

SheetGuard is free and open source: https://github.com/Primus-Izzy/SheetGuard
```

5. Press **Publish**. Google reviews the listing (and the OAuth verification if needed) and emails
   you the result.

## 7. Releasing updates

```bash
npm test && npm run test:ui
npm run deploy -- release "What changed"
```

Then change the version number on the Marketplace SDK **App Configuration** page and save. Do not
create a new *deployment* for updates; editor add-ons are published by version number.
