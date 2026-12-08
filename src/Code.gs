/**
 * SheetGuard - Advanced Data Protection and Auditing for Google Sheets
 * Author: Isreal Oyarinde
 * 
 * A Google Sheets add-on that provides enhanced data security and integrity
 * through advanced protection and auditing capabilities.
 */

// Global constants
const SHEETGUARD_VERSION = '1.1.0';
const AUDIT_SHEET_NAME = '_SheetGuard_Audit_Log';
const MAX_AUDIT_ENTRIES = 5000;
const INTERNAL_SHEET_PREFIX = '_SheetGuard_';
const AUDIT_HEADERS = ['Timestamp', 'User', 'Sheet', 'Range', 'Old Value', 'New Value', 'Protected Range', 'Action Type'];
const AUDIT_PROTECTION_DESCRIPTION = 'SheetGuard audit log (written by the add-on; please do not edit)';
const AUDIT_HANDLER = 'onEditTrigger';
// Document property naming the one edit trigger that logs this spreadsheet's edits.
const AUDIT_REGISTRATION_KEY = 'sheetguard_audit_trigger';
// User property prefix: each user's own trigger IDs, per spreadsheet.
const USER_TRIGGER_KEY_PREFIX = 'sheetguard_trigger_';
const UNKNOWN_USER = 'unknown';
// An edit inside a warning-only protection: the editor clicked through the warning.
const WARNING_EDIT_ACTION = 'EDIT_PAST_WARNING';
const ALERT_THROTTLE_SECONDS = 600;
const STALE_PROTECTION_MESSAGE = 'This protection has changed since the list was loaded. Refresh the list and try again.';
const EMAIL_PATTERN = /^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]+$/;

/**
 * Creates the menu when the spreadsheet is opened. It runs in every
 * authorization mode, including AuthMode.NONE, so it only builds the menu.
 */
function onOpen(e) {
  try {
    const ui = SpreadsheetApp.getUi();
    ui.createAddonMenu()
      .addItem('Open Protection Manager', 'openProtectionManager')
      .addItem('Quick Protect Range', 'quickProtectRange')
      .addSeparator()
      .addItem('View Audit Log', 'viewAuditLog')
      .addItem('Export Audit Report', 'exportAuditReport')
      .addSeparator()
      .addItem('Manage Permissions', 'openPermissionManager')
      .addItem('Settings', 'openSettings')
      .addSeparator()
      .addItem('About', 'showAbout')
      .addToUi();
  } catch (error) {
    console.error('Error creating menu:', error);
  }
}

/**
 * Adds the menu as soon as the add-on is installed. Change auditing is turned
 * on per spreadsheet from the Audit tab, never silently at install time.
 */
function onInstall(e) {
  onOpen(e);
}

/**
 * Opens the main protection manager sidebar
 */
function openProtectionManager() {
  showProtectionManager_('protect');
}

/**
 * Shows the sidebar, optionally on a given tab ('protect', 'manage', 'audit').
 * Sidebars are always 300 px wide, so no width is set.
 * @param {string} startTab - Tab to show first
 */
function showProtectionManager_(startTab) {
  try {
    let html = HtmlService.createHtmlOutputFromFile('Sidebar')
      .setTitle('SheetGuard - Protection Manager');
    if (startTab && startTab !== 'protect') {
      html = html.append('<script>window.SHEETGUARD_START_TAB = ' + JSON.stringify(String(startTab)) + ';</script>');
    }
    SpreadsheetApp.getUi().showSidebar(html);
  } catch (error) {
    console.error('Error opening protection manager:', error);
    SpreadsheetApp.getUi().alert('Error opening protection manager: ' + error.message);
  }
}

/**
 * Trigger bookkeeping
 *
 * In an editor add-on ScriptApp.getProjectTriggers() lists this user's
 * triggers in every spreadsheet, so filtering it by handler name would find
 * (and delete) triggers that belong to other spreadsheets. Each trigger's
 * unique ID is therefore stored in the user's properties, keyed by spreadsheet,
 * and only that trigger is replaced or deleted. Triggers of this handler that
 * ScriptApp.getUserTriggers(spreadsheet) lists for this spreadsheet are a
 * second check (for example one left behind by an interrupted run).
 */

/**
 * @param {string} kind - 'audit' or 'compliance'
 * @return {string} User-property key for this user's trigger in this spreadsheet
 */
function userTriggerKey_(kind) {
  return USER_TRIGGER_KEY_PREFIX + kind + '_' + SpreadsheetApp.getActiveSpreadsheet().getId();
}

/**
 * This user's triggers of one kind in this spreadsheet.
 * @param {string} kind - 'audit' or 'compliance'
 * @param {string} handler - Handler function name
 * @return {Array<Trigger>} The triggers found
 */
function findOwnTriggers_(kind, handler) {
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  const storedId = PropertiesService.getUserProperties().getProperty(userTriggerKey_(kind));
  const found = [];
  const add = function(trigger) {
    if (found.every(function(t) { return t.getUniqueId() !== trigger.getUniqueId(); })) found.push(trigger);
  };

  if (storedId) {
    ScriptApp.getProjectTriggers().forEach(function(trigger) {
      if (trigger.getUniqueId() === storedId) add(trigger);
    });
  }
  ScriptApp.getUserTriggers(spreadsheet).forEach(function(trigger) {
    if (trigger.getHandlerFunction() === handler) add(trigger);
  });

  return found;
}

/**
 * Deletes this user's triggers of one kind in this spreadsheet, and forgets them.
 * @param {string} kind - 'audit' or 'compliance'
 * @param {string} handler - Handler function name
 */
function deleteOwnTriggers_(kind, handler) {
  findOwnTriggers_(kind, handler).forEach(function(trigger) {
    ScriptApp.deleteTrigger(trigger);
  });
  PropertiesService.getUserProperties().deleteProperty(userTriggerKey_(kind));
}

/**
 * Deletes exactly one trigger, the one that is running, when it is no longer
 * the one this spreadsheet uses (another user took over, or it was turned off).
 * @param {string} triggerUid - The running trigger's unique ID
 */
function retireTrigger_(triggerUid) {
  try {
    ScriptApp.getProjectTriggers().forEach(function(trigger) {
      if (trigger.getUniqueId() === triggerUid) ScriptApp.deleteTrigger(trigger);
    });
  } catch (error) {
    console.error('SheetGuard could not remove a trigger it no longer uses:', error);
  }
}

/**
 * The edit trigger registered for this spreadsheet, if any.
 * @return {Object|null} {uid, by, since}
 */
function getAuditRegistration_() {
  try {
    const raw = PropertiesService.getDocumentProperties().getProperty(AUDIT_REGISTRATION_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && parsed.uid ? parsed : null;
  } catch (error) {
    console.error('Error reading the audit trigger registration:', error);
    return null;
  }
}

/**
 * Whether change auditing is on in this spreadsheet, who runs it, and what the
 * current user may do about it.
 *
 * Every user's trigger is their own, so only the current user's trigger can be
 * checked; a trigger registered by someone else is reported as theirs.
 * @return {Object} {on, byYou, by, since, stale, canTurnOff, canTakeOver, entries, cap}
 */
function getAuditStatus() {
  try {
    const registration = getAuditRegistration_();
    const auditSheet = getAuditSheet_();
    const status = {
      on: false,
      byYou: false,
      by: '',
      since: '',
      stale: false,
      canTurnOff: false,
      canTakeOver: false,
      entries: auditSheet ? Math.max(0, auditSheet.getLastRow() - 1) : 0,
      cap: MAX_AUDIT_ENTRIES
    };
    if (!registration) return status;

    const own = findOwnTriggers_('audit', AUDIT_HANDLER);
    const me = currentUserEmail_();
    const owner = ownerEmail_();
    const registeredToMe = me !== '' && normEmail_(registration.by) === me;
    const isOwner = me !== '' && me === owner;

    status.byYou = own.some(function(trigger) { return trigger.getUniqueId() === registration.uid; });
    status.by = String(registration.by || UNKNOWN_USER);
    status.since = registration.since ? formatTime_(new Date(registration.since)) : '';
    status.canTurnOff = status.byYou || registeredToMe || isOwner;
    status.canTakeOver = !status.byYou && me !== '' && (registeredToMe || isOwner || owner === '');

    if (!status.byYou && registeredToMe) {
      // Registered to this user, but their trigger is gone (removed elsewhere).
      status.stale = true;
      return status;
    }
    status.on = true;
    return status;
  } catch (error) {
    console.error('Error reading audit status:', error);
    return { on: false, byYou: false, by: '', since: '', stale: false, canTurnOff: false, canTakeOver: false, entries: 0, cap: MAX_AUDIT_ENTRIES, error: error.message };
  }
}

/**
 * Turns on change auditing in this spreadsheet: one installable edit trigger,
 * owned by the current user, which logs edits to protected ranges and to the
 * sheets chosen in Settings. Only the spreadsheet owner may take auditing over
 * from another user; the other user's trigger then retires the next time it
 * runs, so every edit is logged once.
 * @return {Object} Result object
 */
function startAuditing() {
  try {
    const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
    const me = currentUserEmail_();
    const previous = getAuditRegistration_();
    let takenOver = false;

    if (previous) {
      const mine = findOwnTriggers_('audit', AUDIT_HANDLER).some(function(trigger) { return trigger.getUniqueId() === previous.uid; }) ||
        (me !== '' && normEmail_(previous.by) === me);
      const owner = ownerEmail_();
      // Taking over would let anyone turn auditing off afterwards, so only the
      // spreadsheet owner may take it over from another user. A blank email is
      // never treated as the owner, and never allowed to take over. (A file in a
      // shared drive has no owner, so there any identified editor may.)
      if (!mine && me === '') {
        return {
          success: false,
          error: 'Change auditing is already on in this spreadsheet, run by ' + previous.by + '. SheetGuard could not determine your email address, so it cannot let you take it over.'
        };
      }
      if (!mine && owner !== '' && me !== owner) {
        return {
          success: false,
          error: 'Change auditing is already on in this spreadsheet, run by ' + previous.by + '. Only they or the spreadsheet owner can change who runs it.'
        };
      }
      takenOver = !mine;
    }

    // Each add-on may have one edit trigger per user and spreadsheet: replace ours.
    deleteOwnTriggers_('audit', AUDIT_HANDLER);
    const trigger = ScriptApp.newTrigger(AUDIT_HANDLER)
      .forSpreadsheet(spreadsheet)
      .onEdit()
      .create();
    PropertiesService.getUserProperties().setProperty(userTriggerKey_('audit'), trigger.getUniqueId());
    PropertiesService.getDocumentProperties().setProperty(AUDIT_REGISTRATION_KEY, JSON.stringify({
      uid: trigger.getUniqueId(),
      by: me || UNKNOWN_USER,
      since: new Date().toISOString()
    }));

    // Unless an alert address is already set, alerts go to the person who turned
    // auditing on (shown, and changeable, in Settings). This has to happen here:
    // inside the edit trigger the current user is whoever made the edit.
    seedAlertRecipient_();

    const auditSheet = getOrCreateAuditSheet_();
    logProtectionAction_({
      action: 'AUDIT_ON',
      sheet: '',
      range: '',
      description: takenOver ? 'Change auditing taken over from ' + previous.by : 'Change auditing turned on',
      user: me,
      timestamp: new Date()
    });

    // Any editor may change the settings while auditing is off, so say where
    // alerts will go.
    const settings = getUserSettings();
    const recipient = getAlertRecipient_();
    const alerts = !settings.emailAlerts ? ' Email alerts are off.'
      : recipient ? ' Alerts about edits made past a warning are emailed to ' + recipient + '.'
        : ' No alert address is known, so no alerts can be emailed.';
    return {
      success: true,
      message: 'Change auditing is on. Edits to protected ranges' +
        (settings.auditAllSheets ? ' and to every sheet' : ' and to the sheets chosen in Settings') +
        ' are logged to the hidden audit log.' + (auditSheet ? '' : ' (The audit log sheet could not be created.)') +
        alerts + ' You can change this in Settings.',
      status: getAuditStatus()
    };
  } catch (error) {
    console.error('Error starting change auditing:', error);
    return { success: false, error: error.message };
  }
}

/**
 * Turns change auditing off after a confirmation. Only the person whose
 * trigger logs the edits, or the spreadsheet owner, may do this.
 * @return {Object} Result object
 */
function stopAuditing() {
  try {
    const registration = getAuditRegistration_();
    const own = findOwnTriggers_('audit', AUDIT_HANDLER);
    const me = currentUserEmail_();
    const owner = ownerEmail_();
    const mine = !registration || own.some(function(trigger) { return trigger.getUniqueId() === registration.uid; }) ||
      (me && normEmail_(registration.by) === me);
    const isOwner = me !== '' && me === owner;

    if (!registration && own.length === 0) {
      return { success: false, error: 'Change auditing is already off in this spreadsheet.' };
    }
    if (!mine && !isOwner) {
      return {
        success: false,
        error: 'Change auditing was turned on by ' + registration.by + '. Only they or the spreadsheet owner can turn it off.'
      };
    }

    const whose = mine ? '' : '\n\nIt was turned on by ' + registration.by + '; their trigger stops logging and removes itself at the next edit.';
    if (!confirmChange_('SheetGuard: turn off change auditing',
      'Turn off change auditing in this spreadsheet?\n\nEdits will no longer be logged and no alerts will be sent. The existing audit log is kept.' + whose)) {
      return { success: false, cancelled: true, message: 'Cancelled. Change auditing is still on.' };
    }

    deleteOwnTriggers_('audit', AUDIT_HANDLER);
    PropertiesService.getDocumentProperties().deleteProperty(AUDIT_REGISTRATION_KEY);
    logProtectionAction_({
      action: 'AUDIT_OFF',
      sheet: '',
      range: '',
      description: 'Change auditing turned off',
      user: me,
      timestamp: new Date()
    });

    return { success: true, message: 'Change auditing is off. Edits are no longer logged.', status: getAuditStatus() };
  } catch (error) {
    console.error('Error stopping change auditing:', error);
    return { success: false, error: error.message };
  }
}

/**
 * Handles edit events for auditing (installable trigger).
 *
 * The editor is taken from the event, or Session.getActiveUser(); Google only
 * provides it inside the same Workspace domain, so it is recorded as "unknown"
 * when blank. Session.getEffectiveUser() is never used here: in an installable
 * trigger that is the trigger's owner, not the person who edited.
 */
function onEditTrigger(e) {
  try {
    const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
    if (!spreadsheet) {
      console.warn('SheetGuard: the edit trigger ran without an active spreadsheet, so the edit was not logged.');
      return;
    }
    if (!e || !e.range) {
      console.warn('SheetGuard: the edit trigger ran without an edit event, so nothing was logged.');
      return;
    }
    if (e.triggerUid) {
      const registration = getAuditRegistration_();
      if (!registration || registration.uid !== e.triggerUid) {
        // Auditing was turned off or taken over by another user's trigger.
        retireTrigger_(e.triggerUid);
        return;
      }
    }

    const range = e.range;
    const sheet = range.getSheet();
    const sheetName = sheet.getName();
    const covering = protectionsCovering_(range);
    const isProtectedRange = covering.length > 0;

    if (!isProtectedRange && !shouldAuditSheet_(sheetName)) return;

    const editor = editorEmail_(e);
    const timestamp = new Date();
    const values = editValues_(e, range);
    const pastWarning = covering.some(function(protection) { return protection.isWarningOnly(); });

    logChange_({
      timestamp: timestamp,
      user: editor || UNKNOWN_USER,
      sheet: sheetName,
      range: range.getA1Notation(),
      oldValue: values.oldValue,
      newValue: values.newValue,
      isProtectedRange: isProtectedRange,
      actionType: pastWarning ? WARNING_EDIT_ACTION : 'EDIT'
    });

    // Sheets itself blocks people who may not edit a restricted range, and a
    // blocked edit never reaches this trigger. What can be detected is an edit
    // made past a warning-only protection, so that is what the alert reports.
    if (pastWarning) {
      sendUnauthorizedEditAlert_({
        user: editor,
        sheet: sheetName,
        range: range.getA1Notation(),
        timestamp: timestamp,
        descriptions: covering.filter(function(p) { return p.isWarningOnly(); }).map(function(p) { return p.getDescription(); })
      });
    }
  } catch (error) {
    console.error('Error in edit trigger:', error);
  }
}

/**
 * The editor of an edit event, normalised, or '' when Google does not say.
 * @param {Object} e - Edit event
 * @return {string} Email address or ''
 */
function editorEmail_(e) {
  let email = '';
  try {
    if (e && e.user && typeof e.user.getEmail === 'function') email = e.user.getEmail();
  } catch (error) {
    email = '';
  }
  if (!email) {
    try {
      email = Session.getActiveUser().getEmail();
    } catch (error) {
      email = '';
    }
  }
  return normEmail_(email);
}

/**
 * Old and new value of an edit. Google sends them only for single-cell edits,
 * so a paste or fill over several cells is recorded as such rather than as an
 * empty change.
 * @param {Object} e - Edit event
 * @param {Range} range - Edited range
 * @return {Object} {oldValue, newValue}
 */
function editValues_(e, range) {
  const cells = range.getNumRows() * range.getNumColumns();
  if (cells > 1) {
    return { oldValue: '(not available for multi-cell edits)', newValue: '(' + cells + ' cells changed)' };
  }
  let newValue = e.value;
  if (newValue === undefined || newValue === null) {
    try {
      newValue = range.getValue();
    } catch (error) {
      newValue = '';
    }
  }
  return {
    oldValue: valueText_(e.oldValue === undefined || e.oldValue === null ? '' : e.oldValue),
    newValue: valueText_(newValue)
  };
}

/**
 * Who may always edit a protection SheetGuard changes: the current user and the
 * spreadsheet owner. SheetGuard never removes either of them.
 * @return {Array<string>} Normalised email addresses
 */
function alwaysKeptEditors_() {
  return uniqueList_([currentUserEmail_(), ownerEmail_()].filter(Boolean));
}

/**
 * Validates the editors the user typed and works out who will be able to edit.
 * @param {Array<string>|string} editors - Email addresses
 * @return {Object} {requested, always, allowed}
 */
function planEditors_(editors) {
  const requested = parseEmails_(editors);
  const always = alwaysKeptEditors_();
  const allowed = uniqueList_(requested.concat(always));
  if (allowed.length === 0) {
    throw new Error('SheetGuard could not determine your email address, so it cannot restrict this to you. Enter the editors who should keep access.');
  }
  return { requested: requested, always: always, allowed: allowed };
}

/**
 * Plain-language list of who will be able to edit, for confirmations.
 * @param {Object} plan - From planEditors_
 * @return {string} e.g. "you (a@x.com), the spreadsheet owner (b@x.com) and c@x.com"
 */
function describeEditors_(plan) {
  const me = currentUserEmail_();
  const owner = ownerEmail_();
  const names = plan.allowed.map(function(email) {
    if (email === me && email === owner) return 'you (' + email + ', the owner)';
    if (email === me) return 'you (' + email + ')';
    if (email === owner) return 'the spreadsheet owner (' + email + ')';
    return email;
  });
  return joinList_(names, 12);
}

/**
 * Whether everyone in the spreadsheet's Google Workspace domain may edit a
 * protection. False when it cannot be read.
 * @param {Protection} protection - The protection
 * @return {boolean} Domain-wide editing
 */
function canDomainEdit_(protection) {
  try {
    return protection.canDomainEdit() === true;
  } catch (error) {
    return false;
  }
}

/**
 * Applies the editor list to a protection. The current user and the owner are
 * always kept (SheetGuard never removes them), and domain-wide editing is
 * switched off so the list is what actually decides.
 * @param {Protection} protection - The protection to configure
 * @param {Object} plan - From planEditors_
 */
function applyProtectionEditors_(protection, plan) {
  const current = protection.getEditors().map(function(user) { return normEmail_(user.getEmail()); });
  const toAdd = plan.allowed.filter(function(email) { return current.indexOf(email) === -1; });
  if (toAdd.length > 0) protection.addEditors(toAdd);

  const keep = plan.allowed.concat(plan.always);
  const toRemove = protection.getEditors().map(function(user) {
    return normEmail_(user.getEmail());
  }).filter(function(email) {
    return email !== '' && keep.indexOf(email) === -1;
  });
  if (toRemove.length > 0) protection.removeEditors(toRemove);

  if (protection.canDomainEdit()) protection.setDomainEdit(false);
}

/**
 * Sets up a protection that was just created; removes it again if that fails,
 * so a half-configured protection (which would still let everyone edit) is
 * never left behind.
 * @param {Protection} protection - New protection
 * @param {string} description - Description
 * @param {Object} plan - From planEditors_
 * @param {boolean} warningOnly - Show a warning instead of restricting
 */
function configureNewProtection_(protection, description, plan, warningOnly) {
  try {
    protection.setDescription(description);
    if (warningOnly === true) {
      protection.setWarningOnly(true);
    } else {
      applyProtectionEditors_(protection, plan);
      protection.setWarningOnly(false);
    }
  } catch (error) {
    try {
      protection.remove();
    } catch (ignored) {
      // nothing more can be done
    }
    throw error;
  }
}

/**
 * Asks a YES/NO question in the spreadsheet.
 * @param {string} title - Dialog title
 * @param {string} message - Question
 * @return {boolean} Whether the user answered YES
 */
function confirmChange_(title, message) {
  const ui = SpreadsheetApp.getUi();
  return ui.alert(title, message, ui.ButtonSet.YES_NO) === ui.Button.YES;
}

/**
 * Works out who will be able to edit a new protection: the editors the user
 * listed plus the current user and the owner. A warning-only protection has no
 * editor list (everyone can edit after a warning), so listing editors for one
 * is refused rather than silently ignored.
 * @param {Array<string>|string} editors - Editors the user listed
 * @param {boolean} warningOnly - Whether the protection only shows a warning
 * @return {Object} Plan for configureNewProtection_
 */
function planNewProtection_(editors, warningOnly) {
  if (warningOnly !== true) return planEditors_(editors);
  if (parseEmails_(editors).length > 0) {
    throw new Error('A protection that only shows a warning has no editor list. Clear the editors, or choose to let only the listed editors edit.');
  }
  return { requested: [], always: [], allowed: [], warningOnly: true };
}

/**
 * The "who can edit" part of a confirmation.
 * @param {Object} plan - From planNewProtection_
 * @param {string} what - e.g. 'these cells'
 * @return {string} Plain-language explanation
 */
function describeAccess_(plan, what) {
  if (plan.warningOnly) {
    return 'Anyone with edit access can still edit ' + what + ' after confirming a warning. ' +
      'While change auditing is on, those edits are logged and can send an alert.';
  }
  return 'Who can edit ' + what + ': ' + describeEditors_(plan) + '.\n\n' +
    'Everyone else with edit access to this spreadsheet will no longer be able to edit ' + what + '.';
}

/**
 * Protects a specific range after the user confirms who will be able to edit it.
 * @param {string} rangeNotation - A1 range, optionally with a sheet (Sheet1!A1:C10)
 * @param {string} description - Protection description
 * @param {Array<string>|string} editors - Extra editors (you and the owner are always kept)
 * @param {boolean} warningOnly - Show a warning instead of restricting editing
 * @return {Object} Result object
 */
function protectRange(rangeNotation, description, editors, warningOnly) {
  try {
    const range = resolveRange_(rangeNotation);
    const sheetName = range.getSheet().getName();
    if (isInternalSheet_(sheetName)) {
      throw new Error('SheetGuard\'s own sheets are protected by the add-on and cannot be changed here.');
    }
    const target = qualifiedA1_(sheetName, range.getA1Notation());
    const desc = String(description || '').trim() || 'Protected range ' + target;
    const plan = planNewProtection_(editors, warningOnly === true);

    const question = 'Protect ' + target + ' ("' + desc + '")' + (plan.warningOnly ? ' with a warning' : '') + '?\n\n' +
      describeAccess_(plan, 'these cells');
    if (!confirmChange_('SheetGuard: protect a range', question)) {
      return { success: false, cancelled: true, message: 'Cancelled. Nothing was protected.' };
    }

    return applyRangeProtection_(range, desc, plan);
  } catch (error) {
    console.error('Error protecting range:', error);
    return { success: false, error: error.message };
  }
}

/**
 * Creates and logs a range protection (after the user has confirmed).
 * @param {Range} range - Range to protect
 * @param {string} description - Description
 * @param {Object} plan - From planNewProtection_
 * @return {Object} Result object
 */
function applyRangeProtection_(range, description, plan) {
  const sheetName = range.getSheet().getName();
  const a1 = range.getA1Notation();
  const warningOnly = plan.warningOnly === true;
  configureNewProtection_(range.protect(), description, plan, warningOnly);

  logProtectionAction_({
    action: 'PROTECT_RANGE',
    range: a1,
    sheet: sheetName,
    description: description,
    editors: warningOnly ? ['(warning only)'] : plan.allowed,
    user: currentUserEmail_(),
    timestamp: new Date()
  });

  return {
    success: true,
    range: qualifiedA1_(sheetName, a1),
    description: description,
    editors: plan.allowed,
    warningOnly: warningOnly
  };
}

/**
 * Protects an entire sheet after the user confirms who will be able to edit it.
 * A sheet that is already protected is left alone: its editors are changed on
 * the Manage tab instead, so an existing editor list is never overwritten.
 * @param {string} sheetName - Sheet to protect (blank: the active sheet)
 * @param {string} description - Protection description
 * @param {Array<string>|string} editors - Extra editors (you and the owner are always kept)
 * @param {boolean} warningOnly - Show a warning instead of restricting editing
 * @return {Object} Result object
 */
function protectSheet(sheetName, description, editors, warningOnly) {
  try {
    const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = sheetName ?
      spreadsheet.getSheetByName(sheetName) :
      spreadsheet.getActiveSheet();

    if (!sheet) {
      throw new Error('Sheet not found: ' + sheetName);
    }
    if (isInternalSheet_(sheet.getName())) {
      throw new Error('SheetGuard\'s own sheets are protected by the add-on and cannot be changed here.');
    }

    const existing = sheet.getProtections(SpreadsheetApp.ProtectionType.SHEET);
    if (existing.length > 0) {
      throw new Error('Sheet "' + sheet.getName() + '" is already protected' +
        (existing[0].getDescription() ? ' ("' + existing[0].getDescription() + '")' : '') +
        '. Change who can edit it on the Manage tab.');
    }

    const desc = String(description || '').trim() || 'Protected sheet ' + sheet.getName();
    const plan = planNewProtection_(editors, warningOnly === true);
    const question = 'Protect the whole sheet "' + sheet.getName() + '" ("' + desc + '")' + (plan.warningOnly ? ' with a warning' : '') + '?\n\n' +
      describeAccess_(plan, 'this sheet');
    if (!confirmChange_('SheetGuard: protect a sheet', question)) {
      return { success: false, cancelled: true, message: 'Cancelled. Nothing was protected.' };
    }

    configureNewProtection_(sheet.protect(), desc, plan, plan.warningOnly === true);

    logProtectionAction_({
      action: 'PROTECT_SHEET',
      sheet: sheet.getName(),
      range: 'Entire Sheet',
      description: desc,
      editors: plan.warningOnly ? ['(warning only)'] : plan.allowed,
      user: currentUserEmail_(),
      timestamp: new Date()
    });

    return {
      success: true,
      sheet: sheet.getName(),
      description: desc,
      editors: plan.allowed,
      warningOnly: plan.warningOnly === true
    };

  } catch (error) {
    console.error('Error protecting sheet:', error);
    return {
      success: false,
      error: error.message
    };
  }
}

/**
 * Tests a name against a user-supplied pattern.
 *
 * An empty pattern matches everything, which is what "protect every sheet"
 * means. Matching is case-insensitive except for regex, where the user's own
 * flags decide.
 * @param {string} name - Sheet name or column header
 * @param {string} pattern - Pattern text
 * @param {string} patternType - contains | starts_with | ends_with | exact | regex
 * @return {boolean} Whether the name matches
 */
function matchesPattern_(name, pattern, patternType) {
  const text = String(name == null ? '' : name);
  const needle = String(pattern == null ? '' : pattern).trim();

  if (!needle) return true;

  if (patternType === 'regex') {
    try {
      return new RegExp(needle).test(text);
    } catch (error) {
      throw new Error(`"${needle}" is not a valid regular expression: ${error.message}`);
    }
  }

  const lowerText = text.toLowerCase();
  const lowerNeedle = needle.toLowerCase();

  switch (patternType) {
    case 'starts_with': return lowerText.indexOf(lowerNeedle) === 0;
    case 'ends_with': return lowerText.lastIndexOf(lowerNeedle) === lowerText.length - lowerNeedle.length && lowerNeedle.length <= lowerText.length;
    case 'exact': return lowerText === lowerNeedle;
    case 'contains':
    default: return lowerText.indexOf(lowerNeedle) !== -1;
  }
}

/**
 * Converts a 1-based column index into its A1 letter (1 -> A, 27 -> AA).
 * @param {number} index - 1-based column index
 * @return {string} Column letter
 */
function columnLetter_(index) {
  let letters = '';
  let remaining = index;

  while (remaining > 0) {
    const modulo = (remaining - 1) % 26;
    letters = String.fromCharCode(65 + modulo) + letters;
    remaining = Math.floor((remaining - modulo) / 26);
  }

  return letters;
}

/**
 * Works out exactly what a bulk-protection run would touch, without changing
 * anything. The sidebar shows this before asking for confirmation.
 *
 * Sheets that already have a sheet protection, and column ranges that already
 * have a protection on exactly that range, are listed as skipped: running the
 * same bulk protection twice never stacks or overwrites protections.
 *
 * @param {Object} config - {target, pattern, patternType, columnPattern,
 *     columnPatternType, includeHeaderRow}
 * @return {Object} {success, target, matches: [...], skipped: [...], sheetCount, rangeCount, rowCount}
 */
function previewBulkProtection(config) {
  try {
    const options = config || {};
    const target = options.target === 'columns' ? 'columns' : 'sheets';
    const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();

    const sheets = spreadsheet.getSheets().filter(function(sheet) {
      return !isInternalSheet_(sheet.getName());
    });

    const matches = [];
    const skipped = [];
    let rangeCount = 0;
    let rowCount = 0;

    sheets.forEach(function(sheet) {
      const sheetName = sheet.getName();
      if (!matchesPattern_(sheetName, options.pattern, options.patternType)) return;

      const lastRow = sheet.getLastRow();
      const lastColumn = sheet.getLastColumn();

      if (target === 'sheets') {
        if (sheet.getProtections(SpreadsheetApp.ProtectionType.SHEET).length > 0) {
          skipped.push({ sheet: sheetName, range: 'Entire sheet', reason: 'already protected' });
          return;
        }
        matches.push({ sheet: sheetName, range: 'Entire sheet', rows: lastRow });
        rangeCount++;
        rowCount += lastRow;
        return;
      }

      if (lastRow < 1 || lastColumn < 1) return;

      // One batched read of the header row per candidate sheet.
      const headers = sheet.getRange(1, 1, 1, lastColumn).getValues()[0];
      const startRow = options.includeHeaderRow === true ? 1 : 2;
      const protectedRanges = sheet.getProtections(SpreadsheetApp.ProtectionType.RANGE).map(function(protection) {
        return protection.getRange().getA1Notation();
      });

      headers.forEach(function(header, index) {
        // A blank header is not a column anyone means to name, so it never
        // matches — including when the pattern is blank ("every column").
        if (String(header || '').trim() === '') return;
        if (!matchesPattern_(header, options.columnPattern, options.columnPatternType)) return;
        if (lastRow < startRow) return;

        const letter = columnLetter_(index + 1);
        const notation = `${letter}${startRow}:${letter}${lastRow}`;
        if (protectedRanges.indexOf(notation) !== -1) {
          skipped.push({ sheet: sheetName, range: notation, column: String(header), reason: 'already protected' });
          return;
        }
        matches.push({
          sheet: sheetName,
          range: notation,
          column: String(header),
          rows: lastRow - startRow + 1
        });
        rangeCount++;
        rowCount += lastRow - startRow + 1;
      });
    });

    const sheetNames = {};
    matches.forEach(function(match) { sheetNames[match.sheet] = true; });

    return {
      success: true,
      target: target,
      matches: matches,
      skipped: skipped,
      sheetCount: Object.keys(sheetNames).length,
      rangeCount: rangeCount,
      rowCount: rowCount
    };

  } catch (error) {
    console.error('Error previewing bulk protection:', error);
    return { success: false, error: error.message };
  }
}

/**
 * Protects every sheet whose name matches a pattern, or every column whose
 * header matches a pattern across the matching sheets.
 *
 * The user is shown the sheets (and column ranges), the row counts and who will
 * be able to edit, and must answer YES before anything is protected.
 * @param {Object} config - Same shape as previewBulkProtection, plus
 *     {description, editors, warningOnly}
 * @return {Object} Result object
 */
function bulkProtectByPattern(config) {
  try {
    const options = config || {};
    const warningOnly = options.warningOnly === true;
    const plan = planNewProtection_(options.editors, warningOnly);
    const preview = previewBulkProtection(options);

    if (!preview.success) return preview;

    if (preview.rangeCount === 0) {
      return {
        success: false,
        error: preview.skipped.length ?
          'Everything that matches is already protected, so nothing was changed.' :
          'Nothing matched that pattern, so nothing was protected.'
      };
    }

    const labels = preview.matches.map(function(match) {
      return preview.target === 'sheets' ? match.sheet : `${match.sheet}: ${match.column} (${match.range})`;
    });
    const shown = labels.slice(0, 15).join('\n  ');
    const extra = labels.length > 15 ? `\n  ...and ${labels.length - 15} more` : '';
    const skippedNote = preview.skipped.length ? `\n\n${preview.skipped.length} already protected and left unchanged.` : '';
    const who = describeAccess_(plan, 'them');

    const question = preview.target === 'sheets'
      ? `Protect ${preview.rangeCount} sheet(s) covering ${preview.rowCount} row(s)?\n\nSheets:\n  ${shown}${extra}\n\n${who}${skippedNote}\n\nProtect them now?`
      : `Protect ${preview.rangeCount} column range(s) across ${preview.sheetCount} sheet(s), covering ${preview.rowCount} row(s)?\n\nColumns:\n  ${shown}${extra}\n\n${who}${skippedNote}\n\nProtect them now?`;

    if (!confirmChange_('SheetGuard: bulk protection', question)) {
      return { success: false, cancelled: true, message: 'Cancelled. Nothing was protected.' };
    }

    const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
    const description = String(options.description || '').trim() || 'Bulk protection by pattern';
    const user = currentUserEmail_() || UNKNOWN_USER;
    const timestamp = new Date();

    const logRows = [];
    const failures = [];
    let protectedCount = 0;

    preview.matches.forEach(function(match) {
      try {
        const sheet = spreadsheet.getSheetByName(match.sheet);
        if (!sheet) throw new Error('Sheet disappeared: ' + match.sheet);

        const protection = (preview.target === 'sheets')
          ? sheet.protect()
          : sheet.getRange(match.range).protect();
        configureNewProtection_(protection, description, plan, warningOnly);

        logRows.push([
          timestamp,
          user,
          match.sheet,
          preview.target === 'sheets' ? 'Entire Sheet' : match.range,
          description,
          warningOnly ? '(warning only)' : plan.allowed.join(', '),
          'No',
          preview.target === 'sheets' ? 'BULK_PROTECT_SHEET' : 'BULK_PROTECT_RANGE'
        ]);
        protectedCount++;

      } catch (error) {
        failures.push(`${match.sheet} ${match.range}: ${error.message}`);
      }
    });

    // One batched write for the whole run rather than a log row per protection.
    appendAuditRows_(logRows);

    return {
      success: true,
      protectedCount: protectedCount,
      sheetCount: preview.sheetCount,
      rowCount: preview.rowCount,
      skippedCount: preview.skipped.length,
      failures: failures,
      message: `Protected ${protectedCount} of ${preview.rangeCount} matching ${preview.target === 'sheets' ? 'sheet(s)' : 'range(s)'}.` +
        (preview.skipped.length ? ` ${preview.skipped.length} already protected and left unchanged.` : '') +
        (failures.length ? ` ${failures.length} could not be protected: ${failures.slice(0, 3).join('; ')}` : '')
    };

  } catch (error) {
    console.error('Error in bulk protection:', error);
    return { success: false, error: error.message };
  }
}

/**
 * Appends several audit rows in one write.
 * @param {Array<Array>} rows - Rows matching the audit sheet's columns
 */
function appendAuditRows_(rows) {
  try {
    writeAuditRows_(rows);
  } catch (error) {
    console.error('Error appending audit rows:', error);
  }
}

/**
 * Writes rows to the audit log. Text that Sheets would run as a formula is
 * stored as plain text. A document lock keeps two writers (two editors' edits
 * logged at once) from writing into the same row; without the lock each row is
 * appended on its own, which is safe but slower.
 * @param {Array<Array>} rows - Rows matching AUDIT_HEADERS
 * @return {boolean} Whether the rows were written
 */
function writeAuditRows_(rows) {
  if (!rows || rows.length === 0) return false;

  const auditSheet = getOrCreateAuditSheet_();
  if (!auditSheet) return false;

  const safeRows = rows.map(function(row) {
    const padded = row.slice(0, AUDIT_HEADERS.length);
    while (padded.length < AUDIT_HEADERS.length) padded.push('');
    return padded.map(safeCell_);
  });

  let lock = null;
  try {
    lock = LockService.getDocumentLock();
  } catch (error) {
    lock = null;
  }
  const locked = lock ? lock.tryLock(10000) : false;

  try {
    if (locked) {
      const firstRow = auditSheet.getLastRow() + 1;
      ensureRows_(auditSheet, firstRow + safeRows.length - 1);
      auditSheet.getRange(firstRow, 1, safeRows.length, AUDIT_HEADERS.length).setValues(safeRows);
      trimAuditLog_(auditSheet);
    } else {
      safeRows.forEach(function(row) { auditSheet.appendRow(row); });
    }
  } finally {
    if (locked) lock.releaseLock();
  }
  return true;
}

/**
 * Lists every protection in the spreadsheet, with what the sidebar needs to act
 * on exactly one of them later (sheet, type, range, position, description).
 * A protection the current user cannot edit is listed without its editors,
 * which Google does not reveal to them.
 * @return {Object} {success, protections, currentUser, owner}
 */
function getAllProtections() {
  try {
    const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
    const protections = [];

    spreadsheet.getSheets().forEach(sheet => {
      const sheetName = sheet.getName();
      const internal = isInternalSheet_(sheetName);

      sheet.getProtections(SpreadsheetApp.ProtectionType.SHEET).forEach((protection, index) => {
        protections.push(describeProtection_(protection, sheetName, 'SHEET', 'Entire Sheet', index, internal));
      });

      const seen = {};
      sheet.getProtections(SpreadsheetApp.ProtectionType.RANGE).forEach(protection => {
        let a1 = '';
        try {
          a1 = protection.getRange().getA1Notation();
        } catch (error) {
          a1 = '(unknown range)';
        }
        seen[a1] = (seen[a1] || 0) + 1;
        protections.push(describeProtection_(protection, sheetName, 'RANGE', a1, seen[a1] - 1, internal));
      });
    });

    return {
      success: true,
      protections: protections,
      currentUser: currentUserEmail_(),
      owner: ownerEmail_()
    };

  } catch (error) {
    console.error('Error getting all protections:', error);
    return {
      success: false,
      error: error.message
    };
  }
}

/**
 * Plain description of one protection.
 * @param {Protection} protection - The protection
 * @param {string} sheetName - Its sheet
 * @param {string} type - 'SHEET' or 'RANGE'
 * @param {string} range - A1 notation, or 'Entire Sheet'
 * @param {number} ordinal - Position among protections of this sheet, type and range
 * @param {boolean} internal - Whether it protects one of SheetGuard's own sheets
 * @return {Object} Plain data for the sidebar
 */
function describeProtection_(protection, sheetName, type, range, ordinal, internal) {
  let canEdit = false;
  try {
    canEdit = protection.canEdit();
  } catch (error) {
    canEdit = false;
  }
  let editors = [];
  if (canEdit) {
    try {
      editors = protection.getEditors().map(editor => normEmail_(editor.getEmail())).filter(Boolean);
    } catch (error) {
      editors = [];
    }
  }
  let description = '';
  let warningOnly = false;
  try {
    description = String(protection.getDescription() || '');
    warningOnly = protection.isWarningOnly();
  } catch (error) {
    // leave the defaults
  }
  return {
    type: type,
    sheet: sheetName,
    range: range,
    ordinal: ordinal,
    description: description,
    editors: editors,
    isWarningOnly: warningOnly,
    canEdit: canEdit,
    internal: internal
  };
}

/**
 * Finds exactly the protection the sidebar listed, or explains why it cannot.
 * @param {Object} key - {sheet, type, range, ordinal, description}
 * @return {Object} {protection, sheet, internal}
 */
function findProtection_(key) {
  const k = key || {};
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(String(k.sheet || ''));
  if (!sheet) throw new Error('Sheet "' + k.sheet + '" no longer exists. Refresh the list and try again.');

  const isSheet = k.type === 'SHEET';
  const candidates = sheet.getProtections(isSheet ? SpreadsheetApp.ProtectionType.SHEET : SpreadsheetApp.ProtectionType.RANGE)
    .filter(function(protection) {
      return isSheet || protection.getRange().getA1Notation() === String(k.range || '');
    });
  const protection = candidates[Number(k.ordinal) || 0];

  if (!protection || String(protection.getDescription() || '') !== String(k.description || '')) {
    throw new Error(STALE_PROTECTION_MESSAGE);
  }
  return { protection: protection, sheet: sheet, internal: isInternalSheet_(sheet.getName()) };
}

/**
 * Short name of a protection for messages.
 * @param {Object} key - {sheet, type, range, description}
 * @return {string} e.g. 'Sheet1!A1:B5 ("Totals")'
 */
function protectionLabel_(key) {
  const k = key || {};
  const where = k.type === 'SHEET' ? 'sheet "' + k.sheet + '"' : qualifiedA1_(String(k.sheet || ''), String(k.range || ''));
  return where + (k.description ? ' ("' + k.description + '")' : '');
}

/**
 * Removes the protections the user picked, after a confirmation that lists
 * them. Only those protections are touched, even if another protection covers
 * the same range.
 * @param {Array<Object>|Object} keys - Protections as listed by getAllProtections
 * @return {Object} Result object
 */
function removeProtections(keys) {
  try {
    const list = (Array.isArray(keys) ? keys : [keys]).filter(Boolean);
    if (list.length === 0) {
      return { success: false, error: 'No protection was selected.' };
    }

    const resolved = [];
    const problems = [];
    const seen = {};
    list.forEach(function(key) {
      try {
        // Apps Script returns a new object for every lookup, so duplicates are
        // recognised by what identifies the protection, not by object identity.
        const signature = JSON.stringify([key.sheet, key.type, key.range, Number(key.ordinal) || 0, key.description || '']);
        if (seen[signature]) return;
        seen[signature] = true;
        const found = findProtection_(key);
        if (found.internal) throw new Error('SheetGuard\'s own log protection is managed by the add-on.');
        if (!found.protection.canEdit()) throw new Error('you do not have permission to change it.');
        resolved.push({ key: key, protection: found.protection });
      } catch (error) {
        problems.push(protectionLabel_(key) + ': ' + error.message);
      }
    });

    if (resolved.length === 0) {
      return { success: false, error: problems.join(' ') };
    }

    const labels = resolved.map(function(r) { return protectionLabel_(r.key); });
    const question = 'Remove ' + resolved.length + ' protection(s)?\n\n  ' + labels.slice(0, 15).join('\n  ') +
      (labels.length > 15 ? '\n  ...and ' + (labels.length - 15) + ' more' : '') +
      '\n\nEveryone with edit access to this spreadsheet will be able to edit these cells again, unless another protection still covers them.' +
      (problems.length ? '\n\n' + problems.length + ' selected protection(s) cannot be removed and will be left alone.' : '');
    if (!confirmChange_('SheetGuard: remove protection', question)) {
      return { success: false, cancelled: true, message: 'Cancelled. No protection was removed.' };
    }

    const user = currentUserEmail_() || UNKNOWN_USER;
    const timestamp = new Date();
    const logRows = [];
    let removed = 0;
    resolved.forEach(function(r) {
      try {
        r.protection.remove();
        removed++;
        logRows.push([
          timestamp,
          user,
          r.key.sheet,
          r.key.type === 'SHEET' ? 'Entire Sheet' : r.key.range,
          r.key.description || '',
          '',
          'No',
          r.key.type === 'SHEET' ? 'REMOVE_SHEET_PROTECTION' : 'REMOVE_RANGE_PROTECTION'
        ]);
      } catch (error) {
        problems.push(protectionLabel_(r.key) + ': ' + error.message);
      }
    });
    appendAuditRows_(logRows);

    return {
      success: removed > 0,
      removed: removed,
      failures: problems,
      message: 'Removed ' + removed + ' protection(s).' + (problems.length ? ' Not removed: ' + problems.join(' ') : ''),
      error: removed > 0 ? undefined : problems.join(' ')
    };

  } catch (error) {
    console.error('Error removing protection:', error);
    return {
      success: false,
      error: error.message
    };
  }
}

/**
 * Adds and removes editors of one existing protection, after a confirmation
 * that lists both. Refuses to remove the current user or the spreadsheet owner,
 * and refuses a change that would leave the protection with no editor.
 * @param {Object} key - The protection, as listed by getAllProtections
 * @param {Array<string>|string} addEditors - Email addresses to add
 * @param {Array<string>|string} removeEditors - Email addresses to remove
 * @return {Object} Result object
 */
function updateProtectionEditors(key, addEditors, removeEditors) {
  try {
    const found = findProtection_(key);
    const protection = found.protection;
    if (found.internal) throw new Error('SheetGuard\'s own log protection is managed by the add-on.');
    if (!protection.canEdit()) throw new Error('You do not have permission to change this protection.');
    if (protection.isWarningOnly()) {
      throw new Error('This protection only shows a warning, so it has no editor list. Remove it and protect the range again to choose editors.');
    }

    const add = parseEmails_(addEditors);
    const remove = parseEmails_(removeEditors);
    const kept = alwaysKeptEditors_();
    const locked = remove.filter(function(email) { return kept.indexOf(email) !== -1; });
    if (locked.length) {
      throw new Error('SheetGuard never removes you or the spreadsheet owner from a protection, so ' + locked.join(', ') + ' stays an editor. Nothing was changed.');
    }
    const both = add.filter(function(email) { return remove.indexOf(email) !== -1; });
    if (both.length) throw new Error(both.join(', ') + ' is listed both to add and to remove. Nothing was changed.');

    const current = protection.getEditors().map(function(user) { return normEmail_(user.getEmail()); }).filter(Boolean);
    const toAdd = add.filter(function(email) { return current.indexOf(email) === -1; });
    const toRemove = remove.filter(function(email) { return current.indexOf(email) !== -1; });
    const notEditors = remove.filter(function(email) { return current.indexOf(email) === -1; });

    if (toAdd.length === 0 && toRemove.length === 0) {
      return {
        success: false,
        error: 'Nothing to change: ' + (notEditors.length ? notEditors.join(', ') + ' is not an editor of this protection' : 'everyone listed already has that access') + '.'
      };
    }

    const after = current.filter(function(email) { return toRemove.indexOf(email) === -1; }).concat(toAdd);
    if (after.length === 0) {
      throw new Error('That change would leave the protection with no editor, so it was not made.');
    }

    const label = protectionLabel_(key);
    // A protection made outside SheetGuard can let everyone in the organization
    // edit, whatever its editor list says; SheetGuard says so rather than
    // changing it unasked.
    const domainNote = canDomainEdit_(protection)
      ? '\n\nEveryone in your organization can also edit it, because this protection allows domain-wide editing. To limit it to the people listed, remove it and protect the range again with SheetGuard.'
      : '';
    const question = 'Change who can edit ' + label + '?\n\n' +
      (toAdd.length ? 'Add: ' + joinList_(toAdd, 15) + '\n' : '') +
      (toRemove.length ? 'Remove: ' + joinList_(toRemove, 15) + '\n' : '') +
      '\nAfterwards these people can edit it: ' + joinList_(after, 15) + '.' + domainNote;
    if (!confirmChange_('SheetGuard: change editors', question)) {
      return { success: false, cancelled: true, message: 'Cancelled. No editor was changed.' };
    }

    if (toAdd.length) protection.addEditors(toAdd);
    if (toRemove.length) protection.removeEditors(toRemove);

    logProtectionAction_({
      action: 'CHANGE_EDITORS',
      sheet: key.sheet,
      range: key.type === 'SHEET' ? 'Entire Sheet' : key.range,
      description: key.description || '',
      editors: [(toAdd.length ? 'added: ' + toAdd.join(', ') : ''), (toRemove.length ? 'removed: ' + toRemove.join(', ') : '')].filter(Boolean),
      user: currentUserEmail_(),
      timestamp: new Date()
    });

    return {
      success: true,
      added: toAdd,
      removed: toRemove,
      editors: after,
      message: 'Editors of ' + label + ' updated.' +
        (notEditors.length ? ' ' + notEditors.join(', ') + ' was not an editor.' : '')
    };

  } catch (error) {
    console.error('Error changing editors:', error);
    return { success: false, error: error.message };
  }
}

/**
 * The protections that cover (part of) a range: the sheet's protection unless
 * the range lies inside one of its unprotected areas, and every overlapping
 * range protection.
 * @param {Range} range - Edited range
 * @return {Array<Protection>} Covering protections
 */
function protectionsCovering_(range) {
  const sheet = range.getSheet();
  const covering = [];

  sheet.getProtections(SpreadsheetApp.ProtectionType.SHEET).forEach(function(protection) {
    const exempt = protection.getUnprotectedRanges().some(function(open) {
      return rangeContains_(open, range);
    });
    if (!exempt) covering.push(protection);
  });

  sheet.getProtections(SpreadsheetApp.ProtectionType.RANGE).forEach(function(protection) {
    if (rangesOverlap_(range, protection.getRange())) covering.push(protection);
  });

  return covering;
}

/**
 * Checks if ranges overlap
 */
function rangesOverlap_(range1, range2) {
  try {
    const r1 = {
      startRow: range1.getRow(),
      endRow: range1.getLastRow(),
      startCol: range1.getColumn(),
      endCol: range1.getLastColumn()
    };

    const r2 = {
      startRow: range2.getRow(),
      endRow: range2.getLastRow(),
      startCol: range2.getColumn(),
      endCol: range2.getLastColumn()
    };

    return !(r1.endRow < r2.startRow ||
             r2.endRow < r1.startRow ||
             r1.endCol < r2.startCol ||
             r2.endCol < r1.startCol);
  } catch (error) {
    return false;
  }
}

/**
 * Whether the outer range fully contains the inner one.
 * @param {Range} outer - Outer range
 * @param {Range} inner - Inner range
 * @return {boolean} Containment
 */
function rangeContains_(outer, inner) {
  try {
    return outer.getRow() <= inner.getRow() && outer.getLastRow() >= inner.getLastRow() &&
      outer.getColumn() <= inner.getColumn() && outer.getLastColumn() >= inner.getLastColumn();
  } catch (error) {
    return false;
  }
}

/**
 * Checks if a sheet should be audited
 */
function shouldAuditSheet_(sheetName) {
  try {
    const settings = getUserSettings();
    return settings.auditAllSheets ||
           (settings.auditedSheets && settings.auditedSheets.includes(sheetName));
  } catch (error) {
    return false;
  }
}

/**
 * Logs a change to the audit trail
 */
function logChange_(changeData) {
  try {
    writeAuditRows_([[
      changeData.timestamp,
      changeData.user || UNKNOWN_USER,
      changeData.sheet,
      changeData.range,
      changeData.oldValue,
      changeData.newValue,
      changeData.isProtectedRange ? 'Yes' : 'No',
      changeData.actionType || 'EDIT'
    ]]);
  } catch (error) {
    console.error('Error logging change:', error);
  }
}

/**
 * Logs a protection action
 */
function logProtectionAction_(actionData) {
  try {
    writeAuditRows_([[
      actionData.timestamp,
      actionData.user || UNKNOWN_USER,
      actionData.sheet || '',
      actionData.range || '',
      actionData.description || '',
      (actionData.editors || []).join(', '),
      'No',
      actionData.action
    ]]);
  } catch (error) {
    console.error('Error logging protection action:', error);
  }
}

/**
 * Gets or creates the audit log sheet. A sheet of that name that SheetGuard
 * did not write (different header row) is never written to or trimmed.
 */
function getOrCreateAuditSheet_() {
  try {
    const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
    let auditSheet = spreadsheet.getSheetByName(AUDIT_SHEET_NAME);

    if (auditSheet) {
      if (!isAuditSheet_(auditSheet)) {
        console.error('SheetGuard: a sheet named ' + AUDIT_SHEET_NAME + ' exists but was not created by SheetGuard, so nothing was logged to it.');
        return null;
      }
      if (auditSheet.getLastRow() === 0) writeAuditHeaders_(auditSheet);
      return auditSheet;
    }

    // Inserting a sheet makes it the active one; give the user their sheet back.
    const previous = spreadsheet.getActiveSheet();
    auditSheet = spreadsheet.insertSheet(AUDIT_SHEET_NAME, spreadsheet.getNumSheets());
    writeAuditHeaders_(auditSheet);

    // Hide the sheet
    auditSheet.hideSheet();
    ensureInternalProtection_(auditSheet, AUDIT_PROTECTION_DESCRIPTION);
    if (previous) spreadsheet.setActiveSheet(previous);

    return auditSheet;
  } catch (error) {
    console.error('Error getting or creating audit sheet:', error);
    return null;
  }
}

/**
 * The audit log sheet if it exists and is SheetGuard's, without creating it.
 * @return {Sheet|null} The audit sheet
 */
function getAuditSheet_() {
  try {
    const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(AUDIT_SHEET_NAME);
    return sheet && isAuditSheet_(sheet) ? sheet : null;
  } catch (error) {
    return null;
  }
}

/**
 * Whether a sheet is SheetGuard's audit log (or still empty).
 * @param {Sheet} sheet - Sheet to check
 * @return {boolean} Whether SheetGuard may write to it
 */
function isAuditSheet_(sheet) {
  if (sheet.getLastRow() === 0) return true;
  if (sheet.getLastColumn() < AUDIT_HEADERS.length) return false;
  const header = sheet.getRange(1, 1, 1, AUDIT_HEADERS.length).getValues()[0];
  return AUDIT_HEADERS.every(function(name, index) { return String(header[index]) === name; });
}

/**
 * Writes and formats the audit log's header row.
 * @param {Sheet} auditSheet - The audit sheet
 */
function writeAuditHeaders_(auditSheet) {
  const headerRange = auditSheet.getRange(1, 1, 1, AUDIT_HEADERS.length);
  headerRange.setValues([AUDIT_HEADERS]);
  headerRange.setFontWeight('bold');
  headerRange.setBackground('#4285f4');
  headerRange.setFontColor('white');

  // Freeze header row
  auditSheet.setFrozenRows(1);

  // Auto-resize columns
  auditSheet.autoResizeColumns(1, AUDIT_HEADERS.length);
}

/**
 * Gives one of SheetGuard's own sheets a warning-only protection, so a person
 * who edits it by hand is warned first. Warning-only protection never blocks
 * the add-on, so every user's actions can still be logged. It is a speed bump,
 * not a lock: anyone who can edit the spreadsheet can click through it.
 * @param {Sheet} sheet - SheetGuard's sheet
 * @param {string} description - Protection description
 */
function ensureInternalProtection_(sheet, description) {
  try {
    if (sheet.getProtections(SpreadsheetApp.ProtectionType.SHEET).length > 0) return;
    sheet.protect().setDescription(description).setWarningOnly(true);
  } catch (error) {
    console.error('SheetGuard could not protect its own sheet ' + sheet.getName() + ':', error);
  }
}

/**
 * Trims the audit log to keep it within size limits: the newest
 * MAX_AUDIT_ENTRIES entries are kept and the oldest are deleted.
 */
function trimAuditLog_(auditSheet) {
  try {
    const numRows = auditSheet.getLastRow();
    const rowsToDelete = numRows - 1 - MAX_AUDIT_ENTRIES; // row 1 is the header
    if (rowsToDelete > 0) {
      auditSheet.deleteRows(2, rowsToDelete); // Keep header row
    }
  } catch (error) {
    console.warn('Error trimming audit log:', error);
  }
}

/**
 * Reads the newest entries of the audit log, oldest first.
 * @param {Sheet} auditSheet - The audit sheet
 * @param {number} max - Maximum number of entries
 * @return {Array<Array>} Raw rows
 */
function readAuditRows_(auditSheet, max) {
  const lastRow = auditSheet.getLastRow();
  if (lastRow <= 1) return [];
  const start = Math.max(2, lastRow - max + 1);
  return auditSheet.getRange(start, 1, lastRow - start + 1, AUDIT_HEADERS.length).getValues();
}

/**
 * Gets audit log data: the newest entries, most recent first, as plain text
 * (dates formatted in the spreadsheet's time zone), so google.script.run can
 * deliver them to the sidebar.
 */
function getAuditLogData(limit) {
  try {
    const max = Math.max(1, Math.min(parseInt(limit, 10) || 100, MAX_AUDIT_ENTRIES));
    const auditSheet = getAuditSheet_();

    if (!auditSheet || auditSheet.getLastRow() <= 1) {
      return {
        success: true,
        entries: [],
        total: 0
      };
    }

    const entries = readAuditRows_(auditSheet, max).map(row => ({
      timestamp: row[0] instanceof Date ? row[0].toISOString() : valueText_(row[0]),
      time: row[0] instanceof Date ? formatTime_(row[0]) : valueText_(row[0]),
      user: valueText_(row[1]),
      sheet: valueText_(row[2]),
      range: valueText_(row[3]),
      oldValue: valueText_(row[4]),
      newValue: valueText_(row[5]),
      isProtectedRange: row[6] === 'Yes',
      actionType: valueText_(row[7])
    }));

    return {
      success: true,
      entries: entries.reverse(), // Show most recent first
      total: auditSheet.getLastRow() - 1
    };

  } catch (error) {
    console.error('Error getting audit log data:', error);
    return {
      success: false,
      error: error.message
    };
  }
}

/**
 * Resolves who should receive protection alerts.
 *
 * Never use Session.getActiveUser() here: inside the edit trigger that is the
 * person who made the edit — the violator — not the owner of the sheet.
 * Returns '' when no owner/admin address is known, in which case no mail is sent.
 */
function getAlertRecipient_() {
  try {
    const settings = getUserSettings();
    if (settings.alertEmail && String(settings.alertEmail).trim()) {
      return String(settings.alertEmail).trim();
    }
  } catch (error) {
    console.error('Error reading alert recipient from settings:', error);
  }

  try {
    const owner = SpreadsheetApp.getActiveSpreadsheet().getOwner();
    if (owner && owner.getEmail()) {
      return owner.getEmail();
    }
  } catch (error) {
    // Owner is unavailable on shared drives; fall through.
    console.error('Could not determine spreadsheet owner:', error);
  }

  return '';
}

/**
 * Records the admin/owner notification address. Called from contexts that only
 * the person configuring SheetGuard reaches (turning auditing on, scheduling the
 * compliance export), never from a trigger.
 */
function seedAlertRecipient_() {
  try {
    const settings = getUserSettings();
    if (settings.alertEmail && String(settings.alertEmail).trim()) {
      return;
    }
    const email = Session.getEffectiveUser().getEmail();
    if (email) {
      updateUserSettings({ alertEmail: email });
    }
  } catch (error) {
    console.error('Error seeding alert recipient:', error);
  }
}

/**
 * Sends one plain-text email with MailApp. Returns false (and logs why) when
 * the daily quota is used up or sending fails, instead of throwing.
 * @param {string} recipient - Address from Settings or the spreadsheet owner
 * @param {string} subject - Subject
 * @param {string} body - Plain-text body (no HTML, so sheet values need no escaping)
 * @return {boolean} Whether the email was sent
 */
function sendMail_(recipient, subject, body) {
  try {
    if (MailApp.getRemainingDailyQuota() < 1) {
      console.warn('SheetGuard: the daily email quota is used up, so "' + subject + '" was not sent.');
      return false;
    }
    MailApp.sendEmail({ to: recipient, subject: subject, body: body, name: 'SheetGuard' });
    return true;
  } catch (error) {
    console.error('SheetGuard could not send "' + subject + '": ' + error.message);
    return false;
  }
}

/**
 * Sends an alert for an edit made past a warning-only protection. At most one
 * email per edit (one trigger run), and at most one per editor every ten
 * minutes, so a burst of edits does not use up the daily email quota; every
 * edit is still logged.
 */
function sendUnauthorizedEditAlert_(alertData) {
  try {
    const settings = getUserSettings();
    if (!settings.emailAlerts) {
      return false;
    }

    const recipient = getAlertRecipient_();
    if (!recipient) {
      console.warn('SheetGuard: no alert recipient configured; skipping the alert email. Set one in Settings.');
      return false;
    }
    // Nobody needs an email about their own edit.
    if (alertData.user && normEmail_(alertData.user) === normEmail_(recipient)) {
      return false;
    }

    const cache = CacheService.getDocumentCache();
    const throttleKey = 'sheetguard_alert_' + (alertData.user || UNKNOWN_USER);
    if (cache && cache.get(throttleKey)) {
      return false;
    }

    const subject = 'SheetGuard alert: edit past a protection warning';
    const descriptions = (alertData.descriptions || []).filter(Boolean);

    const body = [
      'Someone edited a range that is protected with a warning, so they clicked through the warning:',
      '',
      `Editor: ${alertData.user || 'unknown (Google did not share the editor\'s email address)'}`,
      `Sheet: ${alertData.sheet}`,
      `Range: ${alertData.range}`,
      `Time: ${formatTime_(alertData.timestamp)}`,
      descriptions.length ? `Protection: ${descriptions.join('; ')}` : '',
      '',
      'The edit is recorded in the SheetGuard audit log. Further edits by the same person in the next ten minutes are logged without another email.',
      '',
      '--',
      'This is an automated message from SheetGuard.'
    ].filter(function(line, index, lines) { return line !== '' || lines[index - 1] !== ''; }).join('\n');

    const sent = sendMail_(recipient, subject, body);
    if (sent && cache) cache.put(throttleKey, '1', ALERT_THROTTLE_SECONDS);
    return sent;

  } catch (error) {
    console.error('Error sending unauthorized edit alert:', error);
    return false;
  }
}

/**
 * Exports the audit log to a new sheet. A new, uniquely named sheet is created
 * every time, so no existing sheet is ever deleted or overwritten.
 */
function exportAuditLog() {
  try {
    const auditSheet = getAuditSheet_();
    const rows = auditSheet ? readAuditRows_(auditSheet, MAX_AUDIT_ENTRIES).reverse() : []; // most recent first

    const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
    const exportSheetName = uniqueSheetName_('SheetGuard Audit Export ' + Utilities.formatDate(new Date(), userTimeZone_(), 'yyyy-MM-dd'));
    const exportSheet = spreadsheet.insertSheet(exportSheetName);

    const headerRange = exportSheet.getRange(1, 1, 1, AUDIT_HEADERS.length);
    headerRange.setValues([AUDIT_HEADERS]);
    headerRange.setFontWeight('bold');
    headerRange.setBackground('#4285f4');
    headerRange.setFontColor('white');

    // Add data
    if (rows.length > 0) {
      // Values read back from the log lose their protective apostrophe, so they
      // are made safe again before being written to the export.
      const data = rows.map(function(row) { return row.map(safeCell_); });
      ensureRows_(exportSheet, data.length + 1);
      exportSheet.getRange(2, 1, data.length, AUDIT_HEADERS.length).setValues(data);

      // Apply conditional formatting for protected range edits
      const protectedRange = exportSheet.getRange(2, 7, data.length, 1);
      const rule = SpreadsheetApp.newConditionalFormatRule()
        .whenTextEqualTo('Yes')
        .setBackground('#ffebee')
        .setFontColor('#c62828')
        .setRanges([protectedRange])
        .build();

      exportSheet.setConditionalFormatRules([rule]);
    }

    // Auto-resize columns
    exportSheet.autoResizeColumns(1, AUDIT_HEADERS.length);

    // Freeze header row
    exportSheet.setFrozenRows(1);

    return {
      success: true,
      sheetName: exportSheetName,
      entriesExported: rows.length
    };

  } catch (error) {
    console.error('Error exporting audit log:', error);
    return {
      success: false,
      error: error.message
    };
  }
}

/**
 * Compliance export
 *
 * A compliance export is a point-in-time inventory of every protection in this
 * spreadsheet plus a summary of recent audit activity, written to a sheet and
 * optionally emailed to the configured owner.
 */

const COMPLIANCE_SHEET_NAME = '_SheetGuard_Compliance';
const COMPLIANCE_TITLE = 'SheetGuard compliance report';
const COMPLIANCE_PROTECTION_DESCRIPTION = 'SheetGuard compliance report (written by the add-on)';
const COMPLIANCE_SCHEDULE_KEY = 'sheetguard_compliance_schedule';
const COMPLIANCE_HANDLER = 'complianceExportTrigger';

/**
 * Builds the compliance report sheet. An existing sheet of that name is only
 * cleared when SheetGuard wrote it (its first cell carries the report title).
 * @return {Object} Result object with the sheet name and counts
 */
function exportComplianceReport() {
  try {
    const protectionData = getAllProtections();
    if (!protectionData.success) {
      throw new Error(protectionData.error);
    }

    const auditData = getAuditLogData(1000);
    const entries = auditData.success ? auditData.entries : [];

    const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
    let sheet = spreadsheet.getSheetByName(COMPLIANCE_SHEET_NAME);
    if (!sheet) {
      sheet = spreadsheet.insertSheet(COMPLIANCE_SHEET_NAME);
    } else if (sheet.getLastRow() > 0 && String(sheet.getRange(1, 1).getValue()) !== COMPLIANCE_TITLE) {
      throw new Error('A sheet named "' + COMPLIANCE_SHEET_NAME + '" already exists and was not written by SheetGuard, so it was left unchanged. Rename it and export again.');
    } else {
      sheet.clear();
    }

    const timeZone = userTimeZone_();
    const generatedAt = Utilities.formatDate(new Date(), timeZone, 'yyyy-MM-dd HH:mm:ss');
    const isEdit = function(e) { return e.actionType === 'EDIT' || e.actionType === WARNING_EDIT_ACTION; };
    const protectedEdits = entries.filter(function(e) { return isEdit(e) && e.isProtectedRange; }).length;
    const warningEdits = entries.filter(function(e) { return e.actionType === WARNING_EDIT_ACTION; }).length;
    const listed = protectionData.protections.filter(function(p) { return !p.internal; });
    const internalCount = protectionData.protections.length - listed.length;
    const auditing = getAuditStatus();

    const rows = [];
    rows.push([COMPLIANCE_TITLE, '', '', '', '', '']);
    rows.push(['Generated', generatedAt, '', '', '', '']);
    rows.push(['Time zone', timeZone, '', '', '', '']);
    rows.push(['Change auditing', auditing.on ? 'On (run by ' + auditing.by + ')' : 'Off', '', '', '', '']);
    rows.push(['Total protections', listed.length, '', '', '', '']);
    rows.push(['Audit entries reviewed (newest)', entries.length, '', '', '', '']);
    rows.push(['Edits inside protected ranges', protectedEdits, '', '', '', '']);
    rows.push(['Edits made past a protection warning', warningEdits, '', '', '', '']);
    rows.push(['', '', '', '', '', '']);
    rows.push(['Type', 'Sheet', 'Range', 'Description', 'Editors', 'Warning only']);
    const headerRow = rows.length;

    listed.forEach(function(protection) {
      rows.push([
        protection.type,
        protection.sheet,
        protection.range,
        protection.description || '',
        protection.canEdit ? (protection.editors || []).join(', ') : '(not visible to you)',
        protection.isWarningOnly ? 'Yes' : 'No'
      ]);
    });
    if (internalCount > 0) {
      rows.push(['', '', '', '', '', '']);
      rows.push(['Note', internalCount + ' warning-only protection(s) on SheetGuard\'s own sheets (audit log, this report) are not listed.', '', '', '', '']);
    }

    // One batched write for the whole report; text that would run as a formula stays text.
    ensureRows_(sheet, rows.length);
    sheet.getRange(1, 1, rows.length, 6).setValues(rows.map(function(row) { return row.map(safeCell_); }));
    sheet.getRange(1, 1, 1, 6).setFontWeight('bold').setBackground('#4285f4').setFontColor('white');
    sheet.getRange(headerRow, 1, 1, 6).setFontWeight('bold').setBackground('#e8f0fe');
    sheet.setFrozenRows(headerRow);
    sheet.autoResizeColumns(1, 6);
    ensureInternalProtection_(sheet, COMPLIANCE_PROTECTION_DESCRIPTION);

    return {
      success: true,
      sheetName: COMPLIANCE_SHEET_NAME,
      protectionCount: listed.length,
      auditEntries: entries.length,
      protectedEdits: protectedEdits,
      warningEdits: warningEdits,
      generatedAt: generatedAt
    };

  } catch (error) {
    console.error('Error exporting compliance report:', error);
    return { success: false, error: error.message };
  }
}

/**
 * Reads the stored compliance schedule, including which trigger runs it.
 * @return {Object} {enabled, frequency, hour, emailReport, triggerUid, by}
 */
function readComplianceSchedule_() {
  const defaults = { enabled: false, frequency: 'weekly', hour: 8, emailReport: true, triggerUid: '', by: '' };

  try {
    const raw = PropertiesService.getDocumentProperties().getProperty(COMPLIANCE_SCHEDULE_KEY);
    if (!raw) return defaults;

    const stored = JSON.parse(raw);
    return {
      enabled: stored.enabled === true,
      frequency: ['daily', 'weekly', 'monthly'].indexOf(stored.frequency) !== -1 ? stored.frequency : 'weekly',
      hour: normaliseHour_(stored.hour),
      emailReport: stored.emailReport !== false,
      triggerUid: String(stored.triggerUid || ''),
      by: String(stored.by || '')
    };
  } catch (error) {
    console.error('Error reading compliance schedule:', error);
    return defaults;
  }
}

/**
 * Reads the compliance export schedule for this document.
 * @return {Object} {enabled, frequency, hour, emailReport, by, timeZone}
 */
function getComplianceSchedule() {
  const schedule = readComplianceSchedule_();
  return {
    enabled: schedule.enabled,
    frequency: schedule.frequency,
    hour: schedule.hour,
    emailReport: schedule.emailReport,
    by: schedule.by,
    timeZone: userTimeZone_()
  };
}

/**
 * Clamps an hour of day, defaulting to 8.
 * @param {*} hour - Candidate hour
 * @return {number} Hour between 0 and 23
 */
function normaliseHour_(hour) {
  const parsed = parseInt(hour, 10);
  return (!isNaN(parsed) && parsed >= 0 && parsed <= 23) ? parsed : 8;
}

/**
 * Turns the scheduled compliance export on or off. The schedule belongs to the
 * spreadsheet: whoever saves it last owns the one trigger that runs it, in the
 * spreadsheet's time zone; another user's older trigger retires the next time
 * it fires. Only this user's trigger in this spreadsheet is ever replaced.
 * @param {Object} config - {enabled, frequency, hour, emailReport}
 * @return {Object} Result object
 */
function scheduleComplianceExport(config) {
  try {
    const options = config || {};
    const enabled = options.enabled === true;
    const frequency = ['daily', 'weekly', 'monthly'].indexOf(options.frequency) !== -1 ? options.frequency : 'weekly';
    const hour = normaliseHour_(options.hour);
    const emailReport = options.emailReport !== false;
    const timeZone = SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone();

    // An add-on may have one time-driven trigger per user and spreadsheet.
    deleteOwnTriggers_('compliance', COMPLIANCE_HANDLER);

    let triggerUid = '';
    if (enabled) {
      const builder = ScriptApp.newTrigger(COMPLIANCE_HANDLER).timeBased();
      let trigger;
      if (frequency === 'daily') {
        trigger = builder.everyDays(1).atHour(hour).inTimezone(timeZone).create();
      } else if (frequency === 'monthly') {
        trigger = builder.onMonthDay(1).atHour(hour).inTimezone(timeZone).create();
      } else {
        trigger = builder.everyWeeks(1).onWeekDay(ScriptApp.WeekDay.MONDAY).atHour(hour).inTimezone(timeZone).create();
      }
      triggerUid = trigger.getUniqueId();
      PropertiesService.getUserProperties().setProperty(userTriggerKey_('compliance'), triggerUid);
    }

    PropertiesService.getDocumentProperties().setProperty(
      COMPLIANCE_SCHEDULE_KEY,
      JSON.stringify({ enabled: enabled, frequency: frequency, hour: hour, emailReport: emailReport, triggerUid: triggerUid, by: enabled ? (currentUserEmail_() || UNKNOWN_USER) : '' })
    );

    // The person configuring the schedule is the owner/admin, so record them as
    // the report recipient while we are outside a trigger.
    if (enabled) seedAlertRecipient_();

    const hourText = (hour < 10 ? '0' : '') + hour + ':00';
    const message = enabled
      ? `Compliance export scheduled ${frequency === 'weekly' ? 'weekly on Mondays' : frequency === 'monthly' ? 'monthly on the 1st' : 'daily'} at ${hourText} (${timeZone})` +
        (emailReport ? ', emailed to the alert address in Settings.' : ', not emailed.')
      : 'Scheduled compliance export turned off.';

    // Who changed the schedule is recorded, so a report that stops arriving can be explained.
    logProtectionAction_({
      action: 'COMPLIANCE_SCHEDULE',
      sheet: '',
      range: '',
      description: message,
      user: currentUserEmail_(),
      timestamp: new Date()
    });

    return {
      success: true,
      enabled: enabled,
      message: message
    };

  } catch (error) {
    console.error('Error scheduling compliance export:', error);
    return { success: false, error: error.message };
  }
}

/**
 * Time-driven handler for the scheduled compliance export.
 *
 * The report goes to the configured owner/admin address, never to
 * Session.getActiveUser(): inside a trigger that is whoever happens to be
 * running, not the person who owns the sheet.
 */
function complianceExportTrigger(e) {
  try {
    const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
    if (!spreadsheet) {
      console.warn('SheetGuard: the scheduled compliance export ran without an active spreadsheet, so no report was written.');
      return;
    }

    const schedule = readComplianceSchedule_();
    const triggerUid = e && e.triggerUid ? String(e.triggerUid) : '';
    if (!triggerUid) {
      // Every time-driven run carries its trigger's ID; a call without one came
      // from somewhere else (a page), so it neither exports nor emails.
      console.warn('SheetGuard: the compliance export handler was called without a trigger, so nothing was done.');
      return;
    }
    if (!schedule.enabled || (schedule.triggerUid && triggerUid !== schedule.triggerUid)) {
      // Turned off, or another user's trigger runs the schedule now.
      retireTrigger_(triggerUid);
      return;
    }

    const report = exportComplianceReport();
    if (!report.success) {
      console.error('Scheduled compliance export failed:', report.error);
      return;
    }

    if (!schedule.emailReport) return;

    const recipient = getAlertRecipient_();
    if (!recipient) {
      console.warn('SheetGuard: no report recipient configured; the compliance sheet was written but not emailed.');
      return;
    }

    const body = [
      'SheetGuard compliance export',
      '',
      `Spreadsheet: ${spreadsheet.getName()}`,
      `Generated: ${report.generatedAt} (${userTimeZone_()})`,
      `Protections in place: ${report.protectionCount}`,
      `Audit entries reviewed: ${report.auditEntries}`,
      `Edits inside protected ranges: ${report.protectedEdits}`,
      `Edits made past a protection warning: ${report.warningEdits}`,
      '',
      `The full inventory is in the "${report.sheetName}" sheet of this spreadsheet.`,
      '',
      '--',
      'This is an automated message from SheetGuard.'
    ].join('\n');

    sendMail_(recipient, 'SheetGuard compliance export', body);

  } catch (error) {
    console.error('Error in scheduled compliance export:', error);
  }
}

/**
 * Settings SheetGuard stores for this spreadsheet.
 * @return {Object} Default settings
 */
function defaultSettings_() {
  return {
    emailAlerts: true,
    // Where alert emails are sent. Blank falls back to the spreadsheet owner.
    // It must never be the editor who triggered the alert.
    alertEmail: '',
    auditAllSheets: false,
    auditedSheets: []
  };
}

/**
 * Gets user settings for SheetGuard
 */
function getUserSettings() {
  try {
    const properties = PropertiesService.getDocumentProperties();
    const settingsStr = properties.getProperty('sheetguard_user_settings');

    if (!settingsStr) {
      // Return default settings
      const defaultSettings = defaultSettings_();

      // Save default settings
      properties.setProperty('sheetguard_user_settings', JSON.stringify(defaultSettings));
      return defaultSettings;
    }

    return Object.assign(defaultSettings_(), JSON.parse(settingsStr));
  } catch (error) {
    console.error('Error getting user settings:', error);
    return defaultSettings_();
  }
}

/**
 * Whether the current user may change SheetGuard's settings. While change
 * auditing is on, only the person running it or the spreadsheet owner may, the
 * same people who may turn it off: otherwise any editor could stop the alerts
 * about their own edits, send them to themselves, or stop their sheet being
 * audited.
 * @return {Object} {allowed, reason}
 */
function settingsPermission_() {
  const registration = getAuditRegistration_();
  if (!registration) return { allowed: true, reason: '' };
  const me = currentUserEmail_();
  const mine = findOwnTriggers_('audit', AUDIT_HANDLER).some(function(trigger) { return trigger.getUniqueId() === registration.uid; }) ||
    (me !== '' && normEmail_(registration.by) === me);
  const isOwner = me !== '' && me === ownerEmail_();
  if (mine || isOwner) return { allowed: true, reason: '' };
  return {
    allowed: false,
    reason: 'Change auditing is on, run by ' + registration.by + '. While it is on, only they or the spreadsheet owner can change SheetGuard\'s settings.'
  };
}

/**
 * Updates user settings. Only the known settings are accepted, each checked.
 */
function updateUserSettings(newSettings) {
  try {
    const permission = settingsPermission_();
    if (!permission.allowed) {
      return { success: false, error: permission.reason };
    }
    const properties = PropertiesService.getDocumentProperties();
    const currentSettings = getUserSettings();
    const incoming = newSettings || {};
    const changes = {};

    if (incoming.alertEmail !== undefined) {
      const email = String(incoming.alertEmail).trim();
      if (email && !EMAIL_PATTERN.test(email)) {
        return { success: false, error: 'Alert email is not a valid email address.' };
      }
      changes.alertEmail = email;
    }
    if (incoming.emailAlerts !== undefined) changes.emailAlerts = incoming.emailAlerts === true;
    if (incoming.auditAllSheets !== undefined) changes.auditAllSheets = incoming.auditAllSheets === true;
    if (incoming.auditedSheets !== undefined) {
      if (!Array.isArray(incoming.auditedSheets)) {
        return { success: false, error: 'Audited sheets must be a list of sheet names.' };
      }
      changes.auditedSheets = uniqueList_(incoming.auditedSheets.map(function(name) { return String(name); }).filter(Boolean)).slice(0, 200);
    }

    // Merge settings
    const updatedSettings = Object.assign({}, currentSettings, changes);

    properties.setProperty('sheetguard_user_settings', JSON.stringify(updatedSettings));
    logSettingsChange_(currentSettings, updatedSettings);

    return { success: true, settings: updatedSettings };
  } catch (error) {
    console.error('Error updating user settings:', error);
    return { success: false, error: error.message };
  }
}

/**
 * Records in the audit log which settings changed, from what to what, and who
 * changed them, so a redirected alert address cannot go unnoticed.
 * @param {Object} before - Settings before the change
 * @param {Object} after - Settings after the change
 */
function logSettingsChange_(before, after) {
  const onOff = function(value) { return value ? 'on' : 'off'; };
  const sheetsText = function(list) { return (list || []).length ? list.join(', ') : '(none)'; };
  const fields = [
    ['alert email', before.alertEmail || '(blank: spreadsheet owner)', after.alertEmail || '(blank: spreadsheet owner)'],
    ['email alerts', onOff(before.emailAlerts), onOff(after.emailAlerts)],
    ['audit all sheets', onOff(before.auditAllSheets), onOff(after.auditAllSheets)],
    ['audited sheets', sheetsText(before.auditedSheets), sheetsText(after.auditedSheets)]
  ].filter(function(field) { return field[1] !== field[2]; });
  if (fields.length === 0) return;

  logProtectionAction_({
    action: 'SETTINGS_CHANGED',
    sheet: '',
    range: '',
    description: fields.map(function(field) { return field[0] + ': ' + field[1]; }).join('; '),
    editors: [fields.map(function(field) { return field[0] + ': ' + field[2]; }).join('; ')],
    user: currentUserEmail_(),
    timestamp: new Date()
  });
}

/**
 * Gets protection statistics for analytics
 */
function getProtectionStatistics() {
  try {
    const protectionData = getAllProtections();
    if (!protectionData.success) {
      throw new Error(protectionData.error);
    }
    const listed = protectionData.protections.filter(p => !p.internal);

    const auditData = getAuditLogData(1000);
    const auditEntries = auditData.success ? auditData.entries : [];
    const isEdit = e => e.actionType === 'EDIT' || e.actionType === WARNING_EDIT_ACTION;

    const stats = {
      totalProtections: listed.length,
      sheetProtections: listed.filter(p => p.type === 'SHEET').length,
      rangeProtections: listed.filter(p => p.type === 'RANGE').length,
      totalEdits: auditEntries.filter(isEdit).length,
      protectedEdits: auditEntries.filter(e => isEdit(e) && e.isProtectedRange).length,
      flaggedEdits: auditEntries.filter(e => e.actionType === WARNING_EDIT_ACTION).length,
      auditing: getAuditStatus().on,
      mostActiveSheet: null,
      mostActiveUser: null
    };

    // Calculate most active sheet and user
    const sheetCounts = {};
    const userCounts = {};

    auditEntries.forEach(entry => {
      if (isEdit(entry)) {
        sheetCounts[entry.sheet] = (sheetCounts[entry.sheet] || 0) + 1;
        userCounts[entry.user] = (userCounts[entry.user] || 0) + 1;
      }
    });

    if (Object.keys(sheetCounts).length > 0) {
      stats.mostActiveSheet = Object.keys(sheetCounts).reduce((a, b) =>
        sheetCounts[a] > sheetCounts[b] ? a : b);
    }

    if (Object.keys(userCounts).length > 0) {
      stats.mostActiveUser = Object.keys(userCounts).reduce((a, b) =>
        userCounts[a] > userCounts[b] ? a : b);
    }

    return {
      success: true,
      statistics: stats
    };

  } catch (error) {
    console.error('Error getting protection statistics:', error);
    return {
      success: false,
      error: error.message
    };
  }
}

/**
 * Gets all available sheets
 */
function getAllSheets() {
  try {
    const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
    const sheets = spreadsheet.getSheets();
    const activeName = spreadsheet.getActiveSheet().getName();

    return sheets
      .filter(sheet => !isInternalSheet_(sheet.getName()))
      .map(sheet => ({
        name: sheet.getName(),
        index: sheet.getIndex(),
        isActive: sheet.getName() === activeName
      }));
  } catch (error) {
    console.error('Error getting all sheets:', error);
    return [];
  }
}

/**
 * Menu functions
 */
function quickProtectRange() {
  const ui = SpreadsheetApp.getUi();
  try {
    const range = SpreadsheetApp.getActiveRange();
    if (!range) {
      ui.alert(
        'No Range Selected',
        'Please select a range to protect first.',
        ui.ButtonSet.OK
      );
      return;
    }

    const sheetName = range.getSheet().getName();
    if (isInternalSheet_(sheetName)) {
      ui.alert('Quick Protect Range', 'SheetGuard\'s own sheets are protected by the add-on. Select a range on one of your sheets.', ui.ButtonSet.OK);
      return;
    }

    const target = qualifiedA1_(sheetName, range.getA1Notation());
    const plan = planEditors_([]);

    // The prompt is the confirmation: it names the range and who keeps access.
    const response = ui.prompt(
      'Quick Protect Range',
      `Protect ${target} so that only ${describeEditors_(plan)} can edit it? ` +
      'Everyone else with edit access to this spreadsheet will no longer be able to edit these cells.\n\n' +
      'Enter a description (optional), then click OK to protect or Cancel to leave it unprotected:',
      ui.ButtonSet.OK_CANCEL
    );

    if (response.getSelectedButton() === ui.Button.OK) {
      const description = String(response.getResponseText() || '').trim() || `Protected range ${target}`;
      applyRangeProtection_(range, description, plan);
      ui.alert(
        'Range Protected',
        `${target} is now protected. Who can edit it: ${describeEditors_(plan)}.`,
        ui.ButtonSet.OK
      );
    }
  } catch (error) {
    ui.alert('Error', 'Failed to protect range: ' + error.message, ui.ButtonSet.OK);
  }
}

function viewAuditLog() {
  const ui = SpreadsheetApp.getUi();
  try {
    const auditSheet = getOrCreateAuditSheet_();
    if (!auditSheet) {
      throw new Error('a sheet named ' + AUDIT_SHEET_NAME + ' exists but was not created by SheetGuard.');
    }
    auditSheet.showSheet();
    SpreadsheetApp.setActiveSheet(auditSheet);

    const status = getAuditStatus();
    const message = 'The audit log sheet is now visible and active. You can review all recorded changes and protection actions; hide it again from its tab menu (Hide sheet).' +
      (status.on ? '' : '\n\nChange auditing is off in this spreadsheet, so edits are not being logged. Turn it on from the Audit tab of the Protection Manager.');
    ui.alert('Audit Log', message, ui.ButtonSet.OK);
    return { success: true, auditing: status.on };
  } catch (error) {
    ui.alert('Error', 'Failed to open audit log: ' + error.message, ui.ButtonSet.OK);
    return { success: false, error: error.message };
  }
}

function exportAuditReport() {
  const ui = SpreadsheetApp.getUi();
  try {
    const result = exportAuditLog();
    if (result.success) {
      ui.alert(
        'Audit Export Complete',
        `Audit log exported successfully!\n\n` +
        `Entries exported: ${result.entriesExported}\n` +
        `Sheet: "${result.sheetName}"\n\n` +
        `The export sheet contains all audit entries with formatting for easy review.`,
        ui.ButtonSet.OK
      );
    } else {
      throw new Error(result.error);
    }
  } catch (error) {
    ui.alert('Error', 'Failed to export audit report: ' + error.message, ui.ButtonSet.OK);
  }
}

/**
 * Opens the sidebar on the Manage tab, where each protection's editors can be
 * added or removed.
 */
function openPermissionManager() {
  showProtectionManager_('manage');
}

function openSettings() {
  try {
    const html = HtmlService.createHtmlOutputFromFile('Settings')
      .setTitle('SheetGuard Settings')
      .setWidth(600)
      .setHeight(500);
    SpreadsheetApp.getUi().showModalDialog(html, 'SheetGuard Settings');
  } catch (error) {
    console.error('Error opening settings:', error);
    SpreadsheetApp.getUi().alert('Error opening settings: ' + error.message);
  }
}

function showAbout() {
  const ui = SpreadsheetApp.getUi();
  ui.alert(
    'About SheetGuard',
    `SheetGuard v${SHEETGUARD_VERSION}\n\n` +
    'Advanced Data Protection and Auditing for Google Sheets\n' +
    'Created by Isreal Oyarinde\n\n' +
    'Features:\n' +
    '• Range and sheet protection, one at a time or by name pattern\n' +
    '• Add or remove editors of a protection (you and the owner are always kept)\n' +
    '• Change auditing to a hidden log sheet (turn it on in the Audit tab)\n' +
    '• Email alerts for edits made past a warning-only protection\n' +
    '• Audit exports and a scheduled compliance report',
    ui.ButtonSet.OK
  );
}

/**
 * The timezone the user is actually looking at.
 *
 * Session.getScriptTimeZone() returns whatever the manifest pins, which is one
 * fixed zone for everyone. Rendering a date with it shows the wrong time to
 * every user outside that zone, and near midnight the wrong DAY — a wrong
 * invoice date, a wrong due date. The spreadsheet's own timezone is the one the
 * user set and the one the sheet displays, so dates are rendered in that.
 *
 * The script zone is used only where there is no active spreadsheet at all (an
 * installable trigger, an API execution), because nothing better exists there.
 */
function userTimeZone_() {
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    if (ss) return ss.getSpreadsheetTimeZone();
  } catch (error) {
    // no active spreadsheet; fall back below
  }
  return Session.getScriptTimeZone();
}

/**
 * The range the user currently has highlighted, as A1 text.
 *
 * The sidebar's "Use selected range" button used to answer with an instruction
 * to select a range and click again, which is what it says whether or not
 * anything is selected. Apps Script can simply read the selection, so it does.
 */
function getSelectedRangeA1() {
  try {
    var sheet = SpreadsheetApp.getActiveSheet();
    var range = sheet.getActiveRange();

    if (!range) {
      return { success: false, message: 'Nothing is selected. Highlight the cells you want to protect first.' };
    }

    var qualified = qualifiedA1_(sheet.getName(), range.getA1Notation());
    return {
      success: true,
      sheetName: sheet.getName(),
      a1: qualified,
      cells: range.getA1Notation(),
      rows: range.getNumRows(),
      columns: range.getNumColumns(),
      message: 'Using ' + range.getA1Notation() + ' on "' + sheet.getName() + '".'
    };

  } catch (error) {
    return { success: false, message: error.message || error.toString() };
  }
}

/**
 * Small helpers
 */

/**
 * The current user's email, for actions the user runs from the menu, sidebar
 * or dialogs (there the effective user is the same person). Never call this
 * from a trigger, where the effective user is the trigger's owner.
 * @return {string} Normalised email, or '' when Google does not provide it
 */
function currentUserEmail_() {
  let email = '';
  try {
    email = Session.getActiveUser().getEmail();
  } catch (error) {
    email = '';
  }
  if (!email) {
    try {
      email = Session.getEffectiveUser().getEmail();
    } catch (error) {
      email = '';
    }
  }
  return normEmail_(email);
}

/**
 * The spreadsheet owner's email, or '' (unknown, or a shared drive).
 * @return {string} Normalised email
 */
function ownerEmail_() {
  try {
    const owner = SpreadsheetApp.getActiveSpreadsheet().getOwner();
    return owner ? normEmail_(owner.getEmail()) : '';
  } catch (error) {
    return '';
  }
}

/**
 * @param {*} email - Email address
 * @return {string} Trimmed, lower-case address
 */
function normEmail_(email) {
  return String(email == null ? '' : email).trim().toLowerCase();
}

/**
 * Splits and validates a list of email addresses (array, or text separated by
 * new lines, commas, semicolons or spaces).
 * @param {Array<string>|string} input - Addresses
 * @return {Array<string>} Normalised, de-duplicated addresses
 */
function parseEmails_(input) {
  const parts = Array.isArray(input) ? input : [input];
  const emails = [];
  parts.forEach(function(part) {
    String(part == null ? '' : part).split(/[\s,;]+/).forEach(function(piece) {
      const email = normEmail_(piece);
      if (email) emails.push(email);
    });
  });
  const invalid = emails.filter(function(email) { return !EMAIL_PATTERN.test(email); });
  if (invalid.length) {
    throw new Error('Not a valid email address: ' + invalid.slice(0, 5).join(', ') + '. Nothing was changed.');
  }
  return uniqueList_(emails);
}

/**
 * @param {Array} list - Values
 * @return {Array} Values without duplicates, in order
 */
function uniqueList_(list) {
  return list.filter(function(value, index) { return list.indexOf(value) === index; });
}

/**
 * "a, b and c", shortened to `max` names.
 * @param {Array<string>} names - Names
 * @param {number} max - How many to show
 * @return {string} Readable list
 */
function joinList_(names, max) {
  if (names.length === 0) return 'nobody';
  const shown = names.slice(0, max);
  const rest = names.length - shown.length;
  if (rest > 0) return shown.join(', ') + ' and ' + rest + ' more';
  if (shown.length === 1) return shown[0];
  return shown.slice(0, -1).join(', ') + ' and ' + shown[shown.length - 1];
}

/**
 * Whether a sheet is one of SheetGuard's own (audit log, compliance report).
 * @param {string} name - Sheet name
 * @return {boolean} Whether it is internal
 */
function isInternalSheet_(name) {
  return String(name).indexOf(INTERNAL_SHEET_PREFIX) === 0;
}

/**
 * A1 notation with the sheet name, quoted when needed ('My Sheet'!A1:B2).
 * @param {string} sheetName - Sheet name
 * @param {string} a1 - Range in A1 notation
 * @return {string} Qualified A1 notation
 */
function qualifiedA1_(sheetName, a1) {
  const plain = /^[A-Za-z_][A-Za-z0-9_]*$/.test(sheetName) && !/^[A-Za-z]{1,3}[0-9]+$/.test(sheetName) && !/^R[0-9]*C[0-9]*$/i.test(sheetName);
  return (plain ? sheetName : "'" + sheetName.replace(/'/g, "''") + "'") + '!' + a1;
}

/**
 * Resolves the range the user typed (A1:C10 on the active sheet, or Sheet1!A1:C10).
 * @param {string} notation - Range text
 * @return {Range} The range
 */
function resolveRange_(notation) {
  const text = String(notation || '').trim();
  if (!text) throw new Error('Enter a range to protect, for example A1:C10 or Sheet1!A1:C10.');
  try {
    return SpreadsheetApp.getActiveSpreadsheet().getRange(text);
  } catch (error) {
    throw new Error('"' + text + '" is not a valid range. Use A1 notation, for example A1:C10 or Sheet1!A1:C10.');
  }
}

/**
 * Makes sure a sheet has at least `rows` rows, adding them at the end when
 * needed: getRange() past the last row of the grid throws instead of growing
 * it (a new sheet has 1000 rows).
 * @param {Sheet} sheet - Sheet to grow
 * @param {number} rows - Rows needed
 */
function ensureRows_(sheet, rows) {
  const max = sheet.getMaxRows();
  if (rows > max) sheet.insertRowsAfter(max, rows - max);
}

/**
 * A sheet name that is not taken yet: the base name, or "base (2)", "base (3)"...
 * @param {string} base - Preferred name
 * @return {string} Free name
 */
function uniqueSheetName_(base) {
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  if (!spreadsheet.getSheetByName(base)) return base;
  let n = 2;
  while (spreadsheet.getSheetByName(base + ' (' + n + ')')) n++;
  return base + ' (' + n + ')';
}

/**
 * A date as text in the spreadsheet's time zone.
 * @param {Date} date - Date
 * @return {string} 'yyyy-MM-dd HH:mm:ss'
 */
function formatTime_(date) {
  if (!(date instanceof Date) || isNaN(date.getTime())) return '';
  return Utilities.formatDate(date, userTimeZone_(), 'yyyy-MM-dd HH:mm:ss');
}

/**
 * Any cell value as plain text (dates in the spreadsheet's time zone).
 * @param {*} value - Cell value
 * @return {string} Text
 */
function valueText_(value) {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return formatTime_(value);
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  return String(value);
}

/**
 * Makes a value safe to write to a sheet: text that starts with =, +, - or @
 * (after any spaces) would be run as a formula, so it gets a leading
 * apostrophe and is stored as plain text. Numbers, dates and booleans are left
 * as they are.
 * @param {*} value - Cell value
 * @return {*} Safe value
 */
function safeCell_(value) {
  if (typeof value !== 'string') return value;
  return /^\s*[=+\-@]/.test(value) ? "'" + value : value;
}
