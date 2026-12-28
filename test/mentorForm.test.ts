import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { addressKey } from "../src/domain/lifecycle/address.js";
import { SHEET_TABS } from "../src/domain/lifecycle/schema.js";
import { FakeGoogle, parseIn, type FakeBook } from "./fakes/googleSheets.js";

/**
 * The mentor form script (apps-script/mentor-form), run whole against a stand
 * in for Google Sheets. Every person here is invented.
 */

const DIR = new URL("../apps-script/mentor-form/", import.meta.url);
const read = (name: string) => readFileSync(new URL(name, DIR), "utf8");

// The script has no types: it is plain JavaScript pasted into Google.
/* eslint-disable @typescript-eslint/no-explicit-any */
type Script = Record<string, any>;

const NAMES = [
  "QUESTIONS",
  "FIELDS",
  "CONTACT_RULES",
  "LIFECYCLE_COLUMNS",
  "TEST_LISTS",
  "TEST_ANSWERS",
  "toCell",
  "mailKey",
  "seasonFrom",
  "convert",
  "proposeCell",
  "checkValue",
  "decideCell",
  "matchResponses",
  "planReview",
  "buildReview",
  "writeTickedRows",
  "clearReview",
  "setLifecycleSheet",
  "checkSetup",
  "makeTestLifecycle",
  "addTestResponses",
];

function load(google: FakeGoogle): Script {
  const globals = google.globals("2026-12-27T17:00:00Z");
  // Apps Script puts every file in one global scope, so the test does too.
  const source = ["Rules.js", "Sheets.js", "TestData.js"].map(read).join("\n");
  return new Function(
    ...Object.keys(globals),
    `${source}\nreturn { ${NAMES.join(", ")} };`
  )(...Object.values(globals)) as Script;
}

const RESPONSES_ZONE = "America/Los_Angeles"; // Not the lifecycle sheet's.

function setUp({ responses = true } = {}) {
  const google = new FakeGoogle();
  const form = google.book("TEST mentor form responses", RESPONSES_ZONE);
  google.active = form;
  const script = load(google);
  const tab = form.insertSheet("Form Responses 1");
  tab.maxColumns = 60;
  const titles = Object.values(script.QUESTIONS) as string[];
  tab.getRange(1, 1, 1, titles.length).setValues([titles]);
  script.makeTestLifecycle();
  const sheet = google.books.get(google.properties.get("LIFECYCLE_SHEET_ID")!)!;
  if (responses) script.addTestResponses();
  assert.ok(sheet && google.alerts.every((a) => !/ stopped\n/.test(a)));
  google.alerts = [];
  google.writes = [];
  google.formulasRun = [];
  return { google, form, sheet, script };
}

type World = ReturnType<typeof setUp>;

const review = (w: World) => w.form.tab("Review").records();
const line = (w: World, id: string, column: string, tab?: string) => {
  const found = review(w).filter(
    (r) =>
      r["Person ID"] === id &&
      r.Column === column &&
      (!tab || r.Tab === tab) &&
      r.Status !== "Note only"
  );
  assert.equal(found.length, 1, `${id} ${column}: ${found.length} lines`);
  return found[0]!;
};
const lineAt = (w: World, id: string, column: string, contact = "") =>
  review(w).findIndex(
    (r) =>
      r["Person ID"] === id &&
      r.Column === column &&
      (!contact || r.Contact === contact)
  );
const person = (b: FakeBook, id: string, tab = "People") =>
  b
    .tab(tab)
    .records()
    .filter((r) => r["Person ID"] === id);
const tick = (w: World, row: number, v = true) =>
  w.form.tab("Review").type(row, "Write?", v);
const untickAll = (w: World) =>
  review(w).forEach((r, i) => r["Write?"] === true && tick(w, i, false));

/** Answers one invented mentor gives on top of the usual ones. */
function answer(w: World, changes: Record<string, string | number | Date>) {
  const tab = w.form.tab("Form Responses 1");
  const row = tab.getLastRow() + 1;
  const all: Record<string, unknown> = {
    ...w.script.TEST_ANSWERS,
    timestamp: parseIn("2026-12-02 09:00:00", RESPONSES_ZONE),
    accountEmail: "ada@rhr-test.example",
    legalFirst: "Ada",
    legalLast: "Example",
    ...changes,
  };
  Object.keys(w.script.QUESTIONS).forEach((key, i) => {
    const v = all[key];
    if (v !== undefined && v !== "")
      tab.getRange(row, i + 1).setValue(v as string);
  });
}

describe("mentor form: the script itself", () => {
  it("asks for two permissions, logs nothing and calls nobody", () => {
    const manifest = JSON.parse(read("appsscript.json"));
    assert.deepEqual(manifest.oauthScopes, [
      "https://www.googleapis.com/auth/spreadsheets",
      "https://www.googleapis.com/auth/script.container.ui",
    ]);
    assert.equal(manifest.exceptionLogging, "NONE");
    for (const file of ["Rules.js", "Sheets.js", "TestData.js"]) {
      assert.doesNotMatch(
        read(file),
        /console\.|Logger\.|UrlFetchApp|MailApp|GmailApp|newTrigger|^(import|export) /m,
        file
      );
    }
  });

  it("compares addresses exactly as hawk-mod does", () => {
    const { mailKey } = load(new FakeGoogle());
    for (const a of [
      "A.B.c+x@GoogleMail.com",
      "ab.c@gmail.com",
      " Dots.Stay+x@Example.com ",
      "not an address",
      "@gmail.com",
    ]) {
      assert.equal(mailKey(a), addressKey(a));
    }
  });

  it("marks exactly the columns hawk-mod reads as live", () => {
    const { FIELDS, CONTACT_RULES } = load(new FakeGoogle());
    const reads = (tab: string, column: string) =>
      (SHEET_TABS as Record<string, readonly string[]>)[tab]!.includes(column);
    for (const f of FIELDS) {
      assert.equal(f.live, reads(f.tab, f.column), f.column);
    }
    for (const r of CONTACT_RULES) {
      assert.equal(r.live, reads("Emergency_Contacts", r.column), r.column);
    }
  });

  it("can never write status, roles, identity or a mentor's dates", () => {
    const { FIELDS, checkValue, TEST_LISTS } = load(new FakeGoogle());
    const lists = { season: TEST_LISTS.Season };
    for (const [tab, column] of [
      ["People", "Active/Inactive"],
      ["People", "Status Changed Date"],
      ["People", "Gender Identity"],
      ["People", "Person ID"],
      ["People", "Official Email"],
      ["People", "Slack User ID"],
      ["People_Roles", "Role"],
      ["Mentor_Details", "Mentor Lead (Y/N)"],
      ["Mentor_Details", "RA (Y/N)"],
      ["Mentor_Details", "CORI Expiry"],
      ["Mentor_Details", "YPT Expiry"],
      ["Mentor_Details", "RHR Media Release Completed"],
    ]) {
      assert.ok(!FIELDS.some((f: any) => f.tab === tab && f.column === column));
      assert.equal(checkValue(tab, column, "x", lists, "2026-12-27").ok, false);
    }
  });
});

describe("mentor form: seasons", () => {
  it("brings back every season Sheets turned into a date, and no other", () => {
    const w = setUp({ responses: false });
    const seasons: string[] = w.script.TEST_LISTS.Season;
    assert.equal(seasons[0], "1991-92");
    assert.equal(seasons.at(-1), "2026-27");
    const tab = w.form.insertSheet("scratch");
    tab.maxRows = 60;
    let dates = 0;
    const stamp = (d: Date) =>
      w.google
        .globals("2026-12-27T17:00:00Z")
        .Utilities.formatDate(d, RESPONSES_ZONE, "yyyy-MM-dd HH:mm:ss");
    seasons.forEach((s, i) => {
      const range = tab.getRange(i + 1, 1).setValue(s);
      if (range.getValue() instanceof Date) dates++;
      const cell = w.script.toCell(range.getValue(), "", stamp);
      assert.equal(w.script.seasonFrom(cell, seasons), s);
    });
    assert.equal(dates, 12); // 2000-01 to 2011-12

    const cell = (text: string) => ({
      kind: "date",
      text,
      stamp: `${text} 00:00:00`,
    });
    assert.equal(w.script.seasonFrom(cell("2011-12-02"), seasons), null);
    assert.equal(w.script.seasonFrom(cell("2011-11-01"), seasons), null);
  });

  it("asks about a plain year, and stops asking once it is settled", () => {
    const w = setUp({ responses: false });
    answer(w, { rookie: 2026, joined: "" });
    w.script.buildReview();
    const row = line(w, "P0004", "FIRST Rookie Season");
    assert.equal(row["Write?"], false);
    assert.match(String(row.Flag), /2025-26 or 2026-27/);

    // Ticked without being settled, it is refused.
    untickAll(w);
    const at = lineAt(w, "P0004", "FIRST Rookie Season");
    tick(w, at);
    w.script.writeTickedRows();
    assert.match(String(review(w)[at]!.Status), /^Skipped: .*dropdown list/);

    w.form.tab("Review").type(at, "New value", "2025-26");
    w.script.writeTickedRows();
    assert.equal(
      person(w.sheet, "P0004")[0]!["FIRST Rookie Season"],
      "2025-26"
    );
    w.script.buildReview();
    assert.equal(lineAt(w, "P0004", "FIRST Rookie Season"), -1);
  });
});

describe("mentor form: matching", () => {
  it("matches three invented mentors and says why it did not match the rest", () => {
    const w = setUp();
    w.script.buildReview();
    assert.deepEqual(
      [...new Set(review(w).map((r) => r["Person ID"]))],
      ["P0004", "P0005", "P0006"]
    );
    assert.deepEqual(
      w.form
        .tab("Unmatched")
        .records()
        .map((r) => [r["Response row"], r.Reason, r.Hint]),
      [
        ["6", "P0007 is Inactive", "Similar name: P0007"],
        ["7", "P0008 does not have the Mentor role", ""],
        [
          "8",
          "The email addresses lead to P0009 and P0010",
          "Similar name: P0009",
        ],
        [
          "9",
          "Neither email address is on the lifecycle sheet",
          "Similar name: P0004",
        ],
      ]
    );
  });

  it("finds a mentor by Official Email or Personal Email", () => {
    for (const held of ["Official Email", "Personal Email"]) {
      const w = setUp({ responses: false });
      const people = w.sheet.tab("People");
      people.type(0, "Official Email", "");
      people.type(0, "Personal Email", "");
      people.type(0, held, "Ada.New@rhr-test.example");
      answer(w, { accountEmail: "ada.new@rhr-test.example" });
      w.script.buildReview();
      assert.equal(w.form.tab("Unmatched").records().length, 0, held);
      assert.ok(review(w).every((r) => r["Person ID"] === "P0004"));
      assert.ok(review(w).length > 0, held);
    }
  });

  it("needs no RHR Email column, and ignores one still there", () => {
    const { LIFECYCLE_COLUMNS } = load(new FakeGoogle());
    assert.ok(!Object.values(LIFECYCLE_COLUMNS).flat().includes("RHR Email"));
    const w = setUp({ responses: false });
    const details = w.sheet.tab("Mentor_Details");
    assert.ok(!Object.keys(details.records()[0]!).includes("RHR Email"));
    answer(w, {});
    w.script.buildReview();
    const without = review(w);
    assert.ok(without.length > 0);

    // The old column, pointing at somebody else, changes nothing.
    details.getRange(1, 3).setValue("RHR Email");
    details.type(1, "RHR Email", "ada@rhr-test.example");
    w.script.buildReview();
    assert.deepEqual(review(w), without);
    untickAll(w);
    answer(w, { accountEmail: "old@rhr-test.example" });
    details.type(1, "RHR Email", "old@rhr-test.example");
    w.script.buildReview();
    assert.match(
      String(w.form.tab("Unmatched").records()[0]!.Reason),
      /Neither email address/
    );
  });

  it("leaves Official Email and Slack User ID alone", () => {
    const w = setUp();
    const people = w.sheet.tab("People");
    const at = people.getLastColumn() + 1;
    people.getRange(1, at).setValue("Slack User ID");
    people.type(0, "Slack User ID", "U0INVENTED");
    const held = () =>
      people.records().map((r) => [r["Official Email"], r["Slack User ID"]]);
    const before = held();
    w.script.buildReview();
    review(w).forEach((r, i) => r["Write?"] === false && tick(w, i));
    // Even when the review tab is edited to say so.
    const tab = w.form.tab("Review");
    tab.type(lineAt(w, "P0004", "Employer"), "Column", "Official Email");
    tab.type(lineAt(w, "P0004", "Pronouns"), "Column", "Slack User ID");
    w.script.writeTickedRows();
    assert.deepEqual(held(), before);
    assert.ok(review(w).some((r) => r.Status === "Written"));
    for (const column of ["Official Email", "Slack User ID"]) {
      assert.match(String(line(w, "P0004", column).Status), /^Skipped/);
    }
  });

  it("uses the newest of several responses, and says so", () => {
    const w = setUp();
    w.script.buildReview();
    const notes = review(w).filter(
      (r) => r["Person ID"] === "P0005" && r.Status === "Note only"
    );
    assert.match(String(notes[0]!.Flag), /Sent 2 responses.*from row 4/);
    assert.ok(!review(w).some((r) => r["New value"] === "Wrong"));
  });

  it("will not guess which response is newest without its time", () => {
    const w = setUp({ responses: false });
    answer(w, {});
    answer(w, { timestamp: "" });
    w.script.buildReview();
    assert.equal(w.form.tab("Unmatched").records().length, 2);
    assert.equal(review(w).length, 0);
  });

  it("refuses someone who is both a student and a mentor", () => {
    const w = setUp({ responses: false });
    w.sheet.tab("People_Roles").type(8, "Person ID", "P0004");
    w.sheet.tab("People_Roles").type(8, "Role", "Student");
    answer(w, {});
    w.script.buildReview();
    assert.match(
      String(w.form.tab("Unmatched").records()[0]!.Reason),
      /both a Student and a Mentor/
    );
  });
});

describe("mentor form: what is proposed", () => {
  it("fills a blank mentor in, ticked, one line per question", () => {
    const w = setUp();
    w.script.buildReview();
    const want: Record<string, string> = {
      "Legal Middle Name": "Quill",
      Pronouns: "they/them",
      "FIRST Rookie Season": "2011-12",
      "Season Joined FRC Team": "2026-27",
      Employer: "Invented Widgets",
      "Personal Email": "ada@example.com",
      "Mailing Address": "1 Nowhere Lane\nMelrose, MA",
      "Shirt Size": "L",
      "Media Release Scope": "Any image containing me (unrestricted)",
      "Food Allergies / Requirements": "Vegetarian, Nut allergy",
      "Medical / Special Needs Notes": "None",
      "Physical Accommodations Needed": "None",
      Birthday: "1980-07-04",
      "Gender on ID": "F",
      "Room Preference": "I'm happy to share a room with another mentor",
      "Room Notes": "Prefers a quiet floor",
    };
    for (const [column, value] of Object.entries(want)) {
      const row = line(w, "P0004", column);
      assert.equal(row["New value"], value, column);
      assert.equal(row["Write?"], true, column);
      assert.equal(row.Flag, "", column);
    }
    // The preferred name is the legal one, and the legal names already match.
    for (const column of [
      "Preferred First Name",
      "Legal First Name",
      "Legal Last Name",
      "Legal Suffix",
    ]) {
      assert.equal(lineAt(w, "P0004", column), -1, column);
    }
    assert.equal(line(w, "P0004", "Personal Email")["Read by hawk-mod"], "Yes");
    assert.equal(line(w, "P0004", "Birthday")["Read by hawk-mod"], "");
  });

  it("leaves replacements unticked, and what already matches out", () => {
    const w = setUp();
    w.script.buildReview();
    for (const column of ["Preferred First Name", "Shirt Size"]) {
      assert.equal(line(w, "P0005", column)["Write?"], false, column);
    }
    const medical = line(w, "P0005", "Medical / Special Needs Notes");
    assert.equal(medical["Write?"], false);
    assert.match(String(medical.Flag), /existing note/);
    assert.equal(lineAt(w, "P0005", "Personal Email"), -1); // Gmail dots.
    assert.equal(lineAt(w, "P0005", "Legal Middle Name"), -1); // Blank answer.
    assert.ok(
      !review(w).some(
        (r) =>
          r["Person ID"] === "P0005" &&
          r.Tab === "People" &&
          r.Column === "Cell Phone"
      )
    ); // Same digits.
  });

  it("flags what a person should look at", () => {
    const w = setUp();
    w.script.buildReview();
    const flags: [string, RegExp, string][] = [
      ["Pronouns", /dropdown list/, "ze/zir"],
      ["FIRST Rookie Season", /2025-26 or 2026-27/, "2026"],
      ["Personal Email", /team address/, ""],
      ["Food Allergies / Requirements", /None and something/, "None, Vegan"],
      ["Birthday", /Unlikely/, "2026-01-02"],
      ["Relationship", /They wrote: Neighbour/, "Other"],
    ];
    for (const [column, flag, value] of flags) {
      const row = line(w, "P0006", column);
      assert.match(String(row.Flag), flag);
      assert.notEqual(row["Write?"], true, column);
      if (value) assert.equal(row["New value"], value);
    }
    // Awkward, but not wrong: shown as typed, and nothing ran as a formula.
    assert.equal(line(w, "P0006", "Employer")["New value"], "=1+1");
    assert.equal(
      line(w, "P0006", "Cell Phone", "People")["New value"],
      "+1 555 555 0106"
    );
    assert.deepEqual(w.google.formulasRun, []);
  });

  it("converts gender, photos and dates strictly", () => {
    const { convert, TEST_LISTS } = load(new FakeGoogle());
    const lists = { season: TEST_LISTS.Season };
    const c = (kind: string, text: string, cell = "text") =>
      convert(kind, { kind: cell, text }, lists, "2026-12-27");
    for (const [typed, stored] of [
      ["F (female)", "F"],
      ["M (male)", "M"],
      ["X", "X"],
    ]) {
      assert.deepEqual(c("gender", typed!), { next: stored, flag: "" });
    }
    assert.equal(c("gender", "Something else").next, "");
    assert.ok(c("gender", "Something else").flag);
    assert.equal(
      c("scope", "No, please don\u2019t use my name").next,
      "Any image as long as I am not named"
    );
    assert.ok(c("scope", "Maybe").flag);
    assert.match(c("birthday", "2027-01-01").flag, /future/);
    assert.ok(c("birthday", "last spring").flag);
    assert.equal(c("text", "2026-03-04", "date").next, "");
    assert.ok(c("text", "2026-03-04", "date").flag);
    assert.ok(c("text", "#ERROR!").flag);
    assert.ok(c("email", "ada\u200b@example.com").flag);
    assert.ok(c("phone", "555-0100").flag);
    assert.equal(c("text", "", "blank"), null);
  });
});

describe("mentor form: writing", () => {
  it("writes what was ticked, and proposes nothing the second time", () => {
    const w = setUp();
    w.script.buildReview();
    assert.ok(w.google.writes.every((x) => x.book !== w.sheet.name));
    w.script.writeTickedRows();
    assert.match(w.google.alerts.at(-1)!, /Skipped: 0\nFailed: 0/);

    const ada = person(w.sheet, "P0004")[0]!;
    assert.equal(ada["Cell Phone"], "(555) 555-0104");
    assert.equal(ada["FIRST Rookie Season"], "2011-12");
    assert.deepEqual(ada.Birthday, parseIn("1980-07-04", "America/New_York"));
    const cy = person(w.sheet, "P0006")[0]!;
    assert.equal(cy.Employer, "=1+1");
    assert.equal(cy["Cell Phone"], "+1 555 555 0106");
    assert.deepEqual(w.google.formulasRun, []);

    w.script.buildReview();
    assert.deepEqual(
      review(w).filter((r) => r["Person ID"] === "P0004"),
      []
    );
    assert.equal(review(w).filter((r) => r["Write?"] === true).length, 0);

    // The log says what happened, and holds no answer.
    const log = w.form.tab("Log").records();
    assert.ok(log.length > 20);
    assert.ok(log.every((r) => r.Result === "Written"));
    const logged = JSON.stringify(log);
    for (const v of [
      "Quill",
      "Widgets",
      "1980",
      "example.com",
      "None",
      "Pupil",
    ]) {
      assert.ok(!logged.includes(v), v);
    }
  });

  it("proposes nothing at all once every change is settled", () => {
    const w = setUp();
    w.script.buildReview();
    const fix: [string, string, string][] = [
      ["P0006", "Pronouns", "any"],
      ["P0006", "FIRST Rookie Season", "2026-27"],
      ["P0006", "Birthday", "1990-01-02"],
      ["P0006", "Cell Phone", "555-555-0177"],
    ];
    review(w).forEach((r, i) => {
      if (r.Status !== "Note only" && r["Write?"] === false) tick(w, i);
    });
    for (const [id, column, value] of fix) {
      const rows = review(w);
      const at = rows.findIndex(
        (r) =>
          r["Person ID"] === id &&
          r.Column === column &&
          (column !== "Cell Phone" || r.Group !== "")
      );
      w.form.tab("Review").type(at, "New value", value);
    }
    const rank = review(w).findIndex(
      (r) => r["Person ID"] === "P0005" && r.Column === "Rank"
    );
    assert.equal(rank, -1); // Ben's contacts are both already there.
    w.script.writeTickedRows();
    assert.match(w.google.alerts.at(-1)!, /Skipped: 0\nFailed: 0/);
    w.script.buildReview();
    const left = review(w).filter((r) => r.Status !== "Note only");
    // Only answers the operator overruled come back, and never ticked.
    assert.deepEqual(
      left.map((r) => r.Column),
      ["Pronouns", "Birthday"]
    );
    assert.ok(left.every((r) => r["Write?"] === false));
  });

  it("skips a cell that changed after the review", () => {
    const w = setUp();
    w.script.buildReview();
    w.sheet.tab("People").type(0, "Employer", "Typed since");
    w.script.writeTickedRows();
    assert.equal(person(w.sheet, "P0004")[0]!.Employer, "Typed since");
    assert.match(
      String(line(w, "P0004", "Employer").Status),
      /^Skipped: the cell has changed/
    );
  });

  it("follows a person whose row moved, and stops if they went Inactive", () => {
    const w = setUp();
    w.script.buildReview();
    const people = w.sheet.tab("People");
    // Swap the first and third rows, as a sort would.
    const width = people.getLastColumn();
    const a = people.getRange(2, 1, 1, width);
    const c = people.getRange(4, 1, 1, width);
    const [first, third] = [a.getValues(), c.getValues()];
    a.setValues(third);
    c.setValues(first);
    people.type(0, "Active/Inactive", "Inactive"); // Now P0006.
    w.script.writeTickedRows();
    assert.equal(person(w.sheet, "P0004")[0]!.Employer, "Invented Widgets");
    assert.equal(person(w.sheet, "P0006")[0]!.Employer, "");
    assert.match(String(line(w, "P0006", "Employer").Status), /is Inactive/);
  });

  it("stops if the review changed while it was asking", () => {
    const w = setUp();
    w.script.buildReview();
    w.google.writes = [];
    w.google.whileAsking = () => untickAll(w);
    w.script.writeTickedRows();
    assert.match(w.google.alerts.at(-1)!, /changed while you were being asked/);
    assert.ok(w.google.writes.every((x) => x.book !== w.sheet.name));
  });

  it("never clears a cell, even when the new value is emptied", () => {
    const w = setUp();
    w.script.buildReview();
    untickAll(w);
    const at = lineAt(w, "P0005", "Shirt Size");
    w.form.tab("Review").type(at, "New value", "");
    tick(w, at);
    w.script.writeTickedRows();
    assert.equal(person(w.sheet, "P0005")[0]!["Shirt Size"], "M");
    assert.match(String(review(w)[at]!.Status), /never clears/);
  });

  it("asks before replacing ticked rows, and before writing", () => {
    const w = setUp();
    w.script.buildReview();
    const before = review(w);
    w.google.writes = [];
    w.google.answer = "CANCEL";
    w.script.buildReview();
    w.script.writeTickedRows();
    w.script.clearReview();
    assert.deepEqual(w.google.writes, []);
    assert.deepEqual(review(w), before);
    w.google.answer = "OK";
    w.script.clearReview();
    assert.equal(w.form.tab("Review").getLastRow(), 0);
    assert.equal(w.form.tab("Unmatched").getLastRow(), 0);
  });
});

describe("mentor form: photos", () => {
  for (const photos of [
    "Yes, you can use my name",
    "No, please don't use my name",
  ]) {
    it(`keeps "No recognizable image of me" against "${photos}"`, () => {
      const w = setUp({ responses: false });
      answer(w, {
        accountEmail: "ben@rhr-test.example",
        legalFirst: "Benjamin",
        legalLast: "Sample",
        photos,
      });
      w.script.buildReview();
      const at = lineAt(w, "P0005", "Media Release Scope");
      const row = review(w)[at]!;
      assert.equal(row["Write?"], "");
      assert.equal(row["New value"], "");
      assert.match(String(row.Flag), /Kept/);

      // Even forced through by hand.
      untickAll(w);
      const tab = w.form.tab("Review");
      tab.type(at, "Status", "");
      tab.type(at, "New value", "Any image containing me (unrestricted)");
      tick(w, at);
      w.script.writeTickedRows();
      assert.match(String(review(w)[at]!.Status), /^Skipped: they asked/);
      assert.equal(
        person(w.sheet, "P0005", "Mentor_Details")[0]!["Media Release Scope"],
        "No recognizable image of me"
      );
    });
  }

  it("keeps it when it was set after the review was built", () => {
    const w = setUp();
    w.script.buildReview();
    const no = "No recognizable image of me";
    w.sheet.tab("Mentor_Details").type(0, "Media Release Scope", no);
    w.script.writeTickedRows();
    assert.equal(
      person(w.sheet, "P0004", "Mentor_Details")[0]!["Media Release Scope"],
      no
    );
  });
});

describe("mentor form: emergency contacts", () => {
  it("adds a mentor's first two contacts, ranked, with a copied CORI date", () => {
    const w = setUp();
    w.script.buildReview();
    const boxes = review(w).filter(
      (r) => r["Person ID"] === "P0004" && r.Group && r["Write?"] !== ""
    );
    assert.equal(boxes.length, 2); // One tick box per contact.
    w.script.writeTickedRows();
    const [one, two, ...more] = person(w.sheet, "P0004", "Emergency_Contacts");
    assert.equal(more.length, 0);
    assert.equal(one!["Contact First Name"], "Jo");
    assert.equal(one!.Rank, 1);
    assert.deepEqual(
      one!["CORI Expiry"],
      parseIn("2028-09-01", "America/New_York")
    );
    assert.equal(two!["Contact First Name"], "Kit");
    assert.equal(two!.Rank, 2);
    assert.equal(two!["CORI Expiry"], "");
  });

  it("changes cells on a contact already there, and never a Rank", () => {
    const w = setUp();
    w.script.buildReview();
    const phone = review(w)[lineAt(w, "P0005", "Cell Phone", "Hal Sample")]!;
    assert.equal(phone["New value"], "555-555-0199");
    assert.equal(phone["Write?"], false);
    const email = review(w)[lineAt(w, "P0005", "Email", "Ivy Sample")]!;
    assert.match(String(email.Flag), /ranked 99/);

    review(w).forEach((r, i) => {
      if (r["Person ID"] === "P0005" && r["Write?"] === false) tick(w, i);
    });
    w.script.writeTickedRows();
    const rows = person(w.sheet, "P0005", "Emergency_Contacts");
    assert.deepEqual(
      rows.map((r) => [r["Cell Phone"], r.Email, r.Rank]),
      [
        ["555-555-0199", "hal@example.com", 1],
        ["555-555-0151", "ivy.new@example.com", 99],
      ]
    );

    // Even a review line edited to say so cannot change a Rank.
    const at = lineAt(w, "P0005", "Email", "Ivy Sample");
    const tab = w.form.tab("Review");
    tab.type(at, "Column", "Rank");
    tab.type(at, "Current value", "99");
    tab.type(at, "New value", "1");
    tick(w, at);
    w.script.writeTickedRows();
    assert.match(String(review(w)[at]!.Status), /Rank is never changed/);
    assert.equal(person(w.sheet, "P0005", "Emergency_Contacts")[1]!.Rank, 99);
  });

  it("takes Spouse and Partner as Spouse/Partner once the sheet lists it", () => {
    const { script } = setUp({ responses: false });
    const from = (text: string, relationship: string[]) =>
      script.convert(
        "relationship",
        { kind: "text", text },
        { relationship },
        "2026-12-27"
      );
    const now = ["Spouse/Partner", "Friend", "Other"];
    for (const text of ["Spouse", "partner", " Partner ", "Spouse/Partner"]) {
      assert.deepEqual(from(text, now), { next: "Spouse/Partner", flag: "" });
    }
    // Anything else is still for a person, a longer answer included.
    assert.deepEqual(from("Business partner", now), {
      next: "Other",
      flag: "They wrote: Business partner",
    });
    // A sheet not renamed yet is read as it was.
    const before = ["Spouse", "Friend", "Other"];
    assert.deepEqual(from("Spouse", before), { next: "Spouse", flag: "" });
    assert.deepEqual(from("Partner", before), {
      next: "Other",
      flag: "They wrote: Partner",
    });
  });

  it("reads a phone number that Google stored as a number", () => {
    // Forms does this to a number typed with no spaces or dashes.
    const same = setUp({ responses: false });
    answer(same, {
      accountEmail: "ben@rhr-test.example",
      c1First: "Hal",
      c1Last: "Sample",
      c1Phone: 5555550150,
      c1Email: "hal@example.com",
      c1Relationship: "Spouse",
    });
    same.script.buildReview();
    assert.equal(
      review(same).filter((r) => r.Contact === "Hal Sample").length,
      0
    );

    const fresh = setUp({ responses: false });
    answer(fresh, {
      accountEmail: "ada@rhr-test.example",
      c1First: "New",
      c1Last: "Person",
      c1Phone: 5555550160,
    });
    fresh.script.buildReview();
    fresh.script.writeTickedRows();
    const [contact] = person(fresh.sheet, "P0004", "Emergency_Contacts");
    assert.equal(contact!["Cell Phone"], "5555550160");
  });

  it("changes both of a contact's names in one run", () => {
    const w = setUp({ responses: false });
    answer(w, {
      accountEmail: "ben@rhr-test.example",
      c1First: "Harold",
      c1Last: "Sample-Example",
      c1Phone: "555-555-0150",
      c1Email: "hal@example.com",
    });
    w.script.buildReview();
    untickAll(w);
    for (const column of ["Contact First Name", "Contact Last Name"]) {
      tick(w, lineAt(w, "P0005", column));
    }
    w.script.writeTickedRows();
    const [hal] = person(w.sheet, "P0005", "Emergency_Contacts");
    assert.equal(hal!["Contact First Name"], "Harold");
    assert.equal(hal!["Contact Last Name"], "Sample-Example");
  });

  it("waits for a Rank when the mentor already has contacts", () => {
    const w = setUp({ responses: false });
    answer(w, {
      accountEmail: "ben@rhr-test.example",
      c1First: "New",
      c1Last: "Person",
      c1Phone: "555-555-0160",
      c1Email: "new@example.com",
    });
    w.script.buildReview();
    untickAll(w);
    const head = lineAt(w, "P0005", "Contact First Name");
    const rank = lineAt(w, "P0005", "Rank");
    assert.match(String(review(w)[rank]!.Flag), /Fill in a Rank/);
    const contacts = () => person(w.sheet, "P0005", "Emergency_Contacts");
    tick(w, head);
    w.script.writeTickedRows();
    assert.match(String(review(w)[head]!.Status), /Rank is blank/);
    w.form.tab("Review").type(rank, "New value", "1");
    w.script.writeTickedRows();
    assert.match(String(review(w)[head]!.Status), /already has that Rank/);
    assert.equal(contacts().length, 2);
    w.form.tab("Review").type(rank, "New value", "2");
    w.script.writeTickedRows();
    assert.deepEqual(
      contacts().map((r) => r.Rank),
      [1, 99, 2]
    );
  });

  it("flags CORI dates that disagree, and refuses an invented one", () => {
    const w = setUp({ responses: false });
    const tab = w.sheet.tab("Emergency_Contacts");
    tab.type(3, "Person ID", "P0009");
    tab.type(3, "Email", "jo@example.com");
    tab.type(3, "Rank", 1);
    answer(w, {});
    w.script.buildReview();
    const cori = lineAt(w, "P0004", "CORI Expiry");
    assert.match(String(review(w)[cori]!.Flag), /different dates/);
    const head = lineAt(w, "P0004", "Contact First Name");
    assert.equal(review(w)[head]!["Write?"], false);
    untickAll(w);
    tick(w, head);
    w.form.tab("Review").type(cori, "New value", "2030-09-01");
    w.script.writeTickedRows();
    assert.match(String(review(w)[head]!.Status), /can only be copied/);
    w.form.tab("Review").type(cori, "New value", "2028-09-01");
    w.script.writeTickedRows();
    assert.equal(person(w.sheet, "P0004", "Emergency_Contacts").length, 1);
  });

  it("does not add a contact someone has added since the review", () => {
    const w = setUp();
    w.script.buildReview();
    const tab = w.sheet.tab("Emergency_Contacts");
    tab.type(3, "Person ID", "P0004");
    tab.type(3, "Email", "JO@example.com");
    tab.type(3, "Rank", 5);
    w.script.writeTickedRows();
    assert.match(
      String(review(w)[lineAt(w, "P0004", "Contact First Name")]!.Status),
      /already on the sheet/
    );
  });

  it("ignores the second contact on a No, and a copy of the first", () => {
    const w = setUp({ responses: false });
    const second = {
      c2First: "Jo",
      c2Last: "Pupil",
      c2Relationship: "Friend",
      c2Phone: "555-555-0152",
      c2Email: "jo@example.com",
    };
    answer(w, { second: "No", ...second });
    w.script.buildReview();
    const groups = () =>
      new Set(
        review(w)
          .map((r) => r.Group)
          .filter(Boolean)
      ).size;
    assert.equal(groups(), 1);
    answer(w, {
      timestamp: parseIn("2026-12-03 09:00:00", RESPONSES_ZONE),
      second: "Yes",
      ...second,
    });
    w.script.buildReview();
    assert.equal(groups(), 1);
    assert.ok(review(w).some((r) => /same as the first/.test(String(r.Flag))));
  });

  it("flags a contact with no name, or no way to reach them", () => {
    const w = setUp();
    w.script.buildReview();
    const cy = review(w)[lineAt(w, "P0006", "Contact First Name")]!;
    assert.match(String(cy.Flag), /Neither a phone number nor an email/);
    const x = setUp({ responses: false });
    answer(x, { c1First: "", c1Last: "" });
    x.script.buildReview();
    const ada = review(x)[lineAt(x, "P0004", "Contact First Name")]!;
    assert.match(String(ada.Flag), /No name/);
  });

  it("flags a new contact with the name of one already there", () => {
    const w = setUp({ responses: false });
    const hal = { c1First: "Hal", c1Last: "Sample" };
    answer(w, { accountEmail: "ben@rhr-test.example", ...hal });
    w.script.buildReview();
    const head = review(w)[lineAt(w, "P0005", "Contact First Name")]!;
    assert.match(String(head.Flag), /already have a contact with this name/);
  });
});

describe("mentor form: setting up", () => {
  it("stops before doing anything if a header is missing or doubled", () => {
    const w = setUp();
    const birthday = w.script.LIFECYCLE_COLUMNS.People.indexOf("Birthday") + 1;
    const cell = w.sheet.tab("People").getRange(1, birthday);
    cell.setValue("Employer");
    w.script.buildReview();
    assert.equal(w.form.getSheetByName("Review"), null);
    const said = w.google.alerts.at(-1)!;
    assert.match(said, /People: no column "Birthday"/);
    assert.match(said, /People: "Employer" appears twice/);
  });

  it("stops if a form question was reworded", () => {
    const w = setUp();
    w.form.tab("Form Responses 1").getRange(1, 1).setValue("When");
    w.script.buildReview();
    assert.match(w.google.alerts.at(-1)!, /no column "Timestamp"/);
  });

  it("takes a link, checks the sheet, and refuses its own", () => {
    const w = setUp();
    w.google.properties.clear();
    w.google.promptText = `https://docs.google.com/spreadsheets/d/${w.form.id}/edit`;
    w.script.setLifecycleSheet();
    assert.equal(w.google.properties.size, 0);
    w.google.promptText = `https://docs.google.com/spreadsheets/d/${w.sheet.id}/edit#gid=0`;
    w.script.setLifecycleSheet();
    assert.equal(w.google.properties.get("LIFECYCLE_SHEET_ID"), w.sheet.id);
  });

  it("checks itself on a tab of its own and tidies up", () => {
    const w = setUp();
    w.script.checkSetup();
    assert.match(w.google.alerts.at(-1)!, /Everything checks out/);
    assert.deepEqual(
      w.form.getSheets().map((t) => t.getName()),
      ["Form Responses 1"]
    );
    assert.ok(w.google.writes.every((x) => x.book !== w.sheet.name));
    assert.deepEqual(w.google.formulasRun, []);
  });

  it("will not make test data in a spreadsheet not marked TEST", () => {
    const google = new FakeGoogle();
    google.active = google.book("Mentor form responses", RESPONSES_ZONE);
    const script = load(google);
    script.makeTestLifecycle();
    script.addTestResponses();
    assert.equal(google.books.size, 1);
    assert.deepEqual(google.writes, []);
  });

  it("never shows Google's own error text, which can quote an answer", () => {
    const w = setUp();
    w.sheet.tab("People").getDataRange = () => {
      throw new Error("The value secret-answer is not allowed");
    };
    w.script.buildReview();
    assert.doesNotMatch(w.google.alerts.join("\n"), /secret-answer/);
  });
});
