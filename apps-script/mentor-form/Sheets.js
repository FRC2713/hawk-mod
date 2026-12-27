/**
 * Reads the responses and the lifecycle sheet, draws the review tab, and
 * writes what was ticked. What to propose and what to refuse is in `Rules.js`.
 *
 * Nothing here logs. Errors are caught and shown without their own text,
 * which can quote a cell, and `exceptionLogging` is off in the manifest.
 */

const REVIEW_TAB = "Review";
const UNMATCHED_TAB = "Unmatched";
const LOG_TAB = "Log";
const TEST_TAB = "Self-test (safe to delete)";
const SHEET_ID_KEY = "LIFECYCLE_SHEET_ID";

const REVIEW_HEADERS = [
  "Write?",
  "Person ID",
  "Name",
  "Tab",
  "Column",
  "Contact",
  "Current value",
  "New value",
  "Flag",
  "Read by hawk-mod",
  "Status",
  "Group",
];
const UNMATCHED_HEADERS = ["Response row", "Name given", "Reason", "Hint"];
const LOG_HEADERS = ["Time", "Person ID", "Tab", "Column", "Result"];
const NOTE_STATUS = "Note only";

/** Google stops a script at six minutes. Stop tidily well before that. */
const WRITE_BUDGET_MS = 4 * 60 * 1000;

/** An error whose message is ours, so it is safe to show. */
class Stop extends Error {}

// ----------------------------------------------------------------- menu

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu("Mentor form")
    .addItem("Build review", "buildReview")
    .addItem("Write ticked rows", "writeTickedRows")
    .addItem("Clear review", "clearReview")
    .addSeparator()
    .addItem("Set lifecycle sheet", "setLifecycleSheet")
    .addItem("Check setup", "checkSetup")
    .addToUi();
  // Only in a test copy, where TestData.js has been pasted in as well.
  if (typeof addTestMenu_ === "function") addTestMenu_();
}

function buildReview() {
  guarded_("Build review", () => {
    const ui = SpreadsheetApp.getUi();
    const book = SpreadsheetApp.getActiveSpreadsheet();
    const waiting = readReview_(book).filter((l) => l.ticked).length;
    if (
      waiting &&
      !confirm_(
        ui,
        "Build review",
        `${waiting} ticked row(s) have not been written. Building again ` +
          "replaces the whole review tab, with any edits you made. Go on?"
      )
    ) {
      return;
    }
    const plan = withLock_(() => {
      const target = openLifecycle_();
      const responses = readResponses_(book);
      const result = planReview(
        responses.rows,
        readLifecycle_(target),
        readLists_(target),
        today_(book)
      );
      drawReview_(book, result);
      return { ...result, unknown: responses.unknown, name: target.getName() };
    });
    const real = plan.changes.filter((c) => !c.note);
    ui.alert(
      "Review built",
      [
        `Compared with: ${plan.name}`,
        `Mentors matched: ${plan.people}`,
        `Changes proposed: ${real.length}, of which ` +
          `${real.filter((c) => c.tick).length} start ticked`,
        `Responses not matched: ${plan.unmatched.length} ` +
          `(see the ${UNMATCHED_TAB} tab)`,
        ...(plan.unknown.length
          ? [
              "",
              "Columns this script does not know, and ignored:",
              ...plan.unknown,
            ]
          : []),
        "",
        "Nothing on the lifecycle sheet has changed.",
      ].join("\n"),
      ui.ButtonSet.OK
    );
  });
}

function writeTickedRows() {
  guarded_("Write ticked rows", () => {
    const ui = SpreadsheetApp.getUi();
    const book = SpreadsheetApp.getActiveSpreadsheet();
    const before = jobs_(readReview_(book));
    if (!before.length) {
      ui.alert("Nothing is ticked, so there is nothing to write.");
      return;
    }
    const target = openLifecycle_();
    const people = new Set(before.map((j) => j.personId)).size;
    const live = before.filter((j) => j.lines.some((l) => l.live)).length;
    if (
      !confirm_(
        ui,
        "Write ticked rows",
        [
          `Write ${before.length} change(s) for ${people} mentor(s) to:`,
          target.getName(),
          ...(live
            ? [
                "",
                `${live} of them are read by hawk-mod, which reads the sheet ` +
                  "at about 20 minutes past every hour. Just after that is " +
                  "the best time to write.",
              ]
            : []),
          "",
          "Please leave both spreadsheets alone until this finishes. Go on?",
        ].join("\n")
      )
    ) {
      return;
    }
    const done = withLock_(() => {
      const now = jobs_(readReview_(book));
      if (JSON.stringify(now) !== JSON.stringify(before)) {
        throw new Stop("The review tab changed while you were being asked.");
      }
      return writeJobs_(book, target, now);
    });
    ui.alert(
      done.left ? "Stopped partway" : "Finished",
      [
        `Written: ${done.Written}`,
        `Skipped: ${done.Skipped}`,
        `Failed: ${done.Failed}`,
        ...(done.left
          ? [
              "",
              `${done.left} left. Google limits how long a script can run. ` +
                "Choose Write ticked rows again to carry on.",
            ]
          : []),
        ...(done.Skipped || done.Failed
          ? ["", "The Status column says why."]
          : []),
      ].join("\n"),
      ui.ButtonSet.OK
    );
  });
}

function clearReview() {
  guarded_("Clear review", () => {
    const ui = SpreadsheetApp.getUi();
    const book = SpreadsheetApp.getActiveSpreadsheet();
    if (
      !confirm_(
        ui,
        "Clear review",
        `Empty the ${REVIEW_TAB} and ${UNMATCHED_TAB} tabs? The ${LOG_TAB} ` +
          "tab stays, and the lifecycle sheet is not touched."
      )
    ) {
      return;
    }
    withLock_(() => {
      for (const name of [REVIEW_TAB, UNMATCHED_TAB]) {
        const tab = book.getSheetByName(name);
        if (tab) wipe_(tab);
      }
      SpreadsheetApp.flush();
    });
    ui.alert("The review is empty.");
  });
}

function setLifecycleSheet() {
  guarded_("Set lifecycle sheet", () => {
    const ui = SpreadsheetApp.getUi();
    const answer = ui.prompt(
      "Set lifecycle sheet",
      "Paste the lifecycle sheet's web address:",
      ui.ButtonSet.OK_CANCEL
    );
    if (answer.getSelectedButton() !== ui.Button.OK) return;
    const text = answer.getResponseText().trim();
    const inLink = /\/d\/([A-Za-z0-9_-]{20,})/.exec(text);
    const id = inLink
      ? inLink[1]
      : /^[A-Za-z0-9_-]{20,}$/.test(text)
        ? text
        : null;
    if (!id) throw new Stop("That is not a Google Sheets address.");
    if (id === SpreadsheetApp.getActiveSpreadsheet().getId()) {
      throw new Stop("That is this spreadsheet, not the lifecycle sheet.");
    }
    const target = openById_(id);
    checkLifecycle_(target);
    PropertiesService.getScriptProperties().setProperty(SHEET_ID_KEY, id);
    ui.alert(
      "Saved",
      `The script will now use:\n${target.getName()}`,
      ui.ButtonSet.OK
    );
  });
}

/**
 * Checks every tab and header, then tries text that Sheets likes to change
 * (every season, a formula, a phone number) on a tab of its own. Invented
 * values only, and it never writes to the lifecycle sheet.
 */
function checkSetup() {
  guarded_("Check setup", () => {
    const ui = SpreadsheetApp.getUi();
    const book = SpreadsheetApp.getActiveSpreadsheet();
    const target = openLifecycle_();
    const responses = readResponses_(book);
    const lists = readLists_(target);
    const failed = withLock_(() => selfTest_(book, lists.season));
    ui.alert(
      failed.length ? "Something needs a look" : "Everything checks out",
      [
        `Lifecycle sheet: ${target.getName()}`,
        "Its tabs and columns: found",
        `Form questions: found, on the ${responses.tab} tab`,
        `Seasons tested: ${lists.season.length}, from ${lists.season[0]} to ` +
          lists.season[lists.season.length - 1],
        ...(failed.length
          ? ["", "Do not write anything yet. These did not work:", ...failed]
          : ["Seasons, dates and awkward text: all kept as typed"]),
      ].join("\n"),
      ui.ButtonSet.OK
    );
  });
}

// ------------------------------------------------------------- plumbing

function guarded_(title, work) {
  try {
    work();
  } catch (e) {
    const ui = SpreadsheetApp.getUi();
    ui.alert(
      `${title} stopped`,
      e instanceof Stop
        ? e.message
        : "Google Sheets reported an error, so the script stopped. Its text " +
            "is not shown because it can include an answer. Check the Status " +
            "column for anything already written, then try again.",
      ui.ButtonSet.OK
    );
  }
}

function confirm_(ui, title, message) {
  return ui.alert(title, message, ui.ButtonSet.OK_CANCEL) === ui.Button.OK;
}

function withLock_(work) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    throw new Stop("Someone else is running this script. Try again shortly.");
  }
  try {
    return work();
  } finally {
    SpreadsheetApp.flush();
    lock.releaseLock();
  }
}

function openById_(id) {
  try {
    return SpreadsheetApp.openById(id);
  } catch (e) {
    throw new Stop(
      "The lifecycle sheet could not be opened. Check the address, and that " +
        "your account can edit it."
    );
  }
}

function openLifecycle_() {
  const id = PropertiesService.getScriptProperties().getProperty(SHEET_ID_KEY);
  if (!id) {
    throw new Stop(
      "Choose Mentor form, then Set lifecycle sheet, before anything else."
    );
  }
  const target = openById_(id);
  checkLifecycle_(target);
  return target;
}

/** A `stamp` for toCell, in the time zone of the spreadsheet being read. */
function stamper_(book) {
  const zone = book.getSpreadsheetTimeZone();
  return (date) => Utilities.formatDate(date, zone, "yyyy-MM-dd HH:mm:ss");
}

function today_(book) {
  return stamper_(book)(new Date()).slice(0, 10);
}

function headerRow_(tab) {
  const width = tab.getLastColumn();
  return width ? tab.getRange(1, 1, 1, width).getValues()[0] : [];
}

// -------------------------------------------------------------- reading

/** Every tab and header the script uses, or a Stop naming what is wrong. */
function checkLifecycle_(target) {
  const problems = [];
  const wanted = {
    ...LIFECYCLE_COLUMNS,
    Reference_Lists: Object.values(LIST_HEADERS),
  };
  for (const [name, headers] of Object.entries(wanted)) {
    const tab = target.getSheetByName(name);
    if (!tab) {
      problems.push(`no tab named "${name}"`);
      continue;
    }
    for (const p of locate(headerRow_(tab), headers).problems) {
      problems.push(`${name}: ${p}`);
    }
  }
  if (problems.length) {
    throw new Stop(
      "The lifecycle sheet does not look the way this script expects, so " +
        `nothing was done:\n${problems.join("\n")}`
    );
  }
}

/** One lifecycle tab as `{ row, cells }`, holding only the listed columns. */
function readTab_(target, name) {
  const tab = target.getSheetByName(name);
  if (!tab) throw new Stop(`There is no tab named "${name}" any more.`);
  const range = tab.getDataRange();
  const values = range.getValues();
  const formulas = range.getFormulas();
  const { at, problems } = locate(values[0], LIFECYCLE_COLUMNS[name]);
  if (problems.length) throw new Stop(`${name}: ${problems.join(", ")}`);
  const stamp = stamper_(target);
  const rows = values.slice(1).map((v, i) => ({
    row: i + 2,
    cells: Object.fromEntries(
      Object.entries(at).map(([header, c]) => [
        header,
        toCell(v[c], formulas[i + 1][c], stamp),
      ])
    ),
  }));
  return { tab, at, rows };
}

function readLifecycle_(target) {
  return Object.fromEntries(
    Object.keys(LIFECYCLE_COLUMNS).map((name) => [
      name,
      readTab_(target, name).rows,
    ])
  );
}

function readLists_(target) {
  const values = target
    .getSheetByName("Reference_Lists")
    .getDataRange()
    .getValues();
  const { at } = locate(values[0], Object.values(LIST_HEADERS));
  const lists = {};
  for (const [key, header] of Object.entries(LIST_HEADERS)) {
    const column = values.slice(1).map((v) => v[at[header]]);
    if (key === "season" && column.some((v) => v && typeof v !== "string")) {
      throw new Stop(
        "Reference_Lists: a season has turned into a date or a number. " +
          "Format that column as plain text and retype it."
      );
    }
    lists[key] = column.map((v) => String(v).trim()).filter(Boolean);
    if (!lists[key].length) {
      throw new Stop(`Reference_Lists: "${header}" has no values.`);
    }
  }
  return lists;
}

/** The responses tab is the one whose first row holds the form's questions. */
function readResponses_(book) {
  const own = [REVIEW_TAB, UNMATCHED_TAB, LOG_TAB, TEST_TAB];
  const wanted = Object.values(QUESTIONS);
  const looked = book
    .getSheets()
    .filter((t) => !own.includes(t.getName()))
    .map((tab) => ({ tab, ...locate(headerRow_(tab), wanted) }));
  const fits = looked.filter((x) => !x.problems.length);
  if (fits.length > 1) {
    throw new Stop(
      "More than one tab has the form's questions: " +
        fits.map((x) => x.tab.getName()).join(", ")
    );
  }
  if (!fits.length) {
    const [best] = looked.sort((a, b) => a.problems.length - b.problems.length);
    throw new Stop(
      best && best.problems.length < wanted.length
        ? "The form's questions have changed, so nothing was done. On the " +
            `${best.tab.getName()} tab:\n${best.problems.join("\n")}`
        : "No tab here has the form's questions."
    );
  }
  const { tab, at } = fits[0];
  const range = tab.getDataRange();
  const values = range.getValues();
  const formulas = range.getFormulas();
  const stamp = stamper_(book);
  return {
    tab: tab.getName(),
    unknown: values[0]
      .map((h) => String(h).trim())
      .filter((h) => h && !wanted.includes(h)),
    rows: values.slice(1).map((v, i) => ({
      row: i + 2,
      cells: Object.fromEntries(
        Object.entries(QUESTIONS).map(([key, header]) => [
          key,
          toCell(v[at[header]], formulas[i + 1][at[header]], stamp),
        ])
      ),
    })),
  };
}

// ----------------------------------------------------------- review tab

function wipe_(tab) {
  const filter = tab.getFilter();
  if (filter) filter.remove();
  tab
    .getRange(1, 1, tab.getMaxRows(), tab.getMaxColumns())
    .clearDataValidations();
  tab.clear();
}

/** Empties or creates one of the script's own tabs, and writes text on it. */
function drawTab_(book, name, headers, rows) {
  const tab = book.getSheetByName(name) || book.insertSheet(name);
  wipe_(tab);
  const height = rows.length + 1;
  if (tab.getMaxRows() < height) {
    tab.insertRowsAfter(tab.getMaxRows(), height - tab.getMaxRows());
  }
  if (tab.getMaxColumns() < headers.length) {
    tab.insertColumnsAfter(
      tab.getMaxColumns(),
      headers.length - tab.getMaxColumns()
    );
  }
  const range = tab.getRange(1, 1, height, headers.length);
  range.setNumberFormat("@").setVerticalAlignment("top");
  // Plain-text cells keep a season or a phone number as typed. Text that
  // could still be taken for a formula is held back and written on its own.
  const all = [headers, ...rows];
  range.setValues(all.map((r) => r.map((v) => (isRisky_(v) ? "" : v))));
  all.forEach((r, i) =>
    r.forEach((v, j) => {
      if (isRisky_(v) && !writeText_(tab.getRange(i + 1, j + 1), v)) {
        throw new Stop(
          "An answer could not be shown as plain text. Run Check setup."
        );
      }
    })
  );
  tab.setFrozenRows(1);
  tab.getRange(1, 1, 1, headers.length).setFontWeight("bold");
  return tab;
}

function drawReview_(book, plan) {
  const tab = drawTab_(
    book,
    REVIEW_TAB,
    REVIEW_HEADERS,
    plan.changes.map((c) => [
      "",
      c.personId,
      c.name,
      c.tab,
      c.column,
      c.contact,
      c.current,
      c.next,
      c.flag,
      c.live ? "Yes" : "",
      c.note ? NOTE_STATUS : "",
      c.group,
    ])
  );
  // A new contact is one decision, so only the first of its lines has a box.
  const seen = new Set();
  const flagged = [];
  const boxes = [];
  const ticked = [];
  plan.changes.forEach((c, i) => {
    if (c.flag) flagged.push(`A${i + 2}:L${i + 2}`);
    if (c.note || (c.group && seen.has(c.group))) return;
    seen.add(c.group);
    boxes.push(`A${i + 2}`);
    if (c.tick) ticked.push(`A${i + 2}`);
  });
  if (flagged.length) tab.getRangeList(flagged).setBackground("#fff2cc");
  if (boxes.length) {
    tab.getRangeList(boxes).setNumberFormat("General").insertCheckboxes();
  }
  if (ticked.length) tab.getRangeList(ticked).check();
  tab.getRange(1, 7, tab.getMaxRows(), 3).setWrap(true);
  for (const column of [4, 5, 6]) tab.setColumnWidth(column, 150);
  for (const column of [7, 8, 9]) tab.setColumnWidth(column, 240);

  drawTab_(
    book,
    UNMATCHED_TAB,
    UNMATCHED_HEADERS,
    plan.unmatched.map((u) => [String(u.row), u.name, u.reason, u.hint])
  );
  SpreadsheetApp.flush();
}

/** The review tab's lines, by header, so moving a column does no harm. */
function readReview_(book) {
  const tab = book.getSheetByName(REVIEW_TAB);
  if (!tab || tab.getLastRow() < 2) return [];
  const values = tab.getDataRange().getValues();
  const { at, problems } = locate(values[0], REVIEW_HEADERS);
  if (problems.length) {
    throw new Stop(`The ${REVIEW_TAB} tab: ${problems.join(", ")}`);
  }
  const stamp = stamper_(book);
  return values.slice(1).map((v, i) => {
    const text = (header) => toCell(v[at[header]], "", stamp).text;
    return {
      row: i + 2,
      statusColumn: at.Status + 1,
      tickColumn: at["Write?"] + 1,
      ticked: v[at["Write?"]] === true && text("Status") !== NOTE_STATUS,
      personId: text("Person ID"),
      tab: text("Tab"),
      column: text("Column"),
      contact: text("Contact"),
      current: text("Current value"),
      next: text("New value"),
      live: text("Read by hawk-mod") === "Yes",
      group: text("Group"),
    };
  });
}

/** Ticked lines as pieces of work: one cell, or one whole new contact. */
function jobs_(lines) {
  return lines
    .filter((l) => l.ticked)
    .map((l) => ({
      personId: l.personId,
      group: l.group,
      head: l,
      lines: l.group ? lines.filter((x) => x.group === l.group) : [l],
    }));
}

// -------------------------------------------------------------- writing

function writeJobs_(book, target, jobs) {
  const started = Date.now();
  const lists = readLists_(target);
  const today = today_(book);
  const review = book.getSheetByName(REVIEW_TAB);
  const log = openLog_(book);
  const count = { Written: 0, Skipped: 0, Failed: 0, left: 0 };
  const allowed = new Map();
  // Writing a contact's first name changes the name that finds its row, so
  // the rest of that contact's changes in this run follow it.
  const renamed = new Map();

  jobs.forEach((job, i) => {
    if (Date.now() - started > WRITE_BUDGET_MS) {
      count.left = jobs.length - i;
      return;
    }
    let result;
    try {
      if (!allowed.has(job.personId)) {
        allowed.set(job.personId, whyNot(job.personId, readLifecycle_(target)));
      }
      const problem = allowed.get(job.personId);
      result = problem
        ? skipped_(`${job.personId} ${problem}`)
        : job.group
          ? writeContact_(target, job, lists, today)
          : writeLine_(target, job.head, lists, today, renamed);
    } catch (e) {
      result = {
        outcome: "Failed",
        reason:
          e instanceof Stop
            ? e.message
            : "Google Sheets reported an error. Check this cell by eye",
      };
    }
    count[result.outcome] += 1;
    const status = result.reason
      ? `${result.outcome}: ${result.reason}`
      : result.outcome;
    for (const line of job.lines) {
      review.getRange(line.row, line.statusColumn).setValue(status);
    }
    if (result.outcome === "Written") {
      review.getRange(job.head.row, job.head.tickColumn).setValue(false);
    }
    const end = log.getLastRow() + 1;
    if (end > log.getMaxRows()) log.insertRowsAfter(log.getMaxRows(), 100);
    log
      .getRange(end, 1, 1, LOG_HEADERS.length)
      .setValues([
        [
          stamper_(book)(new Date()),
          job.personId,
          job.head.tab,
          job.group ? "(new row)" : job.head.column,
          status,
        ],
      ]);
    SpreadsheetApp.flush();
  });
  return count;
}

function openLog_(book) {
  const found = book.getSheetByName(LOG_TAB);
  if (found) return found;
  const tab = book.insertSheet(LOG_TAB);
  tab.getRange(1, 1, tab.getMaxRows(), LOG_HEADERS.length).setNumberFormat("@");
  tab.getRange(1, 1, 1, LOG_HEADERS.length).setValues([LOG_HEADERS]);
  tab.setFrozenRows(1);
  return tab;
}

function skipped_(reason) {
  return { outcome: "Skipped", reason };
}

function writeLine_(target, line, lists, today, renamed) {
  if (!LIFECYCLE_COLUMNS[line.tab])
    return skipped_("that tab is not one of ours");
  const { tab, at, rows } = readTab_(target, line.tab);
  let mine = rows.filter((r) => textOf(r, "Person ID") === line.personId);
  const nameKey = `${line.personId}\n${line.contact}`;
  if (line.tab === CONTACTS_TAB) {
    const name = renamed.has(nameKey) ? renamed.get(nameKey) : line.contact;
    mine = mine.filter((r) => contactName(r) === name);
  }
  if (mine.length !== 1) {
    return skipped_(
      mine.length
        ? "more than one row fits. Update it by hand"
        : "the row is not there any more. Build the review again"
    );
  }
  const [row] = mine;
  const cell = cellOf(row, line.column);
  const decision = decideCell(line, cell, lists, today);
  if (!decision.ok) return skipped_(decision.reason);

  const range = tab.getRange(row.row, at[line.column] + 1);
  const old = range.getValue();
  if (put_(target, range, decision)) {
    if (line.tab === CONTACTS_TAB) {
      const after = {
        cells: {
          ...row.cells,
          [line.column]: { kind: "text", text: String(decision.value) },
        },
      };
      renamed.set(nameKey, contactName(after));
    }
    return { outcome: "Written" };
  }
  return {
    outcome: "Failed",
    reason: putBack_(range, old)
      ? "it did not read back the same, so the old value was put back"
      : "it did not read back the same. Check this cell by eye",
  };
}

function writeContact_(target, job, lists, today) {
  const { tab, at, rows } = readTab_(target, CONTACTS_TAB);
  const decision = decideContact(job.personId, job.lines, rows, lists, today);
  if (!decision.ok) return skipped_(decision.reason);

  const row = tab.getLastRow() + 1;
  if (row > tab.getMaxRows()) tab.insertRowsAfter(tab.getMaxRows(), 1);
  const touched = [];
  // Person ID goes last: hawk-mod ignores a row without one, so it can never
  // read half a contact.
  const parts = [
    ...Object.entries(decision.values),
    ["Person ID", { type: "text", value: job.personId }],
  ];
  let ok = true;
  try {
    for (const [column, part] of parts) {
      const range = tab.getRange(row, at[column] + 1);
      touched.push(range);
      if (!put_(target, range, part)) {
        ok = false;
        break;
      }
    }
  } catch (e) {
    ok = false;
  }
  if (ok) return { outcome: "Written" };
  for (const range of touched) range.clearContent();
  SpreadsheetApp.flush();
  return {
    outcome: "Failed",
    reason: "it did not read back the same, so the new row was taken out",
  };
}

/** Writes one checked value and reads it back. True only if it is the same. */
function put_(target, range, { type, value }) {
  try {
    if (type === "text") return writeText_(range, value);
    if (type === "number") {
      range.setValue(value);
      SpreadsheetApp.flush();
      return range.getValue() === value;
    }
    // Midnight in the lifecycle sheet's own time zone, so it is the same
    // calendar date there whatever zone the responses are in.
    const zone = target.getSpreadsheetTimeZone();
    range.setValue(Utilities.parseDate(value, zone, "yyyy-MM-dd"));
    SpreadsheetApp.flush();
    const back = toCell(range.getValue(), range.getFormula(), stamper_(target));
    return back.kind === "date" && back.stamp === `${value} 00:00:00`;
  } catch (e) {
    return false; // The sheet's own validation refused it.
  }
}

function putBack_(range, old) {
  try {
    if (old === "") {
      range.clearContent();
      SpreadsheetApp.flush();
      return range.getValue() === "";
    }
    if (typeof old === "string") return writeText_(range, old);
    range.setValue(old);
    SpreadsheetApp.flush();
    return String(range.getValue()) === String(old);
  } catch (e) {
    return false;
  }
}

/** Text that a plain-text cell might still not keep as typed. */
function isRisky_(v) {
  return typeof v === "string" && /^[=+']/.test(v);
}

/**
 * Writes literal text and reads it back. `setValue` treats a leading `=` as a
 * formula, so such text never goes to it bare: an answer must never run, even
 * for a moment. An apostrophe marks it as text, and rich text is the second
 * way for a cell that shows the apostrophe instead.
 */
function writeText_(range, text) {
  const quoted = () => range.setValue("'" + text);
  const rich = () =>
    range.setRichTextValue(
      SpreadsheetApp.newRichTextValue().setText(text).build()
    );
  const plain = () => range.setValue(text);
  const ways =
    range.getNumberFormat() === "@" && !isRisky_(text)
      ? [plain, quoted, rich]
      : [quoted, rich];
  for (const way of ways) {
    way();
    SpreadsheetApp.flush();
    if (range.getValue() === text && !range.getFormula()) return true;
  }
  return false;
}

// ------------------------------------------------------------ self-test

function selfTest_(book, seasons) {
  const old = book.getSheetByName(TEST_TAB);
  if (old) book.deleteSheet(old);
  const tab = book.insertSheet(TEST_TAB);
  const failed = [];
  try {
    const stamp = stamper_(book);
    // As a form answer arrives: into an ordinary cell, which may make a date.
    const arrives = tab.getRange(1, 1, seasons.length, 1);
    arrives.setValues(seasons.map((s) => [s]));
    // As the script writes one: into a plain-text cell, as the live columns are.
    const kept = tab.getRange(1, 2, seasons.length, 1);
    kept.setNumberFormat("@").setValues(seasons.map((s) => [s]));
    SpreadsheetApp.flush();
    const arrived = arrives.getValues();
    const back = kept.getValues();
    seasons.forEach((s, i) => {
      if (seasonFrom(toCell(arrived[i][0], "", stamp), seasons) !== s) {
        failed.push(`${s} as a form answer`);
      }
      if (back[i][0] !== s) failed.push(`${s} as plain text`);
    });
    const awkward = [
      "2011-12",
      "=1+1",
      "+1 555 555 0100",
      "'quoted",
      "0123",
      "3-4",
      "TRUE",
    ];
    awkward.forEach((text, i) => {
      if (!writeText_(tab.getRange(i + 1, 3), text)) {
        failed.push(`${text} in an ordinary cell`);
      }
      const plain = tab.getRange(i + 1, 4).setNumberFormat("@");
      if (!writeText_(plain, text)) failed.push(`${text} in a plain-text cell`);
    });
    ["1948-02-29", "1980-07-04", "2008-12-31"].forEach((value, i) => {
      if (!put_(book, tab.getRange(i + 1, 5), { type: "date", value })) {
        failed.push(`the date ${value}`);
      }
    });
  } finally {
    book.deleteSheet(tab);
  }
  return failed;
}
