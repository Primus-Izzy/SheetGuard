/**
 * SheetGuard - Advanced Data Protection and Auditing for Google Sheets
 * Author: Isreal Oyarinde
 * 
 * A Google Sheets add-on that provides enhanced data security and integrity
 * through advanced protection and auditing capabilities.
 */

// Global constants
const SHEETGUARD_VERSION = '1.0.0';
const AUDIT_SHEET_NAME = '_SheetGuard_Audit_Log';
const MAX_AUDIT_ENTRIES = 5000;

/**
 * Creates the menu when the spreadsheet is opened
 */
function onOpen() {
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
 * Installs the edit trigger for change auditing
 */
function onInstall() {
  try {
    installEditTrigger();
  } catch (error) {
    console.error('Error installing SheetGuard:', error);
  }
}

/**
 * Opens the main protection manager sidebar
 */
function openProtectionManager() {
  try {
    const html = HtmlService.createHtmlOutputFromFile('Sidebar')
      .setTitle('SheetGuard - Protection Manager')
      .setWidth(400);
    SpreadsheetApp.getUi().showSidebar(html);
  } catch (error) {
    console.error('Error opening protection manager:', error);
    SpreadsheetApp.getUi().alert('Error opening protection manager. Please try again.');
  }
}

/**
 * Installs the onEdit trigger for change auditing
 */
function installEditTrigger() {
  try {
    // Delete existing triggers
    const triggers = ScriptApp.getProjectTriggers();
    triggers.forEach(trigger => {
      if (trigger.getHandlerFunction() === 'onEditTrigger') {
        ScriptApp.deleteTrigger(trigger);
      }
    });
    
    // Create new trigger
    ScriptApp.newTrigger('onEditTrigger')
      .onEdit()
      .create();

    // The person installing the trigger is the owner/admin, so record them as
    // the default alert recipient while we are still outside the edit trigger.
    seedAlertRecipient_();

    return { success: true };
  } catch (error) {
    console.error('Error installing edit trigger:', error);
    return { success: false, error: error.message };
  }
}

/**
 * Handles edit events for auditing
 */
function onEditTrigger(e) {
  try {
    const range = e.range;
    const sheet = range.getSheet();
    const user = Session.getActiveUser().getEmail();
    const timestamp = new Date();
    
    // Check if edited range is protected
    const isProtectedRange = isRangeProtected(range);
    
    if (isProtectedRange || shouldAuditSheet(sheet.getName())) {
      logChange({
        timestamp: timestamp,
        user: user,
        sheet: sheet.getName(),
        range: range.getA1Notation(),
        oldValue: e.oldValue || '',
        newValue: e.value || '',
        isProtectedRange: isProtectedRange
      });
      
      // Send alert if unauthorized edit attempt
      if (isProtectedRange && !isAuthorizedEditor(range, user)) {
        sendUnauthorizedEditAlert({
          user: user,
          sheet: sheet.getName(),
          range: range.getA1Notation(),
          timestamp: timestamp
        });
      }
    }
  } catch (error) {
    console.error('Error in edit trigger:', error);
  }
}

/**
 * Protects a specific range
 */
function protectRange(rangeNotation, description, editors = []) {
  try {
    const sheet = SpreadsheetApp.getActiveSheet();
    const range = sheet.getRange(rangeNotation);
    
    // Create protection
    const protection = range.protect().setDescription(description);
    
    // Set editors
    if (editors.length > 0) {
      protection.addEditors(editors);
      protection.removeEditors(protection.getEditors().filter(editor => 
        !editors.includes(editor.getEmail())
      ));
    } else {
      // Restrict to current user only
      const currentUser = Session.getActiveUser().getEmail();
      protection.addEditor(currentUser);
      protection.removeEditors(protection.getEditors().filter(editor => 
        editor.getEmail() !== currentUser
      ));
    }
    
    // Set warning only mode
    protection.setWarningOnly(false);
    
    // Log protection action
    logProtectionAction({
      action: 'PROTECT_RANGE',
      range: rangeNotation,
      sheet: sheet.getName(),
      description: description,
      editors: editors,
      user: Session.getActiveUser().getEmail(),
      timestamp: new Date()
    });
    
    return {
      success: true,
      protectionId: protection.getProtectionType(),
      range: rangeNotation,
      description: description
    };
    
  } catch (error) {
    console.error('Error protecting range:', error);
    return {
      success: false,
      error: error.message
    };
  }
}

/**
 * Protects an entire sheet
 */
function protectSheet(sheetName, description, editors = []) {
  try {
    const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = sheetName ? 
      spreadsheet.getSheetByName(sheetName) : 
      spreadsheet.getActiveSheet();
    
    if (!sheet) {
      throw new Error('Sheet not found: ' + sheetName);
    }
    
    // Create protection
    const protection = sheet.protect().setDescription(description);
    
    // Set editors
    if (editors.length > 0) {
      protection.addEditors(editors);
      protection.removeEditors(protection.getEditors().filter(editor => 
        !editors.includes(editor.getEmail())
      ));
    } else {
      // Restrict to current user only
      const currentUser = Session.getActiveUser().getEmail();
      protection.addEditor(currentUser);
      protection.removeEditors(protection.getEditors().filter(editor => 
        editor.getEmail() !== currentUser
      ));
    }
    
    // Set warning only mode
    protection.setWarningOnly(false);
    
    // Log protection action
    logProtectionAction({
      action: 'PROTECT_SHEET',
      sheet: sheet.getName(),
      description: description,
      editors: editors,
      user: Session.getActiveUser().getEmail(),
      timestamp: new Date()
    });
    
    return {
      success: true,
      protectionId: protection.getProtectionType(),
      sheet: sheet.getName(),
      description: description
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
 * Applies the editor list to a protection. An empty list restricts the
 * protection to the current user only.
 * @param {Protection} protection - The protection to configure
 * @param {Array<string>} editors - Email addresses allowed to edit
 */
function applyProtectionEditors_(protection, editors) {
  const list = Array.isArray(editors) ? editors.filter(function(e) { return String(e || '').trim(); }) : [];

  if (list.length > 0) {
    protection.addEditors(list);
    protection.removeEditors(protection.getEditors().filter(function(editor) {
      return list.indexOf(editor.getEmail()) === -1;
    }));
  } else {
    const currentUser = Session.getActiveUser().getEmail();
    protection.addEditor(currentUser);
    protection.removeEditors(protection.getEditors().filter(function(editor) {
      return editor.getEmail() !== currentUser;
    }));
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
 * @param {Object} config - {target, pattern, patternType, columnPattern,
 *     columnPatternType, includeHeaderRow}
 * @return {Object} {success, target, matches: [...], sheetCount, rangeCount, rowCount}
 */
function previewBulkProtection(config) {
  try {
    const options = config || {};
    const target = options.target === 'columns' ? 'columns' : 'sheets';
    const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();

    const sheets = spreadsheet.getSheets().filter(function(sheet) {
      return sheet.getName().indexOf('_SheetGuard_') !== 0;
    });

    const matches = [];
    let rangeCount = 0;
    let rowCount = 0;

    sheets.forEach(function(sheet) {
      const sheetName = sheet.getName();
      if (!matchesPattern_(sheetName, options.pattern, options.patternType)) return;

      const lastRow = sheet.getLastRow();
      const lastColumn = sheet.getLastColumn();

      if (target === 'sheets') {
        matches.push({ sheet: sheetName, range: 'Entire sheet', rows: lastRow });
        rangeCount++;
        rowCount += lastRow;
        return;
      }

      if (lastRow < 1 || lastColumn < 1) return;

      // One batched read of the header row per candidate sheet.
      const headers = sheet.getRange(1, 1, 1, lastColumn).getValues()[0];
      const startRow = options.includeHeaderRow === true ? 1 : 2;

      headers.forEach(function(header, index) {
        // A blank header is not a column anyone means to name, so it never
        // matches — including when the pattern is blank ("every column").
        if (String(header || '').trim() === '') return;
        if (!matchesPattern_(header, options.columnPattern, options.columnPatternType)) return;
        if (lastRow < startRow) return;

        const letter = columnLetter_(index + 1);
        const notation = `${letter}${startRow}:${letter}${lastRow}`;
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
 * The user is shown the sheet names and row counts and must answer YES before
 * anything is protected.
 * @param {Object} config - Same shape as previewBulkProtection, plus
 *     {description, editors, warningOnly}
 * @return {Object} Result object
 */
function bulkProtectByPattern(config) {
  try {
    const options = config || {};
    const preview = previewBulkProtection(options);

    if (!preview.success) return preview;

    if (preview.rangeCount === 0) {
      return { success: false, error: 'Nothing matched that pattern, so nothing was protected.' };
    }

    const ui = SpreadsheetApp.getUi();
    const sheetList = [];
    preview.matches.forEach(function(match) {
      if (sheetList.indexOf(match.sheet) === -1) sheetList.push(match.sheet);
    });

    const shown = sheetList.slice(0, 15).join('\n  ');
    const extra = sheetList.length > 15 ? `\n  ...and ${sheetList.length - 15} more` : '';

    const question = preview.target === 'sheets'
      ? `Protect ${preview.rangeCount} sheet(s) covering ${preview.rowCount} row(s)?\n\nSheets:\n  ${shown}${extra}\n\nProtect them now?`
      : `Protect ${preview.rangeCount} column range(s) across ${preview.sheetCount} sheet(s), covering ${preview.rowCount} row(s)?\n\nSheets:\n  ${shown}${extra}\n\nProtect them now?`;

    const response = ui.alert('SheetGuard: bulk protection', question, ui.ButtonSet.YES_NO);

    if (response !== ui.Button.YES) {
      return { success: false, cancelled: true, message: 'Cancelled. Nothing was protected.' };
    }

    const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
    const description = options.description || 'Bulk protection by pattern';
    const editors = Array.isArray(options.editors) ? options.editors : [];
    const warningOnly = options.warningOnly === true;
    const user = Session.getActiveUser().getEmail();
    const timestamp = new Date();

    const logRows = [];
    const failures = [];
    let protectedCount = 0;

    preview.matches.forEach(function(match) {
      try {
        const sheet = spreadsheet.getSheetByName(match.sheet);
        if (!sheet) throw new Error('Sheet disappeared: ' + match.sheet);

        const protection = (preview.target === 'sheets')
          ? sheet.protect().setDescription(description)
          : sheet.getRange(match.range).protect().setDescription(description);

        applyProtectionEditors_(protection, editors);
        protection.setWarningOnly(warningOnly);

        logRows.push([
          timestamp,
          user,
          match.sheet,
          preview.target === 'sheets' ? 'Entire Sheet' : match.range,
          description,
          editors.join(', '),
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
      failures: failures,
      message: `Protected ${protectedCount} of ${preview.rangeCount} matching ${preview.target === 'sheets' ? 'sheet(s)' : 'range(s)'}.` +
        (failures.length ? ` ${failures.length} could not be protected.` : '')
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
    if (!rows || rows.length === 0) return;

    const auditSheet = getOrCreateAuditSheet();
    if (!auditSheet) return;

    auditSheet.getRange(auditSheet.getLastRow() + 1, 1, rows.length, rows[0].length).setValues(rows);
    trimAuditLog(auditSheet);
  } catch (error) {
    console.error('Error appending audit rows:', error);
  }
}

/**
 * Gets all protected ranges and sheets
 */
function getAllProtections() {
  try {
    const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
    const protections = [];
    
    // Get sheet protections
    spreadsheet.getSheets().forEach(sheet => {
      const sheetProtections = sheet.getProtections(SpreadsheetApp.ProtectionType.SHEET);
      sheetProtections.forEach(protection => {
        protections.push({
          type: 'SHEET',
          sheet: sheet.getName(),
          range: 'Entire Sheet',
          description: protection.getDescription(),
          editors: protection.getEditors().map(editor => editor.getEmail()),
          isWarningOnly: protection.isWarningOnly(),
          canEdit: protection.canEdit()
        });
      });
      
      // Get range protections
      const rangeProtections = sheet.getProtections(SpreadsheetApp.ProtectionType.RANGE);
      rangeProtections.forEach(protection => {
        protections.push({
          type: 'RANGE',
          sheet: sheet.getName(),
          range: protection.getRange().getA1Notation(),
          description: protection.getDescription(),
          editors: protection.getEditors().map(editor => editor.getEmail()),
          isWarningOnly: protection.isWarningOnly(),
          canEdit: protection.canEdit()
        });
      });
    });
    
    return {
      success: true,
      protections: protections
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
 * Removes protection from a range or sheet
 */
function removeProtection(sheetName, rangeNotation = null) {
  try {
    const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = spreadsheet.getSheetByName(sheetName);
    
    if (!sheet) {
      throw new Error('Sheet not found: ' + sheetName);
    }
    
    let removed = 0;
    
    if (rangeNotation) {
      // Remove range protection
      const range = sheet.getRange(rangeNotation);
      const protections = sheet.getProtections(SpreadsheetApp.ProtectionType.RANGE);
      
      protections.forEach(protection => {
        if (protection.getRange().getA1Notation() === rangeNotation) {
          protection.remove();
          removed++;
        }
      });
    } else {
      // Remove sheet protection
      const protections = sheet.getProtections(SpreadsheetApp.ProtectionType.SHEET);
      protections.forEach(protection => {
        protection.remove();
        removed++;
      });
    }
    
    // Log removal action
    logProtectionAction({
      action: rangeNotation ? 'REMOVE_RANGE_PROTECTION' : 'REMOVE_SHEET_PROTECTION',
      sheet: sheetName,
      range: rangeNotation || 'Entire Sheet',
      user: Session.getActiveUser().getEmail(),
      timestamp: new Date()
    });
    
    return {
      success: true,
      removed: removed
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
 * Checks if a range is protected
 */
function isRangeProtected(range) {
  try {
    const sheet = range.getSheet();
    const rangeNotation = range.getA1Notation();
    
    // Check sheet protection
    const sheetProtections = sheet.getProtections(SpreadsheetApp.ProtectionType.SHEET);
    if (sheetProtections.length > 0) {
      return true;
    }
    
    // Check range protections
    const rangeProtections = sheet.getProtections(SpreadsheetApp.ProtectionType.RANGE);
    for (const protection of rangeProtections) {
      const protectedRange = protection.getRange();
      if (rangesOverlap(range, protectedRange)) {
        return true;
      }
    }
    
    return false;
  } catch (error) {
    console.error('Error checking if range is protected:', error);
    return false;
  }
}

/**
 * Checks if ranges overlap
 */
function rangesOverlap(range1, range2) {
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
 * Checks if user is authorized to edit a protected range
 */
function isAuthorizedEditor(range, userEmail) {
  try {
    const sheet = range.getSheet();
    
    // Check sheet protection
    const sheetProtections = sheet.getProtections(SpreadsheetApp.ProtectionType.SHEET);
    for (const protection of sheetProtections) {
      const editors = protection.getEditors().map(editor => editor.getEmail());
      if (!editors.includes(userEmail)) {
        return false;
      }
    }
    
    // Check range protections
    const rangeProtections = sheet.getProtections(SpreadsheetApp.ProtectionType.RANGE);
    for (const protection of rangeProtections) {
      const protectedRange = protection.getRange();
      if (rangesOverlap(range, protectedRange)) {
        const editors = protection.getEditors().map(editor => editor.getEmail());
        if (!editors.includes(userEmail)) {
          return false;
        }
      }
    }
    
    return true;
  } catch (error) {
    console.error('Error checking if user is authorized editor:', error);
    return true; // Default to allowing if error
  }
}

/**
 * Checks if a sheet should be audited
 */
function shouldAuditSheet(sheetName) {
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
function logChange(changeData) {
  try {
    const auditSheet = getOrCreateAuditSheet();
    
    const row = [
      changeData.timestamp,
      changeData.user,
      changeData.sheet,
      changeData.range,
      changeData.oldValue,
      changeData.newValue,
      changeData.isProtectedRange ? 'Yes' : 'No',
      'EDIT'
    ];
    
    auditSheet.appendRow(row);
    
    // Trim old entries if needed
    trimAuditLog(auditSheet);
    
  } catch (error) {
    console.error('Error logging change:', error);
  }
}

/**
 * Logs a protection action
 */
function logProtectionAction(actionData) {
  try {
    const auditSheet = getOrCreateAuditSheet();
    
    const row = [
      actionData.timestamp,
      actionData.user,
      actionData.sheet,
      actionData.range || '',
      actionData.description || '',
      (actionData.editors || []).join(', '),
      'No',
      actionData.action
    ];
    
    auditSheet.appendRow(row);
    
    // Trim old entries if needed
    trimAuditLog(auditSheet);
    
  } catch (error) {
    console.error('Error logging protection action:', error);
  }
}

/**
 * Gets or creates the audit log sheet
 */
function getOrCreateAuditSheet() {
  try {
    const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
    let auditSheet = spreadsheet.getSheetByName(AUDIT_SHEET_NAME);
    
    if (!auditSheet) {
      auditSheet = spreadsheet.insertSheet(AUDIT_SHEET_NAME);
      
      // Set up headers
      const headers = [
        'Timestamp', 'User', 'Sheet', 'Range', 'Old Value', 'New Value', 
        'Protected Range', 'Action Type'
      ];
      
      auditSheet.getRange(1, 1, 1, headers.length).setValues([headers]);
      auditSheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');
      auditSheet.getRange(1, 1, 1, headers.length).setBackground('#4285f4');
      auditSheet.getRange(1, 1, 1, headers.length).setFontColor('white');
      
      // Hide the sheet
      auditSheet.hideSheet();
      
      // Freeze header row
      auditSheet.setFrozenRows(1);
      
      // Auto-resize columns
      auditSheet.autoResizeColumns(1, headers.length);
    }
    
    return auditSheet;
  } catch (error) {
    console.error('Error getting or creating audit sheet:', error);
    return null;
  }
}

/**
 * Trims the audit log to keep it within size limits
 */
function trimAuditLog(auditSheet) {
  try {
    const numRows = auditSheet.getLastRow();
    if (numRows > MAX_AUDIT_ENTRIES + 1) { // +1 for header row
      const rowsToDelete = numRows - MAX_AUDIT_ENTRIES;
      auditSheet.deleteRows(2, rowsToDelete); // Keep header row
    }
  } catch (error) {
    console.warn('Error trimming audit log:', error);
  }
}

/**
 * Gets audit log data
 */
function getAuditLogData(limit = 100) {
  try {
    const auditSheet = getOrCreateAuditSheet();
    
    if (!auditSheet || auditSheet.getLastRow() <= 1) {
      return {
        success: true,
        entries: []
      };
    }
    
    const dataRange = auditSheet.getDataRange();
    const values = dataRange.getValues();
    
    // Remove header row and limit results
    const entries = values.slice(1, limit + 1).map(row => ({
      timestamp: row[0],
      user: row[1],
      sheet: row[2],
      range: row[3],
      oldValue: row[4],
      newValue: row[5],
      isProtectedRange: row[6] === 'Yes',
      actionType: row[7]
    }));
    
    return {
      success: true,
      entries: entries.reverse() // Show most recent first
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
 * the person configuring SheetGuard reaches (install, trigger setup, settings),
 * never from the edit trigger.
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
 * Sends alert for unauthorized edit attempt
 */
function sendUnauthorizedEditAlert(alertData) {
  try {
    const settings = getUserSettings();
    if (!settings.emailAlerts) {
      return;
    }

    const recipient = getAlertRecipient_();
    if (!recipient) {
      console.warn('SheetGuard: no alert recipient configured; skipping unauthorized-edit email. Set one in Settings.');
      return;
    }

    const subject = `SheetGuard Alert: Unauthorized Edit Attempt`;

    const body = `
SheetGuard has detected an unauthorized edit attempt:

User: ${alertData.user}
Sheet: ${alertData.sheet}
Range: ${alertData.range}
Time: ${alertData.timestamp.toLocaleString()}

This edit was made to a protected range. Please review your protection settings and audit log for more details.

--
This is an automated message from SheetGuard.
    `.trim();
    
    GmailApp.sendEmail(recipient, subject, body);

  } catch (error) {
    console.error('Error sending unauthorized edit alert:', error);
  }
}

/**
 * Exports audit log to a new sheet
 */
function exportAuditLog() {
  try {
    const auditData = getAuditLogData(5000); // Export up to 5000 entries
    if (!auditData.success) {
      throw new Error(auditData.error);
    }
    
    const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
    const exportSheetName = `SheetGuard Audit Export ${new Date().toLocaleDateString()}`;
    
    // Delete existing export sheet if it exists
    try {
      const existingSheet = spreadsheet.getSheetByName(exportSheetName);
      if (existingSheet) {
        spreadsheet.deleteSheet(existingSheet);
      }
    } catch (e) {
      // Sheet doesn't exist, continue
    }
    
    const exportSheet = spreadsheet.insertSheet(exportSheetName);
    
    // Set up headers
    const headers = [
      'Timestamp', 'User', 'Sheet', 'Range', 'Old Value', 'New Value', 
      'Protected Range', 'Action Type'
    ];
    
    exportSheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    exportSheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');
    exportSheet.getRange(1, 1, 1, headers.length).setBackground('#4285f4');
    exportSheet.getRange(1, 1, 1, headers.length).setFontColor('white');
    
    // Add data
    if (auditData.entries.length > 0) {
      const data = auditData.entries.map(entry => [
        entry.timestamp,
        entry.user,
        entry.sheet,
        entry.range,
        entry.oldValue,
        entry.newValue,
        entry.isProtectedRange ? 'Yes' : 'No',
        entry.actionType
      ]);
      
      exportSheet.getRange(2, 1, data.length, headers.length).setValues(data);
      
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
    exportSheet.autoResizeColumns(1, headers.length);
    
    // Freeze header row
    exportSheet.setFrozenRows(1);
    
    return {
      success: true,
      sheet: exportSheet,
      entriesExported: auditData.entries.length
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
const COMPLIANCE_SCHEDULE_KEY = 'sheetguard_compliance_schedule';
const COMPLIANCE_HANDLER = 'complianceExportTrigger';

/**
 * Builds the compliance report sheet.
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
    } else {
      sheet.clear();
    }

    const generatedAt = Utilities.formatDate(new Date(), userTimeZone_(), 'yyyy-MM-dd HH:mm:ss');
    const protectedEdits = entries.filter(function(e) { return e.actionType === 'EDIT' && e.isProtectedRange; }).length;

    const rows = [];
    rows.push(['SheetGuard compliance report', '', '', '', '', '']);
    rows.push(['Generated', generatedAt, '', '', '', '']);
    rows.push(['Time zone', userTimeZone_(), '', '', '', '']);
    rows.push(['Total protections', protectionData.protections.length, '', '', '', '']);
    rows.push(['Audit entries reviewed', entries.length, '', '', '', '']);
    rows.push(['Edits inside protected ranges', protectedEdits, '', '', '', '']);
    rows.push(['', '', '', '', '', '']);
    rows.push(['Type', 'Sheet', 'Range', 'Description', 'Editors', 'Warning only']);

    protectionData.protections.forEach(function(protection) {
      rows.push([
        protection.type,
        protection.sheet,
        protection.range,
        protection.description || '',
        (protection.editors || []).join(', '),
        protection.isWarningOnly ? 'Yes' : 'No'
      ]);
    });

    // One batched write for the whole report.
    sheet.getRange(1, 1, rows.length, 6).setValues(rows);
    sheet.getRange(1, 1, 1, 6).setFontWeight('bold').setBackground('#4285f4').setFontColor('white');
    sheet.getRange(8, 1, 1, 6).setFontWeight('bold').setBackground('#e8f0fe');
    sheet.setFrozenRows(8);
    sheet.autoResizeColumns(1, 6);

    return {
      success: true,
      sheetName: COMPLIANCE_SHEET_NAME,
      protectionCount: protectionData.protections.length,
      auditEntries: entries.length,
      protectedEdits: protectedEdits,
      generatedAt: generatedAt
    };

  } catch (error) {
    console.error('Error exporting compliance report:', error);
    return { success: false, error: error.message };
  }
}

/**
 * Reads the compliance export schedule for this document.
 * @return {Object} {enabled, frequency, hour}
 */
function getComplianceSchedule() {
  const defaults = { enabled: false, frequency: 'weekly', hour: 8, emailReport: true };

  try {
    const raw = PropertiesService.getDocumentProperties().getProperty(COMPLIANCE_SCHEDULE_KEY);
    if (!raw) return defaults;

    const stored = JSON.parse(raw);
    return {
      enabled: stored.enabled === true,
      frequency: ['daily', 'weekly', 'monthly'].indexOf(stored.frequency) !== -1 ? stored.frequency : 'weekly',
      hour: normaliseHour_(stored.hour),
      emailReport: stored.emailReport !== false
    };
  } catch (error) {
    console.error('Error reading compliance schedule:', error);
    return defaults;
  }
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
 * Turns the scheduled compliance export on or off. Exactly one trigger for the
 * handler exists at a time.
 * @param {Object} config - {enabled, frequency, hour, emailReport}
 * @return {Object} Result object
 */
function scheduleComplianceExport(config) {
  try {
    const options = config || {};
    const enabled = options.enabled === true;
    const frequency = ['daily', 'weekly', 'monthly'].indexOf(options.frequency) !== -1 ? options.frequency : 'weekly';
    const hour = normaliseHour_(options.hour);

    ScriptApp.getProjectTriggers().forEach(function(trigger) {
      if (trigger.getHandlerFunction() === COMPLIANCE_HANDLER) {
        ScriptApp.deleteTrigger(trigger);
      }
    });

    if (enabled) {
      if (frequency === 'daily') {
        ScriptApp.newTrigger(COMPLIANCE_HANDLER).timeBased().everyDays(1).atHour(hour).create();
      } else if (frequency === 'monthly') {
        ScriptApp.newTrigger(COMPLIANCE_HANDLER).timeBased().onMonthDay(1).atHour(hour).create();
      } else {
        ScriptApp.newTrigger(COMPLIANCE_HANDLER).timeBased().everyWeeks(1).onWeekDay(ScriptApp.WeekDay.MONDAY).atHour(hour).create();
      }
    }

    PropertiesService.getDocumentProperties().setProperty(
      COMPLIANCE_SCHEDULE_KEY,
      JSON.stringify({ enabled: enabled, frequency: frequency, hour: hour, emailReport: options.emailReport !== false })
    );

    // The person configuring the schedule is the owner/admin, so record them as
    // the report recipient while we are outside the edit trigger.
    seedAlertRecipient_();

    return {
      success: true,
      enabled: enabled,
      message: enabled
        ? `Compliance export scheduled ${frequency} at ${hour}:00 in this spreadsheet's time zone.`
        : 'Scheduled compliance export turned off.'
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
function complianceExportTrigger() {
  try {
    const schedule = getComplianceSchedule();
    if (!schedule.enabled) return;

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
      `Generated: ${report.generatedAt}`,
      `Protections in place: ${report.protectionCount}`,
      `Audit entries reviewed: ${report.auditEntries}`,
      `Edits inside protected ranges: ${report.protectedEdits}`,
      '',
      `The full inventory is in the "${report.sheetName}" sheet of this spreadsheet.`,
      '',
      '--',
      'This is an automated message from SheetGuard.'
    ].join('\n');

    GmailApp.sendEmail(recipient, 'SheetGuard compliance export', body);

  } catch (error) {
    console.error('Error in scheduled compliance export:', error);
  }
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
      const defaultSettings = {
        emailAlerts: true,
        // Where unauthorized-edit alerts are sent. Blank falls back to the
        // spreadsheet owner. It must never be the editor who triggered the alert.
        alertEmail: '',
        auditAllSheets: false,
        auditedSheets: [],
        maxAuditEntries: MAX_AUDIT_ENTRIES,
        autoTrimAudit: true,
        warningOnlyMode: false
      };
      
      // Save default settings
      properties.setProperty('sheetguard_user_settings', JSON.stringify(defaultSettings));
      return defaultSettings;
    }
    
    return JSON.parse(settingsStr);
  } catch (error) {
    console.error('Error getting user settings:', error);
    return {
      emailAlerts: true,
      alertEmail: '',
      auditAllSheets: false,
      auditedSheets: [],
      maxAuditEntries: MAX_AUDIT_ENTRIES,
      autoTrimAudit: true,
      warningOnlyMode: false
    };
  }
}

/**
 * Updates user settings
 */
function updateUserSettings(newSettings) {
  try {
    const properties = PropertiesService.getDocumentProperties();
    const currentSettings = getUserSettings();

    if (newSettings && newSettings.alertEmail !== undefined) {
      const email = String(newSettings.alertEmail).trim();
      if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
        return { success: false, error: 'Alert email is not a valid email address.' };
      }
      newSettings = { ...newSettings, alertEmail: email };
    }

    // Merge settings
    const updatedSettings = { ...currentSettings, ...newSettings };

    properties.setProperty('sheetguard_user_settings', JSON.stringify(updatedSettings));
    
    return { success: true, settings: updatedSettings };
  } catch (error) {
    console.error('Error updating user settings:', error);
    return { success: false, error: error.message };
  }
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
    
    const auditData = getAuditLogData(1000);
    const auditEntries = auditData.success ? auditData.entries : [];
    
    const stats = {
      totalProtections: protectionData.protections.length,
      sheetProtections: protectionData.protections.filter(p => p.type === 'SHEET').length,
      rangeProtections: protectionData.protections.filter(p => p.type === 'RANGE').length,
      totalEdits: auditEntries.filter(e => e.actionType === 'EDIT').length,
      protectedEdits: auditEntries.filter(e => e.actionType === 'EDIT' && e.isProtectedRange).length,
      unauthorizedAttempts: auditEntries.filter(e => e.actionType === 'EDIT' && e.isProtectedRange).length,
      mostActiveSheet: null,
      mostActiveUser: null
    };
    
    // Calculate most active sheet and user
    const sheetCounts = {};
    const userCounts = {};
    
    auditEntries.forEach(entry => {
      if (entry.actionType === 'EDIT') {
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
    
    return sheets
      .filter(sheet => !sheet.getName().startsWith('_SheetGuard_'))
      .map(sheet => ({
        name: sheet.getName(),
        index: sheet.getIndex(),
        isActive: sheet === spreadsheet.getActiveSheet()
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
  try {
    const range = SpreadsheetApp.getActiveRange();
    if (!range) {
      SpreadsheetApp.getUi().alert(
        'No Range Selected',
        'Please select a range to protect first.',
        SpreadsheetApp.getUi().ButtonSet.OK
      );
      return;
    }
    
    const response = SpreadsheetApp.getUi().prompt(
      'Quick Protect Range',
      `Protect range ${range.getA1Notation()}?\n\nEnter description (optional):`,
      SpreadsheetApp.getUi().ButtonSet.OK_CANCEL
    );
    
    if (response.getSelectedButton() === SpreadsheetApp.getUi().Button.OK) {
      const description = response.getResponseText() || `Protected range ${range.getA1Notation()}`;
      const result = protectRange(range.getA1Notation(), description);
      
      if (result.success) {
        SpreadsheetApp.getUi().alert(
          'Range Protected',
          `Range ${range.getA1Notation()} has been successfully protected.`,
          SpreadsheetApp.getUi().ButtonSet.OK
        );
      } else {
        throw new Error(result.error);
      }
    }
  } catch (error) {
    SpreadsheetApp.getUi().alert('Error', 'Failed to protect range: ' + error.message, SpreadsheetApp.getUi().ButtonSet.OK);
  }
}

function viewAuditLog() {
  try {
    const auditSheet = getOrCreateAuditSheet();
    auditSheet.showSheet();
    SpreadsheetApp.setActiveSheet(auditSheet);
    
    SpreadsheetApp.getUi().alert(
      'Audit Log',
      'The audit log sheet is now visible and active. You can review all recorded changes and protection actions.',
      SpreadsheetApp.getUi().ButtonSet.OK
    );
  } catch (error) {
    SpreadsheetApp.getUi().alert('Error', 'Failed to open audit log: ' + error.message, SpreadsheetApp.getUi().ButtonSet.OK);
  }
}

function exportAuditReport() {
  try {
    const result = exportAuditLog();
    if (result.success) {
      SpreadsheetApp.getUi().alert(
        'Audit Export Complete',
        `Audit log exported successfully!\n\n` +
        `Entries exported: ${result.entriesExported}\n` +
        `Sheet: "${result.sheet.getName()}"\n\n` +
        `The export sheet contains all audit entries with formatting for easy review.`,
        SpreadsheetApp.getUi().ButtonSet.OK
      );
    } else {
      throw new Error(result.error);
    }
  } catch (error) {
    SpreadsheetApp.getUi().alert('Error', 'Failed to export audit report: ' + error.message, SpreadsheetApp.getUi().ButtonSet.OK);
  }
}

function openPermissionManager() {
  SpreadsheetApp.getUi().alert(
    'Permission Manager',
    'Use the Protection Manager sidebar to view and manage all permissions for protected ranges and sheets.',
    SpreadsheetApp.getUi().ButtonSet.OK
  );
  openProtectionManager();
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
    SpreadsheetApp.getUi().alert('Error opening settings. Please try again.');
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
    '• Granular range and sheet protection\n' +
    '• Comprehensive change auditing\n' +
    '• Permission management and controls\n' +
    '• Unauthorized access alerts\n' +
    '• Detailed audit trail exports\n' +
    '• Real-time protection monitoring',
    ui.ButtonSet.OK
  );
}

/**
 * Include external HTML files
 */
function include(filename) {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}

/**
 * Gets version information
 */
function getVersion() {
  return {
    version: SHEETGUARD_VERSION,
    name: 'SheetGuard',
    author: 'Isreal Oyarinde'
  };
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

    return {
      success: true,
      sheetName: sheet.getName(),
      a1: range.getA1Notation(),
      rows: range.getNumRows(),
      columns: range.getNumColumns(),
      message: 'Using ' + range.getA1Notation() + ' on "' + sheet.getName() + '".'
    };

  } catch (error) {
    return { success: false, message: error.message || error.toString() };
  }
}
