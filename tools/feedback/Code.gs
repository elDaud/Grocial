// Grocial feedback: a Google Apps Script web app that saves notes from the app's feedback form in your own Google
// Drive. The first note creates a private folder "Grocial feedback" with a spreadsheet (one row per note) and a
// "Screenshots" folder. Setup: tools/feedback/README.md in the Grocial repo.
// Anyone can send to this address, so sizes and daily counts are capped to keep your Drive from filling up.

var KINDS = { idea: "Idea", problem: "Problem", comment: "Comment" };
var MAX_TEXT = 1500;
var MAX_NAME = 30;
var MAX_IMAGES = 3; // per note
var MAX_IMAGE_BYTES = 1500000; // the app shrinks images to well under this
var NOTES_PER_DAY = 100;
var IMAGES_PER_DAY = 60;

// opening the address in a browser shows this, to check that it's running
function doGet() {
  return reply({ ok: true, about: "Grocial feedback is running." });
}

function doPost(e) {
  var note;
  try {
    note = readNote(JSON.parse(e.postData.contents));
  } catch (x) {
    note = null;
  }
  if (!note) return reply({ ok: false, error: "bad-note" });
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return reply({ ok: false, error: "busy" });
  try {
    if (!underDailyLimit(note.images.length)) return reply({ ok: false, error: "full-today" });
    var place = openPlace();
    var when = new Date();
    var stamp = Utilities.formatDate(when, Session.getScriptTimeZone(), "yyyy-MM-dd HH.mm.ss");
    var links = note.images.map(function (bytes, i) {
      return place.images.createFile(Utilities.newBlob(bytes, "image/jpeg", stamp + " " + (i + 1) + ".jpg")).getUrl();
    });
    place.sheet.appendRow([when, KINDS[note.kind], asText(note.text), asText(note.name), links.join("\n"), "New"]);
    return reply({ ok: true });
  } catch (x) {
    console.error(x);
    return reply({ ok: false, error: "not-saved" });
  } finally {
    lock.releaseLock();
  }
}

// { kind, text, name, images: [bytes] }, or null when it isn't a note from the app
function readNote(d) {
  var text = d && typeof d.text === "string" ? d.text.trim().slice(0, MAX_TEXT) : "";
  if (text.length < 5 || !Object.prototype.hasOwnProperty.call(KINDS, d.kind)) return null;
  var name = typeof d.name === "string" ? d.name.replace(/\s+/g, " ").trim().slice(0, MAX_NAME) : "";
  var sent = Array.isArray(d.images) ? d.images : [];
  if (sent.length > MAX_IMAGES) return null;
  var images = [];
  for (var i = 0; i < sent.length; i++) {
    if (typeof sent[i] !== "string" || sent[i].length > (MAX_IMAGE_BYTES * 4) / 3 + 4) return null;
    var bytes = Utilities.base64Decode(sent[i]);
    // JPEG files start FF D8 FF; Apps Script bytes are signed
    if ((bytes[0] & 255) !== 0xff || (bytes[1] & 255) !== 0xd8 || (bytes[2] & 255) !== 0xff) return null;
    images.push(bytes);
  }
  return { kind: d.kind, text: text, name: name, images: images };
}

// a cell starting with = + - @ would run as a formula; a leading ' keeps it as plain text
function asText(s) {
  return /^[=+\-@']/.test(s) ? "'" + s : s;
}

function underDailyLimit(images) {
  var props = PropertiesService.getScriptProperties();
  var today = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "yyyy-MM-dd");
  var c = JSON.parse(props.getProperty("count") || "{}");
  if (c.day !== today) c = { day: today, notes: 0, images: 0 };
  if (c.notes + 1 > NOTES_PER_DAY || c.images + images > IMAGES_PER_DAY) return false;
  c.notes++;
  c.images += images;
  props.setProperty("count", JSON.stringify(c));
  return true;
}

// the spreadsheet and the Screenshots folder, created on the first note (or again if you deleted them)
function openPlace() {
  var props = PropertiesService.getScriptProperties();
  var ids = JSON.parse(props.getProperty("place") || "null");
  if (ids) {
    try {
      var file = DriveApp.getFileById(ids.sheet);
      var images = DriveApp.getFolderById(ids.images);
      if (!file.isTrashed() && !images.isTrashed()) return { sheet: SpreadsheetApp.openById(ids.sheet).getSheets()[0], images: images };
    } catch (x) {
      // deleted for good: make new ones below
    }
  }
  var folder = DriveApp.createFolder("Grocial feedback");
  var shots = folder.createFolder("Screenshots");
  var book = SpreadsheetApp.create("Grocial feedback");
  DriveApp.getFileById(book.getId()).moveTo(folder);
  var sheet = book.getSheets()[0];
  sheet.appendRow(["When", "Type", "Message", "Name", "Screenshots", "Status"]);
  sheet.setFrozenRows(1);
  sheet.setColumnWidth(3, 480);
  props.setProperty("place", JSON.stringify({ sheet: book.getId(), images: shots.getId() }));
  return { sheet: sheet, images: shots };
}

function reply(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
