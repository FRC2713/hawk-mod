/**
 * TEST COPIES ONLY. Makes a stand-in lifecycle sheet and form responses, all
 * about invented people, so the script can be tried end to end without going
 * near real answers. Never paste this file into the real responses
 * spreadsheet. It refuses to run unless the spreadsheet's name says TEST.
 */

const TEST_LISTS = {
  Relationship: [
    "Parent/Guardian",
    "Grandparent",
    "Spouse/Partner",
    "Sibling",
    "Friend",
    "Other",
    "Step-parent",
  ],
  "Media Release Scope": [
    "No recognizable image of me",
    "Any image as long as I am not named",
    "Any image containing me (unrestricted)",
  ],
  "Shirt Size": ["XS", "S", "M", "L", "XL", "2XL", "3XL"],
  "Pronouns (if a dropdown)": [
    "he/him",
    "she/her",
    "they/them",
    "she/they",
    "he/they",
    "any",
  ],
  Season: Array.from({ length: 36 }, (_, i) => seasonStarting(1991 + i)),
};

const TEST_ROWS = {
  People: [
    // Nearly empty: everything should start ticked.
    {
      "Person ID": "P0004",
      "Legal First Name": "Ada",
      "Legal Last Name": "Example",
      "Official Email": "ada@rhr-test.example",
      "Active/Inactive": "Active",
    },
    // Already filled in, differently, so everything should start unticked.
    {
      "Person ID": "P0005",
      "Legal First Name": "Benjamin",
      "Preferred First Name": "Ben",
      "Legal Last Name": "Sample",
      "Cell Phone": "555-555-0105",
      "Personal Email": "ben.sample@gmail.com",
      "Official Email": "ben@rhr-test.example",
      "Medical / Special Needs Notes": "Invented existing note",
      "Shirt Size": "M",
      "Active/Inactive": "Active",
    },
    // Awkward answers.
    {
      "Person ID": "P0006",
      "Legal First Name": "Cy",
      "Legal Last Name": "Oddity",
      "Official Email": "cy@rhr-test.example",
      "Active/Inactive": "Active",
    },
    // Four people whose responses must not match.
    {
      "Person ID": "P0007",
      "Legal First Name": "Dee",
      "Legal Last Name": "Departed",
      "Personal Email": "dee@example.com",
      "Active/Inactive": "Inactive",
    },
    {
      "Person ID": "P0008",
      "Legal First Name": "Eli",
      "Legal Last Name": "Pupil",
      "Personal Email": "eli@example.com",
      "Official Email": "eli@school-test.example",
      "Active/Inactive": "Active",
    },
    {
      "Person ID": "P0009",
      "Legal First Name": "Fay",
      "Legal Last Name": "Double",
      "Personal Email": "fay@example.com",
      "Official Email": "fay@rhr-test.example",
      "Active/Inactive": "Active",
    },
    {
      "Person ID": "P0010",
      "Legal First Name": "Gus",
      "Legal Last Name": "Double",
      "Personal Email": "gus@example.com",
      "Official Email": "gus@rhr-test.example",
      "Active/Inactive": "Active",
    },
  ],
  People_Roles: [
    ["P0004", "Mentor"],
    ["P0005", "Alumni"],
    ["P0005", "Mentor"],
    ["P0006", "Mentor"],
    ["P0007", "Mentor"],
    ["P0008", "Student"],
    ["P0009", "Mentor"],
    ["P0010", "Mentor"],
  ].map(([id, role]) => ({ "Person ID": id, Role: role })),
  Mentor_Details: [
    ["P0004", ""],
    ["P0005", "No recognizable image of me"],
    ["P0006", ""],
    ["P0007", ""],
    ["P0009", ""],
    ["P0010", ""],
  ].map(([id, scope]) => ({ "Person ID": id, "Media Release Scope": scope })),
  Emergency_Contacts: [
    {
      "Person ID": "P0005",
      "Contact First Name": "Hal",
      "Contact Last Name": "Sample",
      "Cell Phone": "555-555-0150",
      Email: "hal@example.com",
      Relationship: "Spouse/Partner",
      Rank: 1,
    },
    {
      "Person ID": "P0005",
      "Contact First Name": "Ivy",
      "Contact Last Name": "Sample",
      "Cell Phone": "555-555-0151",
      Email: "ivy@example.com",
      Relationship: "Friend",
      Rank: 99,
    },
    // A student's parent who is also Ada's contact, with a CORI date.
    {
      "Person ID": "P0008",
      "Contact First Name": "Jo",
      "Contact Last Name": "Pupil",
      "Cell Phone": "555-555-0152",
      Email: "jo@example.com",
      Relationship: "Parent/Guardian",
      Rank: 1,
      "CORI Expiry": "2028-09-01",
    },
  ],
};

/** Shared by every invented response; each one below changes what it needs. */
const TEST_ANSWERS = {
  middle: "Quill",
  pronouns: "they/them",
  rookie: "2011-12",
  joined: "2026-27",
  employer: "Invented Widgets",
  phone: "(555) 555-0104",
  address: "1 Nowhere Lane\nMelrose, MA",
  shirt: "L",
  photos: "Yes, you can use my name",
  food: "Vegetarian, Nut allergy",
  medical: "None",
  accommodations: "None",
  birthday: "1980-07-04",
  gender: "F (female)",
  room: "I'm happy to share a room with another mentor",
  roomNotes: "Prefers a quiet floor",
  c1First: "Jo",
  c1Last: "Pupil",
  c1Relationship: "Friend",
  c1Phone: "555-555-0152",
  c1Email: "jo@example.com",
  second: "No",
};

const TEST_RESPONSES = [
  {
    ...TEST_ANSWERS,
    accountEmail: "ada@rhr-test.example",
    legalFirst: "Ada",
    legalLast: "Example",
    preferred: "Ada",
    personalEmail: "ada@example.com",
    second: "Yes",
    c2First: "Kit",
    c2Last: "Example",
    c2Relationship: "Sibling",
    c2Phone: "555-555-0153",
    c2Email: "kit@example.com",
  },
  // Ben answers twice. The second one counts.
  {
    ...TEST_ANSWERS,
    accountEmail: "ben@rhr-test.example",
    legalFirst: "Wrong",
    legalLast: "Answer",
  },
  {
    ...TEST_ANSWERS,
    accountEmail: "bensample+form@gmail.com",
    legalFirst: "Benjamin",
    legalLast: "Sample",
    preferred: "Benji",
    personalEmail: "bensample@gmail.com",
    phone: "555.555.0105",
    middle: "",
    photos: "No, please don't use my name",
    c1First: "Hal",
    c1Last: "Sample",
    c1Relationship: "Spouse",
    c1Phone: "555-555-0199",
    c1Email: "hal@example.com",
    second: "Yes",
    c2First: "Ivy",
    c2Last: "Sample",
    c2Relationship: "Friend",
    c2Phone: "555-555-0151",
    c2Email: "ivy.new@example.com",
  },
  {
    ...TEST_ANSWERS,
    accountEmail: "cy@rhr-test.example",
    legalFirst: "Cy",
    legalLast: "Oddity",
    personalEmail: `invented-person@${TEAM_DOMAIN}`,
    pronouns: "ze/zir",
    rookie: "2026",
    joined: "",
    employer: "=1+1",
    phone: "+1 555 555 0106",
    food: "None, Vegan",
    birthday: "2026-01-02",
    c1First: "Lou",
    c1Last: "Oddity",
    c1Relationship: "Neighbour",
    c1Phone: "",
    c1Email: "",
  },
  {
    ...TEST_ANSWERS,
    accountEmail: "dee@example.com",
    legalFirst: "Dee",
    legalLast: "Departed",
  },
  {
    ...TEST_ANSWERS,
    accountEmail: "eli@school-test.example",
    legalFirst: "Eli",
    legalLast: "Pupil",
  },
  {
    ...TEST_ANSWERS,
    accountEmail: "fay@example.com",
    personalEmail: "gus@example.com",
    legalFirst: "Fay",
    legalLast: "Double",
  },
  {
    ...TEST_ANSWERS,
    accountEmail: "stranger@example.com",
    legalFirst: "Alma",
    legalLast: "Example",
  },
];

/** Called by onOpen, and only there when this file has been pasted in. */
function addTestMenu_() {
  SpreadsheetApp.getUi()
    .createMenu("TEST ONLY")
    .addItem("1. Make test lifecycle sheet", "makeTestLifecycle")
    .addItem("2. Add invented responses", "addTestResponses")
    .addToUi();
}

function testCopyOnly_() {
  const book = SpreadsheetApp.getActiveSpreadsheet();
  if (!/\bTEST\b/.test(book.getName())) {
    throw new Stop(
      "This only runs in a spreadsheet with TEST in its name. If this is the " +
        "real responses spreadsheet, delete the TestData file from the script."
    );
  }
  return book;
}

function makeTestLifecycle() {
  guarded_("Make test lifecycle sheet", () => {
    testCopyOnly_();
    const target = SpreadsheetApp.create("TEST lifecycle sheet");
    const lists = target.insertSheet("Reference_Lists");
    const listAt = {};
    Object.entries(TEST_LISTS).forEach(([header, values], i) => {
      const column = lists.getRange(1, i + 1, values.length + 1, 1);
      column
        .setNumberFormat("@")
        .setValues([header, ...values].map((v) => [v]));
      listAt[header] = lists.getRange(2, i + 1, 100, 1);
    });
    const dropdown = (header) =>
      SpreadsheetApp.newDataValidation()
        .requireValueInRange(listAt[header], true)
        .setAllowInvalid(false)
        .build();
    const isDate = () =>
      SpreadsheetApp.newDataValidation()
        .requireDate()
        .setAllowInvalid(false)
        .build();
    const dropdowns = {
      Relationship: "Relationship",
      "Media Release Scope": "Media Release Scope",
      "Shirt Size": "Shirt Size",
      Pronouns: "Pronouns (if a dropdown)",
      "FIRST Rookie Season": "Season",
      "Season Joined FRC Team": "Season",
    };
    for (const [name, headers] of Object.entries(LIFECYCLE_COLUMNS)) {
      const tab = target.insertSheet(name);
      const missing = headers.length - tab.getMaxColumns();
      if (missing > 0) tab.insertColumnsAfter(tab.getMaxColumns(), missing);
      tab.getRange(1, 1, 1, headers.length).setValues([headers]);
      headers.forEach((header, i) => {
        const body = tab.getRange(2, i + 1, 100, 1);
        if (/Season/.test(header)) body.setNumberFormat("@");
        if (dropdowns[header]) {
          body.setDataValidation(dropdown(dropdowns[header]));
        }
        if (header === "Birthday" || header === "CORI Expiry") {
          body.setNumberFormat("yyyy-mm-dd").setDataValidation(isDate());
        }
      });
      const rows = TEST_ROWS[name].map((r) => headers.map((h) => r[h] || ""));
      tab.getRange(2, 1, rows.length, headers.length).setValues(rows);
    }
    SpreadsheetApp.flush();
    PropertiesService.getScriptProperties().setProperty(
      SHEET_ID_KEY,
      target.getId()
    );
    SpreadsheetApp.getUi().alert(
      'Made "TEST lifecycle sheet" in your Google Drive, and set this script ' +
        "to use it."
    );
  });
}

/** Adds the invented responses below any test submissions already there. */
function addTestResponses() {
  guarded_("Add invented responses", () => {
    const book = testCopyOnly_();
    const tab = book.getSheetByName(readResponses_(book).tab);
    const headers = headerRow_(tab).map((h) => String(h).trim());
    const start = tab.getLastRow() + 1;
    const short = start + TEST_RESPONSES.length - 1 - tab.getMaxRows();
    if (short > 0) tab.insertRowsAfter(tab.getMaxRows(), short);
    const zone = book.getSpreadsheetTimeZone();
    TEST_RESPONSES.forEach((answers, i) => {
      const minute = String(i).padStart(2, "0");
      const all = {
        ...answers,
        timestamp: Utilities.parseDate(
          `2026-12-01 10:${minute}:00`,
          zone,
          "yyyy-MM-dd HH:mm:ss"
        ),
      };
      for (const [key, value] of Object.entries(all)) {
        const range = tab.getRange(
          start + i,
          headers.indexOf(QUESTIONS[key]) + 1
        );
        if (value === "") continue;
        // The Form stores answers as text; a season is left to Sheets, which
        // is what may turn it into a date.
        if (isRisky_(value)) writeText_(range, value);
        else range.setValue(value);
      }
    });
    SpreadsheetApp.flush();
    SpreadsheetApp.getUi().alert(
      `Added ${TEST_RESPONSES.length} invented responses.`
    );
  });
}
