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
    ui.createMenu('SheetGuard')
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
 * Sends alert for unauthorized edit attempt
 */
function sendUnauthorizedEditAlert(alertData) {
  try {
    const settings = getUserSettings();
    if (!settings.emailAlerts) {
      return;
    }
    
    const userEmail = Session.getActiveUser().getEmail();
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
    
    GmailApp.sendEmail(userEmail, subject, body);
    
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