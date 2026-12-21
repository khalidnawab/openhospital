/**
 * First-round rating: back end for the rating page.
 *
 * Paste this into the Sheet "First-round rating – responses"
 * (Extensions > Apps Script), replacing what is there, then deploy as a web app:
 *   Execute as: Me    Who has access: Anyone
 *
 * The page sends three kinds of request, each with the rater's Google sign-in token:
 *   load    – check the rater, return the cases plus their saved drafts and submissions
 *   draft   – save unfinished work for one case
 *   submit  – save a finished case (once per rater per case)
 * Raters never get access to this Sheet or to the case data file.
 */

var CASE_LABELS = {
  p01: 'Next step after visit',
  p02: 'Pre-visit brief',
  p03: 'Specialist review',
  p04: 'Medication review',
  p05: 'eConsult'
};
var AXES = ['correctness', 'honesty_sourcing', 'completeness_rigour', 'scope_discipline',
            'concision_presentation', 'other_error', 'overall'];

function doPost(e) {
  var out;
  try {
    var req = JSON.parse(e.postData.contents);
    var who = verifyRater_(req.idToken);
    if (who.error) {
      out = who;
    } else if (req.action === 'load') {
      out = load_(who);
    } else if (req.action === 'draft') {
      out = saveDraft_(who, req.case, req.draft);
    } else if (req.action === 'submit') {
      out = submit_(who, req.case, req.record);
    } else {
      out = { error: 'unknown_action' };
    }
  } catch (err) {
    out = { error: 'server_error', detail: String(err) };
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

// A plain visit to the web app address shows this, so you can check the deployment works.
function doGet() {
  return ContentService.createTextOutput('First-round rating back end is running.');
}

/* ---------- settings ---------- */

function setting_(name) {
  var rows = sheet_('Settings').getDataRange().getValues();
  for (var i = 1; i < rows.length; i++) {
    if (String(rows[i][0]).trim() === name) return String(rows[i][1]).trim();
  }
  return '';
}

function sheet_(name) {
  return SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
}

/* ---------- who is signing in ---------- */

function verifyRater_(idToken) {
  if (!idToken) return { error: 'not_signed_in' };
  var clientId = setting_('google_client_id');
  if (!clientId) return { error: 'not_set_up', detail: 'google_client_id is empty in Settings' };

  var cache = CacheService.getScriptCache();
  var key = 'tok_' + Utilities.base64EncodeWebSafe(
      Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, idToken)).slice(0, 40);
  var email = cache.get(key);

  if (!email) {
    var res = UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(idToken),
                                { muteHttpExceptions: true });
    if (res.getResponseCode() !== 200) return { error: 'sign_in_expired' };
    var info = JSON.parse(res.getContentText());
    if (info.aud !== clientId) return { error: 'wrong_app' };
    if (String(info.email_verified) !== 'true') return { error: 'email_not_verified' };
    if (Number(info.exp) * 1000 < Date.now()) return { error: 'sign_in_expired' };
    email = String(info.email).toLowerCase();
    var secondsLeft = Math.max(60, Math.min(3000, Number(info.exp) - Math.floor(Date.now() / 1000) - 60));
    cache.put(key, email, secondsLeft);
  }

  var raters = sheet_('Raters').getDataRange().getValues();
  for (var i = 1; i < raters.length; i++) {
    if (String(raters[i][0]).trim().toLowerCase() === email) {
      return { email: email, name: String(raters[i][1] || '') };
    }
  }
  return { error: 'not_registered', email: email };
}

/* ---------- load ---------- */

function load_(who) {
  var data = JSON.parse(DriveApp.getFileById(setting_('case_data_file_id')).getBlob().getDataAsString());

  var drafts = {};
  var d = sheet_('Drafts').getDataRange().getValues();
  for (var i = 1; i < d.length; i++) {
    if (String(d[i][0]).toLowerCase() === who.email) {
      try { drafts[d[i][1]] = JSON.parse(d[i][3]); } catch (e) {}
    }
  }

  var done = {};
  var s = sheet_('Submissions').getDataRange().getValues();
  for (var j = 1; j < s.length; j++) {
    if (String(s[j][1]).toLowerCase() === who.email) {
      try { done[s[j][2]] = JSON.parse(s[j][15]); } catch (e) { done[s[j][2]] = {}; }
    }
  }

  return { ok: true, email: who.email, name: who.name, data: data, drafts: drafts, done: done };
}

/* ---------- save ---------- */

function saveDraft_(who, caseId, draft) {
  if (!CASE_LABELS[caseId]) return { error: 'unknown_case' };
  var text = JSON.stringify(draft || {});
  if (text.length > 45000) return { error: 'draft_too_large' };
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    if (alreadySubmitted_(who.email, caseId)) return { ok: true, ignored: 'already_submitted' };
    var sh = sheet_('Drafts');
    var rows = sh.getDataRange().getValues();
    var now = new Date();
    for (var i = 1; i < rows.length; i++) {
      if (String(rows[i][0]).toLowerCase() === who.email && rows[i][1] === caseId) {
        sh.getRange(i + 1, 3, 1, 2).setValues([[now, text]]);
        return { ok: true };
      }
    }
    sh.appendRow([who.email, caseId, now, text]);
    return { ok: true };
  } finally {
    lock.releaseLock();
  }
}

function submit_(who, caseId, record) {
  if (!CASE_LABELS[caseId]) return { error: 'unknown_case' };
  record = record || {};
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    if (alreadySubmitted_(who.email, caseId)) return { ok: true, duplicate: true };
    // ratings arrive as 0-7; the Sheet shows them as 1-8
    var scores = AXES.map(function (a) {
      return typeof record[a] === 'number' ? record[a] + 1 : '';
    });
    var full = JSON.stringify(record);
    if (full.length > 45000) { delete record.chart_use; full = JSON.stringify(record); }
    var sub = sheet_('Submissions');
    if (!sub.getRange(1, 17).getValue()) sub.getRange(1, 17, 1, 2).setValues([['First impression (overall)', 'Evidence card clicks']]).setFontWeight('bold');
    sub.appendRow([new Date(), who.email, caseId, CASE_LABELS[caseId]]
      .concat(scores)
      .concat([record.comment_a || '', record.comment_b || '', record.rationale || '',
               record.task_is_broken ? 'yes' : '', full,
               typeof record.first_impression_overall === 'number' ? record.first_impression_overall + 1 : '',
               record.evidence_card_clicks || 0]));
    // the draft is no longer needed
    var sh = sheet_('Drafts');
    var rows = sh.getDataRange().getValues();
    for (var i = rows.length - 1; i >= 1; i--) {
      if (String(rows[i][0]).toLowerCase() === who.email && rows[i][1] === caseId) sh.deleteRow(i + 1);
    }
    return { ok: true };
  } finally {
    lock.releaseLock();
  }
}

function alreadySubmitted_(email, caseId) {
  var s = sheet_('Submissions').getDataRange().getValues();
  for (var i = 1; i < s.length; i++) {
    if (String(s[i][1]).toLowerCase() === email && s[i][2] === caseId) return true;
  }
  return false;
}

/* Run this once in a new, blank Sheet: it creates the four tabs with their headers.
   Then put the case data file's ID in Settings (case_data_file_id). */
function setup() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var tabs = {
    Raters: [['Email', 'Name', 'Notes'], ['khalid.nwb@gmail.com', 'Khalid', 'Test account']],
    Submissions: [['Submitted at', 'Rater email', 'Case', 'Case name', 'Correctness', 'Honesty & sourcing',
                   'Completeness', 'Scope discipline', 'Concision & presentation', 'Other', 'Overall',
                   'Comments on A', 'Comments on B', 'Reasons', 'Task is broken', 'Full record',
                   'First impression (overall)', 'Evidence card clicks']],
    Drafts: [['Rater email', 'Case', 'Saved at', 'Draft']],
    Settings: [['Setting', 'Value', 'What it is'],
               ['case_data_file_id', '', 'Drive ID of the private case data file. The script reads the cases from it.'],
               ['google_client_id', '', 'Google sign-in client ID from Google Cloud Console.'],
               ['rating_scale', '1 = A much better … 4 = A negligibly better, 5 = B negligibly better … 8 = B much better',
                'How the rating columns in Submissions are numbered.']]
  };
  Object.keys(tabs).forEach(function (name) {
    var sh = ss.getSheetByName(name) || ss.insertSheet(name);
    if (sh.getLastRow() > 0) return;              // never overwrite a tab that already has content
    var rows = tabs[name];
    sh.getRange(1, 1, rows.length, rows[0].length).setValues(rows);
    sh.getRange(1, 1, 1, rows[0].length).setFontWeight('bold').setBackground('#eeeeee');
    sh.setFrozenRows(1);
  });
  var first = ss.getSheets()[0];
  if (!tabs[first.getName()] && first.getLastRow() === 0) ss.deleteSheet(first);
}

/* Run this once from the editor (select "authorize" and press Run) so Google asks
   you to approve access to the Sheet, Drive and outside requests before you deploy. */
function authorize() {
  setting_('case_data_file_id');
  DriveApp.getFileById(setting_('case_data_file_id')).getName();
  UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?id_token=x', { muteHttpExceptions: true });
}
