/**
 * Weekly copy of the "GC Mobile - CC" sheet, run from Roy's Google account.
 *
 * Why: the sheet's owner left the company, so nobody can share it with the
 * Ballhead service account. A copy Roy owns can be shared, so once a week,
 * right after GC mobile refreshes the sheet, this script:
 *   1. copies the sheet into a folder that is shared with the bot,
 *   2. writes the new copy's id into the pointer sheet (A1 id, B1 copied at,
 *      C1 source last updated) that Ballhead reads (utils/cc_sheet_source.js),
 *   3. moves last week's copy to the trash (Drive empties trash after 30 days).
 *
 * How it knows the data was refreshed: it checks every hour. It copies only
 * when the source changed since the last copy, the last change is at least
 * SETTLE_MINUTES old (so a refresh that is still writing is not caught half
 * way), and the last copy is at least MIN_DAYS_BETWEEN_COPIES old. That works
 * whether GC mobile refreshes weekly or daily.
 *
 * Setup (once, signed into the Google account that can open the CC sheet):
 *   1. script.google.com > New project, paste this file, save.
 *   2. Run setup() and approve the permissions prompt.
 *   3. View > Logs (or Executions) shows the pointer sheet id. Put it in
 *      Ballhead's env as CC_SHEET_POINTER_ID and restart the bot.
 * Run setup() again any time: it reuses the folder and pointer sheet and
 * replaces the hourly trigger instead of adding a second one.
 */

var CONFIG = {
  SOURCE_ID: '1ZHFlhkrWe-xB22ZlV8P6dHHubfXBZgFvXevsZgP0DXk',
  BOT_ACCOUNT: 'ballhead@ballhead.iam.gserviceaccount.com',
  FOLDER_NAME: 'GC Mobile CC - weekly copy (Ballhead)',
  POINTER_NAME: 'GC Mobile CC - current copy pointer (Ballhead)',
  COPY_PREFIX: 'GC Mobile - CC (copy ',
  TIME_ZONE: 'America/Chicago',
  // Tuning knobs: change these if the copy lands too early or too late.
  MIN_DAYS_BETWEEN_COPIES: 6,
  SETTLE_MINUTES: 30,
};

var HANDLER = 'checkAndCopy';
var DAY_MS = 24 * 60 * 60 * 1000;

function setup() {
  var props = PropertiesService.getScriptProperties();
  var folder = getOrCreateFolder_(props);
  folder.addViewer(CONFIG.BOT_ACCOUNT);
  var pointerId = getOrCreatePointer_(props, folder);

  ScriptApp.getProjectTriggers()
    .filter(function (t) { return t.getHandlerFunction() === HANDLER; })
    .forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger(HANDLER).timeBased().everyHours(1).create();

  // Can the source be read and copied from this account at all?
  var source = DriveApp.getFileById(CONFIG.SOURCE_ID);
  Logger.log('Source: "%s", last updated %s', source.getName(), source.getLastUpdated());
  Logger.log('Pointer sheet id (set CC_SHEET_POINTER_ID to this): %s', pointerId);

  checkAndCopy();
}

function checkAndCopy() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(0)) {
    return;
  }
  try {
    copyIfRefreshed_(PropertiesService.getScriptProperties(), Date.now());
  } catch (err) {
    reportError_(err);
    throw err;
  } finally {
    lock.releaseLock();
  }
}

function copyIfRefreshed_(props, now) {
  var source = DriveApp.getFileById(CONFIG.SOURCE_ID);
  var sourceUpdated = source.getLastUpdated().getTime();
  var lastSourceUpdated = Number(props.getProperty('lastSourceUpdated') || 0);
  var lastCopyAt = Number(props.getProperty('lastCopyAt') || 0);

  if (sourceUpdated <= lastSourceUpdated) {
    return; // No new data since the last copy.
  }
  if (now - sourceUpdated < CONFIG.SETTLE_MINUTES * 60 * 1000) {
    return; // GC mobile may still be writing; try next hour.
  }
  if (lastCopyAt && now - lastCopyAt < CONFIG.MIN_DAYS_BETWEEN_COPIES * DAY_MS) {
    return; // Already copied this week.
  }

  var folder = DriveApp.getFolderById(props.getProperty('folderId'));
  var stamp = Utilities.formatDate(new Date(now), CONFIG.TIME_ZONE, 'yyyy-MM-dd');
  var copy = source.makeCopy(CONFIG.COPY_PREFIX + stamp + ')', folder);
  if (SpreadsheetApp.openById(copy.getId()).getSheets().length === 0) {
    copy.setTrashed(true);
    throw new Error('The new copy has no tabs; kept last week\'s copy.');
  }

  // Point the bot at the new copy before the old one goes away.
  var pointer = SpreadsheetApp.openById(props.getProperty('pointerId')).getSheets()[0];
  pointer.getRange('A1:C1').setValues([[
    copy.getId(),
    new Date(now).toISOString(),
    new Date(sourceUpdated).toISOString(),
  ]]);
  SpreadsheetApp.flush();

  var oldCopyId = props.getProperty('currentCopyId');
  props.setProperties({
    currentCopyId: copy.getId(),
    lastSourceUpdated: String(sourceUpdated),
    lastCopyAt: String(now),
  });
  props.deleteProperty('lastError');

  if (oldCopyId && oldCopyId !== copy.getId()) {
    try {
      DriveApp.getFileById(oldCopyId).setTrashed(true);
    } catch (err) {
      Logger.log('Could not trash the old copy %s: %s', oldCopyId, err);
    }
  }
  Logger.log('Copied "%s" (updated %s) to %s', source.getName(), new Date(sourceUpdated), copy.getId());
}

function getOrCreateFolder_(props) {
  var id = props.getProperty('folderId');
  if (id) {
    return DriveApp.getFolderById(id);
  }
  var folder = DriveApp.createFolder(CONFIG.FOLDER_NAME);
  props.setProperty('folderId', folder.getId());
  return folder;
}

function getOrCreatePointer_(props, folder) {
  var id = props.getProperty('pointerId');
  if (id) {
    return id;
  }
  var pointer = SpreadsheetApp.create(CONFIG.POINTER_NAME);
  DriveApp.getFileById(pointer.getId()).moveTo(folder);
  props.setProperty('pointerId', pointer.getId());
  return pointer.getId();
}

// Emails the script owner once per new error, not every hour it repeats.
function reportError_(err) {
  var props = PropertiesService.getScriptProperties();
  var message = String(err && err.message ? err.message : err);
  if (props.getProperty('lastError') === message) {
    return;
  }
  props.setProperty('lastError', message);
  MailApp.sendEmail(
    Session.getEffectiveUser().getEmail(),
    'CC sheet weekly copy failed',
    'The weekly copy of the GC Mobile - CC sheet failed, so Ballhead is still reading last week\'s copy.\n\n'
      + 'Error: ' + message + '\n\n'
      + 'Check script.google.com > this project > Executions.'
  );
}
