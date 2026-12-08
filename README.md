# SheetGuard

**Author:** [Isreal Oyarinde](https://github.com/Primus-Izzy)

## 1. Summary

SheetGuard is a Google Sheets add-on designed to enhance data security and integrity by providing advanced protection and auditing capabilities. It allows users to protect specific ranges or entire sheets, manage editor permissions, and track changes made to protected areas. This tool is essential for collaborative environments where data accuracy and access control are paramount.

## 2. Core Features

*   **Granular Protection:**
    *   Protect specific cells, ranges, or entire sheets from unauthorized edits.
    *   Define who can edit protected areas (e.g., only certain users, or no one).
*   **Change Auditor:**
    *   Automatically log all changes made to protected ranges, including the user, timestamp, old value, and new value.
    *   Maintain a detailed audit trail for compliance and accountability.
*   **Permission Manager:**
    *   Easily view and manage editors for protected ranges and sheets.
    *   Add or remove users from protected areas.
*   **Bulk Protection by Pattern:**
    *   Protect every sheet whose name matches a pattern (contains, starts with, ends with, is exactly, or a regular expression), or every column whose header matches a pattern across those sheets.
    *   "Preview Matches" lists exactly what would be protected first, and applying it asks for a YES/NO confirmation naming the sheets and row counts before anything changes.
    *   Column protection can cover the data rows only or include the header row.
*   **Alerts for Unauthorized Access:**
    *   Receive email notifications if unauthorized attempts are made to edit protected areas. Alerts are sent to the configured owner/admin address, never to the person who made the edit.
*   **Compliance Export:**
    *   Writes a `_SheetGuard_Compliance` sheet with a point-in-time inventory of every protection (type, sheet, range, description, editors, warning-only) plus a summary of recent audit activity.
    *   Can run on a schedule (daily, weekly on Mondays, or monthly on the 1st) at an hour you choose, interpreted in this spreadsheet's time zone, and email the summary to the configured owner address.

## 3. Technical Stack

*   **Backend:** Google Apps Script, leveraging `SpreadsheetApp.Protection` class for protection and `onEdit` triggers for auditing.
*   **Frontend:** A sidebar built with HTML Service for configuring protection rules and viewing audit logs.
*   **Data Storage:** Audit logs will be stored in a hidden sheet within the spreadsheet. Protection configurations will be stored in `PropertiesService`.

## 4. Implementation Roadmap

### Phase 1: Basic Range Protection (MVP)
*   Implement the core functionality of protecting specific ranges or entire sheets.
*   Create a simple sidebar UI for applying and removing protection.

### Phase 2: Change Auditor
*   Add an `onEdit` trigger to log changes made to protected ranges.
*   Display the audit log in a readable format.

### Phase 3: Permission Manager
*   Develop a UI to easily manage editors for protected areas.

### Phase 4: Alerts & Advanced Auditing
*   Implement email alerts for unauthorized access attempts.
*   Explore more advanced auditing features, such as tracking changes to formulas or formatting.

## 5. Market and Competition

*   **Target Audience:** Teams collaborating on sensitive data, financial analysts, project managers, and anyone concerned with data integrity.
*   **Key Competitors:** Google Sheets has built-in protection features, but SheetGuard enhances them with advanced auditing and management capabilities. Some third-party add-ons offer limited aspects.
*   **Competitive Advantage:**
    *   **Enhanced Security:** Provides a robust layer of protection for critical data.
    *   **Accountability:** Detailed audit trails ensure transparency.
    *   **Integration:** Seamlessly integrated with Google Sheets.

## 6. Go-To-Market Strategy

*   **Positioning:** "Your data's guardian, ensuring integrity and security."
*   **Distribution:** Publish on the Google Workspace Marketplace.
*   **Content:** Create tutorials on data security best practices in Google Sheets and how SheetGuard can help prevent data corruption.

## 7. Technical Feasibility and Quotas

*   The application is technically feasible using Google Apps Script.
*   **Quotas to consider:**
    *   **Script runtime:** Processing a very large number of changes for auditing could be slow.
*   **Important Considerations:**
    *   The add-on will handle sensitive data, so security and privacy considerations are paramount.
    *   The user interface should be designed to be as clear and simple as possible.
