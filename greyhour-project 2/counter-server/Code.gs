/**
 * Greyhour - anonymous block counter (a Google Apps Script web app).
 *
 * The extension sends one small message now and then:   {"count": 12}
 * This script adds that number to today's row of the "Daily" sheet in the spreadsheet it
 * lives in, and emails you a short summary each morning.
 *
 * It receives nothing else: no sites, no URLs, no names, no IDs. (Apps Script does not
 * give a script the sender's IP address either.) Setup steps are in SETUP.md.
 */

// The most one message may add. The extension never sends more than 1000 at a time.
var MAX_PER_MESSAGE = 1000;

// The sheet (tab) the numbers go in.
var SHEET_NAME = "Daily";

// Where the morning email goes. Leave it empty to use the Google account that owns this script.
var NOTIFY_EMAIL = "";


/* ---------- The web app ---------- */

// The extension POSTs here.
function doPost(e) {
  var count;
  try {
    count = parseCount(e && e.postData && e.postData.contents);
  } catch (err) {
    return reply({ ok: false, error: "bad request" });
  }

  // Two messages can arrive at the same moment: take turns so no count is lost.
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
  } catch (err) {
    return reply({ ok: false, error: "busy" });
  }
  try {
    addCount(getSheet(), count, new Date(), Session.getScriptTimeZone());
  } catch (err) {
    console.error(err);
    return reply({ ok: false, error: "server error" });
  } finally {
    lock.releaseLock();
  }
  return reply({ ok: true });
}

// Opening the web app's address in a browser shows this, so you can check it is deployed.
function doGet() {
  return reply({ ok: true, service: "focus-mode-counter" });
}

function reply(object) {
  return ContentService.createTextOutput(JSON.stringify(object)).setMimeType(ContentService.MimeType.JSON);
}


/* ---------- Checking the message ---------- */

// The body must be exactly {"count": <whole number from 1 to MAX_PER_MESSAGE>}. Anything else is refused.
function parseCount(text) {
  if (typeof text !== "string" || text.length > 200) throw new Error("bad body");
  var body = JSON.parse(text);
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("bad body");
  var keys = Object.keys(body);
  if (keys.length !== 1 || keys[0] !== "count") throw new Error("unexpected fields");
  var n = body.count;
  if (typeof n !== "number" || !isFinite(n) || Math.floor(n) !== n || n < 1 || n > MAX_PER_MESSAGE) {
    throw new Error("bad count");
  }
  return n;
}


/* ---------- The sheet ---------- */

function getSheet() {
  var id = PropertiesService.getScriptProperties().getProperty("SHEET_ID");
  if (!id) throw new Error("Run setup() once first (see SETUP.md).");
  return SpreadsheetApp.openById(id).getSheetByName(SHEET_NAME);
}

// A "Date" cell may come back as a real date or as text, depending on the sheet's format.
function dayText(value, timeZone) {
  if (Object.prototype.toString.call(value) === "[object Date]") {
    return Utilities.formatDate(value, timeZone, "yyyy-MM-dd");
  }
  return String(value);
}

// Adds `count` to today's row (the last row), or starts a new row for a new day.
// Columns: Date | Blocked | Messages
function addCount(sheet, count, now, timeZone) {
  var today = Utilities.formatDate(now, timeZone, "yyyy-MM-dd");
  var last = sheet.getLastRow();
  if (last >= 2) {
    var row = sheet.getRange(last, 1, 1, 3).getValues()[0];
    if (dayText(row[0], timeZone) === today) {
      sheet.getRange(last, 2, 1, 2).setValues([[Number(row[1]) + count, Number(row[2]) + 1]]);
      return;
    }
  }
  sheet.appendRow([today, count, 1]);
}


/* ---------- Run once: setup() ---------- */

// Run this once from the editor (see SETUP.md). It remembers which spreadsheet to write to,
// prepares the "Daily" sheet and sets up the morning email.
function setup() {
  var spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  PropertiesService.getScriptProperties().setProperty("SHEET_ID", spreadsheet.getId());

  var sheet = spreadsheet.getSheetByName(SHEET_NAME) || spreadsheet.insertSheet(SHEET_NAME);
  sheet.getRange("A:A").setNumberFormat("@"); // keep dates as plain text
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, 3).setValues([["Date", "Blocked", "Messages"]]);
    sheet.setFrozenRows(1);
  }
  sheet.getRange("E1").setValue("Total blocked");
  sheet.getRange("F1").setFormula("=SUM(B2:B)");

  ScriptApp.getProjectTriggers().forEach(function (trigger) {
    if (trigger.getHandlerFunction() === "dailyDigest") ScriptApp.deleteTrigger(trigger);
  });
  ScriptApp.newTrigger("dailyDigest").timeBased().everyDays(1).atHour(8).create();

  Logger.log("Done. Sheet '" + SHEET_NAME + "' is ready and the morning email is set up. Now deploy the web app (SETUP.md, step 4).");
}


/* ---------- The morning email ---------- */

// Runs every morning (set up by setup()). Sends nothing on days when nothing was blocked.
function dailyDigest() {
  var timeZone = Session.getScriptTimeZone();
  var sheet = getSheet();
  var rows = sheet.getLastRow() < 2 ? [] : sheet.getRange(2, 1, sheet.getLastRow() - 1, 3).getValues();
  var yesterday = dayText(new Date(Date.now() - 24 * 60 * 60 * 1000), timeZone);
  var numbers = digestNumbers(rows, yesterday, timeZone);
  if (!numbers.yesterday) return;

  var link = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty("SHEET_ID")).getUrl();
  var body = [
    "Greyhour - anonymous counter",
    "",
    "Yesterday (" + yesterday + "): " + numbers.yesterday + " distractions blocked",
    "Last 7 days: " + numbers.week,
    "All time: " + numbers.total,
    "",
    "Sheet: " + link
  ].join("\n");
  MailApp.sendEmail(NOTIFY_EMAIL || Session.getEffectiveUser().getEmail(),
    "Greyhour: " + numbers.yesterday + " distractions blocked yesterday", body);
}

// rows: [[date, blocked, messages], ...]; yesterday: "yyyy-MM-dd".
function digestNumbers(rows, yesterday, timeZone) {
  var parts = yesterday.split("-");
  var start = new Date(Date.UTC(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]) - 6));
  var weekStart = start.toISOString().slice(0, 10); // six days before yesterday
  var out = { yesterday: 0, week: 0, total: 0 };
  rows.forEach(function (row) {
    var day = dayText(row[0], timeZone);
    var n = Number(row[1]) || 0;
    out.total += n;
    if (day === yesterday) out.yesterday += n;
    if (day >= weekStart && day <= yesterday) out.week += n;
  });
  return out;
}
