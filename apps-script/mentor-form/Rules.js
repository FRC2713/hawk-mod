/**
 * The rules for moving mentor form answers onto the lifecycle sheet.
 *
 * Everything here is pure: cells in, proposals out. Nothing in this file may
 * name a Google service, so `test/mentorForm.test.ts` can run it with invented
 * people. `Sheets.js` does the reading and writing.
 *
 * Apps Script has no modules: every file shares one global scope, and an
 * `import` or `export` is a syntax error there. So these are plain
 * declarations, and the test loads the text of both files into a function.
 *
 * Messages built here name a Person ID, a column and a reason, never an
 * answer. The one exception is a flag, which is shown only on the review tab.
 */

/** Question titles exactly as in row 1 of the responses tab. */
const QUESTIONS = {
  timestamp: "Timestamp",
  accountEmail: "Email Address",
  legalFirst: "Legal first name (exactly as on your ID)",
  middle: "Middle name(s), as on your ID",
  legalLast: "Legal last name (exactly as on your ID)",
  suffix: "Suffix (for example Jr. or III)",
  preferred: "Preferred first name (if different from your legal first name)",
  pronouns: "Pronouns",
  rookie: "What was your rookie year in FIRST (any program, any role)?",
  employer: "Employer",
  phone: "Cell phone",
  personalEmail: "Personal email (not your team email)",
  address: "Mailing address",
  shirt: "Shirt size (unisex)",
  photos: "Photos and video: are you okay with us using your name?",
  food: "Food allergies or requirements (check all that apply)",
  medical: "Medical concerns the trip adults should know about",
  accommodations:
    "Any accommodations you'd like in our shop, at meetings, or when we travel?",
  birthday: "Date of birth",
  gender: "Gender as shown on your ID (used to book flights)",
  c1First: "Emergency contact first name",
  c1Last: "Emergency contact last name",
  c1Phone: "Emergency contact cell phone",
  c1Email: "Emergency contact email",
  c1Relationship: "Emergency contact's relationship to you",
  second: "Do you want to add a second emergency contact?",
  c2First: "Second contact first name",
  c2Last: "Second contact last name",
  c2Phone: "Second contact cell phone",
  c2Email: "Second contact email",
  c2Relationship: "Second contact's relationship to you",
  room: "Hotel room preference on overnight trips",
  roomNotes:
    "If you want to share with a specific person, who? Other room requirements?",
  joined: "What year did you join FRC 2713?",
};

/** Lifecycle sheet columns the script needs, by tab. Found by header only. */
const LIFECYCLE_COLUMNS = {
  People: [
    "Person ID",
    "Legal First Name",
    "Preferred First Name",
    "Legal Middle Name",
    "Legal Last Name",
    "Legal Suffix",
    "Cell Phone",
    "Personal Email",
    "Official Email",
    "Mailing Address",
    "Pronouns",
    "Food Allergies / Requirements",
    "Medical / Special Needs Notes",
    "Employer",
    "Gender on ID",
    "Shirt Size",
    "Birthday",
    "Physical Accommodations Needed",
    "FIRST Rookie Season",
    "Season Joined FRC Team",
    "Room Preference",
    "Room Notes",
    "Active/Inactive",
  ],
  People_Roles: ["Person ID", "Role"],
  Mentor_Details: ["Person ID", "Media Release Scope"],
  Emergency_Contacts: [
    "Person ID",
    "Contact First Name",
    "Contact Last Name",
    "Cell Phone",
    "Email",
    "Relationship",
    "Rank",
    "CORI Expiry",
  ],
};

/** The dropdown lists, by their header on `Reference_Lists`. */
const LIST_HEADERS = {
  relationship: "Relationship",
  scope: "Media Release Scope",
  shirt: "Shirt Size",
  pronouns: "Pronouns (if a dropdown)",
  season: "Season",
};

const NO_IMAGE = "No recognizable image of me";
const PHOTO_ANSWERS = {
  "yes, you can use my name": "Any image containing me (unrestricted)",
  "no, please don't use my name": "Any image as long as I am not named",
};

/**
 * Where each question goes. This is also the list of what may be written:
 * `checkValue` refuses any tab and column that is not here or in CONTACT_RULES,
 * whatever the review tab has been edited to say. `live` columns are ones
 * hawk-mod reads (`SHEET_TABS` in src/domain/lifecycle/schema.ts).
 */
const FIELDS = [
  ["legalFirst", "People", "Legal First Name", "text", true],
  ["middle", "People", "Legal Middle Name", "text", false],
  ["legalLast", "People", "Legal Last Name", "text", true],
  ["suffix", "People", "Legal Suffix", "text", false],
  ["preferred", "People", "Preferred First Name", "text", true],
  ["pronouns", "People", "Pronouns", "pronouns", false],
  ["rookie", "People", "FIRST Rookie Season", "season", false],
  ["joined", "People", "Season Joined FRC Team", "season", false],
  ["employer", "People", "Employer", "text", false],
  ["phone", "People", "Cell Phone", "phone", false],
  ["personalEmail", "People", "Personal Email", "email", true],
  ["address", "People", "Mailing Address", "text", false],
  ["shirt", "People", "Shirt Size", "shirt", false],
  ["photos", "Mentor_Details", "Media Release Scope", "scope", false],
  ["food", "People", "Food Allergies / Requirements", "notes", false],
  ["medical", "People", "Medical / Special Needs Notes", "notes", false],
  [
    "accommodations",
    "People",
    "Physical Accommodations Needed",
    "notes",
    false,
  ],
  ["birthday", "People", "Birthday", "birthday", false],
  ["gender", "People", "Gender on ID", "gender", false],
  ["room", "People", "Room Preference", "text", false],
  ["roomNotes", "People", "Room Notes", "text", false],
].map(([question, tab, column, kind, live]) => ({
  question,
  tab,
  column,
  kind,
  live,
}));

const CONTACTS_TAB = "Emergency_Contacts";
/** Columns of a contact row, in the order the review tab lists them. */
const CONTACT_RULES = [
  { field: "First", column: "Contact First Name", kind: "text", live: false },
  { field: "Last", column: "Contact Last Name", kind: "text", live: false },
  { field: "Phone", column: "Cell Phone", kind: "phone", live: false },
  { field: "Email", column: "Email", kind: "email", live: true },
  {
    field: "Relationship",
    column: "Relationship",
    kind: "relationship",
    live: true,
  },
  { field: "Rank", column: "Rank", kind: "rank", live: true },
  { field: "Cori", column: "CORI Expiry", kind: "cori", live: true },
];

const SAMPLE_IDS = ["P0001", "P0002", "P0003"];
const TEAM_DOMAIN = "redhawkrobotics.org";

// ---------------------------------------------------------------- cells

/**
 * One cell, with its type kept. `text` is what is compared and shown: trimmed,
 * and `YYYY-MM-DD` for a date. `stamp` turns a Date into `YYYY-MM-DD HH:mm:ss`
 * in the time zone of the spreadsheet it came from; the two spreadsheets can
 * differ, so a calendar date is taken there and never from the moment itself.
 */
function toCell(raw, formula, stamp) {
  if (formula) return { kind: "formula", text: tidy(String(raw)) };
  if (raw === "" || raw === null || raw === undefined) {
    return { kind: "blank", text: "" };
  }
  if (Object.prototype.toString.call(raw) === "[object Date]") {
    const s = stamp(raw);
    return { kind: "date", text: s.slice(0, 10), stamp: s };
  }
  if (typeof raw === "number") return { kind: "number", text: String(raw) };
  if (typeof raw === "boolean") {
    return { kind: "boolean", text: raw ? "TRUE" : "FALSE" };
  }
  const text = tidy(String(raw));
  return text ? { kind: "text", text } : { kind: "blank", text: "" };
}

const BLANK_CELL = { kind: "blank", text: "" };

function tidy(s) {
  return s.replace(/\r\n?/g, "\n").trim();
}

function fold(s) {
  return tidy(s)
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/\s+/g, " ")
    .toLowerCase();
}

/**
 * When two addresses reach the same inbox. The same rule as `addressKey` in
 * src/domain/lifecycle/address.ts, and a test holds the two together. For
 * comparing only: what is written is what was typed.
 */
function mailKey(address) {
  const a = address.trim().toLowerCase();
  const at = a.lastIndexOf("@");
  if (at < 1) return a;
  const domain = a.slice(at + 1);
  if (domain !== "gmail.com" && domain !== "googlemail.com") return a;
  return a.slice(0, at).split("+")[0].replace(/\./g, "") + "@gmail.com";
}

/** As `sheet.ts` accepts one: printable ASCII, so no hidden characters. */
function isEmail(s) {
  return /^[\x20-\x7e]+$/.test(s) && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
}

function digits(s) {
  const d = s.replace(/\D/g, "");
  return d.length === 11 && d[0] === "1" ? d.slice(1) : d;
}

function isIsoDate(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

function ageOn(birthday, today) {
  const years = +today.slice(0, 4) - +birthday.slice(0, 4);
  return today.slice(5) < birthday.slice(5) ? years - 1 : years;
}

function fromList(text, list) {
  return list.find((v) => fold(v) === fold(text));
}

/**
 * Answers that mean an option the sheet words differently. The list had
 * `Spouse` until it became `Spouse/Partner`, and answers given before then
 * still say so. Used only when the answer itself is not on the list, and only
 * when the option is, so the script works before and after the rename.
 */
const RELATIONSHIP_ALIASES = {
  spouse: "Spouse/Partner",
  partner: "Spouse/Partner",
};

function relationshipFrom(text, list) {
  const alias = RELATIONSHIP_ALIASES[fold(text)];
  return fromList(text, list) || (alias && fromList(alias, list));
}

// -------------------------------------------------------------- seasons

/** The season starting in `year`: 2011 is `2011-12`. */
function seasonStarting(year) {
  return `${year}-${String((year + 1) % 100).padStart(2, "0")}`;
}

/**
 * The season a cell holds, or null. Sheets reads `2000-01` to `2011-12` as a
 * year and a month, so a date on the first of a month is turned back when the
 * month is the last two digits of the following year. Anything else is for a
 * person: a plain 2026 could be either of two seasons.
 */
function seasonFrom(cell, seasons) {
  if (cell.kind === "text") return fromList(cell.text, seasons) || null;
  if (cell.kind !== "date") return null;
  const [year, month, day] = cell.text.split("-").map(Number);
  if (day !== 1 || !cell.stamp.endsWith("00:00:00")) return null;
  if (month !== (year + 1) % 100) return null;
  return fromList(seasonStarting(year), seasons) || null;
}

// -------------------------------------------------- answers to proposals

/**
 * One answer as a proposed value and, if a person must look at it, why.
 * Null means there is nothing to propose.
 */
function convert(kind, cell, lists, today) {
  if (cell.kind === "blank") return null;
  if (cell.kind === "formula" || /^#[A-Z/0!?]+$/.test(cell.text)) {
    return {
      next: "",
      flag: "Google Sheets read this answer as a formula. Type it in by hand",
    };
  }
  const text = cell.text;
  if (kind === "season") {
    const season = seasonFrom(cell, lists.season);
    if (season) return { next: season, flag: "" };
    if (/^\d{4}$/.test(text)) {
      const year = Number(text);
      const maybe = [seasonStarting(year - 1), seasonStarting(year)];
      return {
        next: text,
        maybe,
        flag: `A plain year. Choose ${maybe[0]} or ${maybe[1]}`,
      };
    }
    return { next: text, flag: "Not a season on the list" };
  }
  if (kind === "birthday") {
    if (!isIsoDate(text)) return { next: text, flag: "Not a clear date" };
    if (text > today) return { next: text, flag: "This date is in the future" };
    const age = ageOn(text, today);
    if (age < 18 || age > 100) {
      return { next: text, flag: `Unlikely: this makes them ${age}` };
    }
    return { next: text, flag: "" };
  }
  if (cell.kind === "date" || cell.kind === "boolean") {
    return {
      next: "",
      flag: `Google Sheets read this answer as a ${
        cell.kind === "date" ? "date" : "true or false value"
      }. Type it in by hand`,
    };
  }
  if (kind === "pronouns" || kind === "shirt") {
    const listed = fromList(text, lists[kind]);
    return listed
      ? { next: listed, flag: "" }
      : { next: text, flag: "Not on the dropdown list" };
  }
  if (kind === "relationship") {
    const listed = relationshipFrom(text, lists.relationship);
    return listed
      ? { next: listed, flag: "" }
      : { next: "Other", flag: `They wrote: ${text}` };
  }
  if (kind === "scope") {
    const scope = PHOTO_ANSWERS[fold(text)];
    return scope
      ? { next: scope, flag: "" }
      : { next: "", flag: "Not one of the form's two answers" };
  }
  if (kind === "gender") {
    // The form offers `F (female)`, `M (male)` and `X`.
    const m = /^(f|m|x|female|male)( \((female|male)\))?$/i.exec(fold(text));
    return m
      ? { next: m[1][0].toUpperCase(), flag: "" }
      : { next: "", flag: "Not F, M or X. Type one of those" };
  }
  if (kind === "email") {
    if (!isEmail(text)) return { next: text, flag: "Not an email address" };
    return {
      next: text,
      flag: mailKey(text).endsWith("@" + TEAM_DOMAIN)
        ? "This is a team address, not a personal one"
        : "",
    };
  }
  if (kind === "phone") {
    return {
      next: text,
      flag: digits(text).length === 10 ? "" : "Not a 10-digit phone number",
    };
  }
  if (kind === "notes") {
    const parts = text.split(",").map(fold).filter(Boolean);
    return {
      next: text,
      flag:
        parts.length > 1 && parts.includes("none")
          ? "Says None and something else"
          : "",
    };
  }
  return { next: text, flag: "" };
}

/** Whether the sheet already says what the answer says. */
function alreadyThere(kind, current, proposal) {
  if (current.kind === "blank") return false;
  if (current.text === proposal.next) return true;
  if (kind === "phone") {
    const d = digits(proposal.next);
    return d !== "" && d === digits(current.text);
  }
  if (kind === "email") {
    return mailKey(current.text) === mailKey(proposal.next);
  }
  // A plain year the operator has already settled is not asked about again.
  if (kind === "season" && proposal.maybe) {
    return proposal.maybe.includes(current.text);
  }
  return false;
}

function joinFlags(...flags) {
  return flags.filter(Boolean).join(". ");
}

/** One proposed cell change, or null when there is nothing to change. */
function proposeCell(kind, current, answer, lists, today) {
  const proposal = convert(kind, answer, lists, today);
  if (!proposal || alreadyThere(kind, current, proposal)) return null;
  const overNote =
    kind === "notes" &&
    current.kind !== "blank" &&
    fold(proposal.next) === "none"
      ? "None would replace an existing note"
      : "";
  const flag = joinFlags(
    proposal.flag,
    overNote,
    current.kind === "formula" ? "The sheet has a formula in this cell" : ""
  );
  return {
    current: current.text,
    next: proposal.next,
    flag,
    tick: current.kind === "blank" && !flag && proposal.next !== "",
  };
}

// ------------------------------------------------------------- matching

function cellOf(row, column) {
  return row.cells[column] || BLANK_CELL;
}

function textOf(row, column) {
  return cellOf(row, column).text;
}

function personName(row) {
  const first =
    textOf(row, "Preferred First Name") || textOf(row, "Legal First Name");
  return tidy(`${first} ${textOf(row, "Legal Last Name")}`);
}

/**
 * Why nothing may be written for this Person ID, or null if it may. Asked when
 * the review is built and again before a write.
 */
function whyNot(personId, sheet) {
  const rows = sheet.People.filter((r) => textOf(r, "Person ID") === personId);
  if (!rows.length) return "is not on the People tab";
  if (rows.length > 1) return "is on the People tab twice";
  const roles = sheet.People_Roles.filter(
    (r) => textOf(r, "Person ID") === personId
  ).map((r) => textOf(r, "Role"));
  if (!roles.includes("Mentor")) return "does not have the Mentor role";
  if (roles.includes("Student")) return "is both a Student and a Mentor";
  const status = textOf(rows[0], "Active/Inactive");
  if (status === "Inactive") return "is Inactive";
  if (status !== "Active") return "has no Active/Inactive status";
  const details = sheet.Mentor_Details.filter(
    (r) => textOf(r, "Person ID") === personId
  );
  if (!details.length) return "has no Mentor_Details row";
  if (details.length > 1) return "has two Mentor_Details rows";
  return null;
}

/** Every Person ID an address leads to: Official or Personal Email. */
function peopleAt(address, sheet) {
  const key = mailKey(address);
  const ids = new Set();
  const look = (rows, column) => {
    for (const r of rows) {
      const id = textOf(r, "Person ID");
      const held = textOf(r, column);
      if (id && !SAMPLE_IDS.includes(id) && held && mailKey(held) === key) {
        ids.add(id);
      }
    }
  };
  look(sheet.People, "Official Email");
  look(sheet.People, "Personal Email");
  return ids;
}

/** Mentors whose name is close. A hint for the operator, never a match. */
function similarMentors(first, last, sheet) {
  if (!last) return [];
  const mentors = new Set(
    sheet.People_Roles.filter((r) => textOf(r, "Role") === "Mentor").map((r) =>
      textOf(r, "Person ID")
    )
  );
  return sheet.People.filter((r) => {
    const names = ["Legal First Name", "Preferred First Name"].map((c) =>
      fold(textOf(r, c))
    );
    return (
      mentors.has(textOf(r, "Person ID")) &&
      fold(textOf(r, "Legal Last Name")) === fold(last) &&
      (!first || names.some((n) => n && n[0] === fold(first)[0]))
    );
  }).map((r) => textOf(r, "Person ID"));
}

/**
 * Responses in, one response per person out, and the ones that matched nobody.
 * A response is `{ row, cells }` with cells keyed as in QUESTIONS.
 */
function matchResponses(responses, sheet) {
  const unmatched = [];
  const byPerson = new Map();
  for (const response of responses) {
    const cells = Object.values(response.cells);
    if (cells.every((c) => c.kind === "blank")) continue;
    const say = (reason) =>
      unmatched.push({
        row: response.row,
        name: tidy(
          `${textOf(response, "legalFirst")} ${textOf(response, "legalLast")}`
        ),
        reason,
        hint: similarMentors(
          textOf(response, "legalFirst"),
          textOf(response, "legalLast"),
          sheet
        )
          .map((id) => `Similar name: ${id}`)
          .join(". "),
      });
    const addresses = ["accountEmail", "personalEmail"]
      .map((q) => textOf(response, q))
      .filter(Boolean);
    const ids = new Set();
    for (const a of addresses) {
      for (const id of peopleAt(a, sheet)) ids.add(id);
    }
    if (!ids.size) {
      say("Neither email address is on the lifecycle sheet");
      continue;
    }
    if (ids.size > 1) {
      say(`The email addresses lead to ${[...ids].sort().join(" and ")}`);
      continue;
    }
    const [personId] = ids;
    const problem = whyNot(personId, sheet);
    if (problem) {
      say(`${personId} ${problem}`);
      continue;
    }
    byPerson.set(personId, [
      ...(byPerson.get(personId) || []),
      { response, say },
    ]);
  }

  const matched = [];
  for (const [personId, all] of byPerson) {
    const stamps = all.map((x) => cellOf(x.response, "timestamp"));
    if (all.length > 1 && stamps.some((s) => s.kind !== "date")) {
      for (const x of all) {
        x.say(`${personId} has several responses and one has no clear time`);
      }
      continue;
    }
    // On a tie the lower row wins: Forms adds each new response at the bottom.
    const newest = all.reduce((a, b) =>
      (cellOf(b.response, "timestamp").stamp || "") >=
      (cellOf(a.response, "timestamp").stamp || "")
        ? b
        : a
    );
    matched.push({
      personId,
      response: newest.response,
      rows: all.map((x) => x.response.row),
    });
  }
  matched.sort((a, b) => (a.personId < b.personId ? -1 : 1));
  unmatched.sort((a, b) => a.row - b.row);
  return { matched, unmatched };
}

// ------------------------------------------------------------- contacts

function contactName(row) {
  return tidy(
    `${textOf(row, "Contact First Name")} ${textOf(row, "Contact Last Name")}`
  );
}

/** Whether a contact row is the contact described, by email or name and phone. */
function isSameContact(row, email, name, phone) {
  const held = textOf(row, "Email");
  if (email && held && mailKey(held) === mailKey(email)) return true;
  return (
    name !== "" &&
    digits(phone) !== "" &&
    fold(contactName(row)) === fold(name) &&
    digits(textOf(row, "Cell Phone")) === digits(phone)
  );
}

/**
 * The CORI Expiry a new row for this address must carry: the date its other
 * rows agree on, or blank. `agreed` is false when they do not agree.
 */
function coriFor(email, contactRows) {
  const dates = new Set(
    contactRows
      .filter(
        (r) =>
          email &&
          textOf(r, "Email") &&
          mailKey(textOf(r, "Email")) === mailKey(email)
      )
      .map((r) => textOf(r, "CORI Expiry"))
  );
  const [date = ""] = dates;
  const agreed = dates.size < 2 && (date === "" || isIsoDate(date));
  return { date: agreed ? date : "", agreed, dates: [...dates] };
}

function planContact(which, person, sheet, lists, today) {
  const { personId, response } = person;
  const answer = (field) => cellOf(response, `c${which}${field}`);
  const fields = ["First", "Last", "Phone", "Email", "Relationship"];
  if (fields.every((f) => answer(f).kind === "blank")) return {};

  const mine = sheet[CONTACTS_TAB].filter(
    (r) => textOf(r, "Person ID") === personId
  );
  const name = tidy(`${answer("First").text} ${answer("Last").text}`);
  const email = answer("Email").text;
  const phone = answer("Phone").text;
  const label = which === 1 ? "first" : "second";
  const hits = mine.filter((r) => isSameContact(r, email, name, phone));
  if (hits.length > 1) {
    return {
      note: `The ${label} emergency contact matches more than one row. Update it by hand`,
    };
  }

  if (hits.length === 1) {
    const row = hits[0];
    const held = contactName(row);
    // A contact has no ID, so its name finds the row again at write time.
    if (mine.filter((r) => contactName(r) === held).length > 1) {
      return {
        row: row.row,
        note: `The ${label} emergency contact has the same name as another row. Update it by hand`,
      };
    }
    const changes = [];
    for (const rule of CONTACT_RULES) {
      if (!fields.includes(rule.field)) continue;
      const cell = proposeCell(
        rule.kind,
        cellOf(row, rule.column),
        answer(rule.field),
        lists,
        today
      );
      if (!cell) continue;
      const warnings = [];
      if (textOf(row, "Rank") === "99") {
        warnings.push("This contact is ranked 99, do not contact");
      }
      if (rule.field === "Email") {
        const there = coriFor(
          cell.next,
          sheet[CONTACTS_TAB].filter((r) => r !== row)
        );
        const others = there.dates.length > 0;
        if (
          others
            ? !there.agreed || there.date !== textOf(row, "CORI Expiry")
            : textOf(row, "CORI Expiry") !== ""
        ) {
          warnings.push(
            "CORI Expiry goes with the email address. Check it is still right"
          );
        }
      }
      const flag = joinFlags(cell.flag, ...warnings);
      changes.push({
        ...cell,
        flag,
        tick: cell.tick && !flag,
        tab: CONTACTS_TAB,
        column: rule.column,
        live: rule.live,
        contact: held,
        group: "",
      });
    }
    return { row: row.row, changes };
  }

  // The same name with a different phone and email could be the same person.
  const sameName =
    name !== "" && mine.some((r) => fold(contactName(r)) === fold(name));
  if (sameName && !digits(phone) && !email) {
    return {
      note: `The ${label} emergency contact has only a name, and it is already on the sheet`,
    };
  }

  // Nobody like this yet: one new row, written or skipped as a whole.
  const cori = coriFor(email, sheet[CONTACTS_TAB]);
  const group = `${personId} new contact ${which}`;
  const changes = CONTACT_RULES.map((rule) => {
    let next = "";
    let flag = "";
    if (rule.field === "Rank") {
      if (mine.length) flag = "Fill in a Rank";
      else next = String(which);
    } else if (rule.field === "Cori") {
      next = cori.date;
      if (!cori.agreed) {
        flag = "Other rows for this email address have different dates";
      }
    } else {
      const p = convert(rule.kind, answer(rule.field), lists, today);
      if (p) ({ next, flag } = p);
    }
    return {
      current: "",
      next,
      flag,
      tick: false,
      tab: CONTACTS_TAB,
      column: rule.column,
      live: rule.live,
      contact: name,
      group,
    };
  });
  const head = changes[0];
  head.flag = joinFlags(
    head.flag,
    name ? "" : "No name",
    sameName ? "They already have a contact with this name" : "",
    phone || email ? "" : "Neither a phone number nor an email address"
  );
  head.tick = changes.every((c) => !c.flag);
  return { changes };
}

// ----------------------------------------------------------- the review

/**
 * Everything the review tab shows. `sheet` is the lifecycle tabs as
 * `{ row, cells }` lists, `lists` the dropdown values, `today` a YYYY-MM-DD.
 * A change with `note` set is there to be read and can never be written.
 */
function planReview(responses, sheet, lists, today) {
  const { matched, unmatched } = matchResponses(responses, sheet);
  const changes = [];
  for (const person of matched) {
    const { personId, response, rows } = person;
    const find = (tab) =>
      sheet[tab].find((r) => textOf(r, "Person ID") === personId);
    const name = personName(find("People"));
    const add = (change) =>
      changes.push({
        contact: "",
        group: "",
        note: false,
        live: false,
        ...change,
        personId,
        name,
      });
    const note = (tab, column, flag, current = "") =>
      add({ tab, column, flag, current, next: "", tick: false, note: true });

    if (rows.length > 1) {
      note(
        "",
        "",
        `Sent ${rows.length} responses. This is the newest, from row ${response.row}`
      );
    }
    for (const field of FIELDS) {
      const answer = cellOf(response, field.question);
      const current = cellOf(find(field.tab), field.column);
      if (
        field.question === "preferred" &&
        fold(answer.text) === fold(textOf(response, "legalFirst"))
      ) {
        continue;
      }
      if (field.kind === "scope" && fold(current.text) === fold(NO_IMAGE)) {
        if (answer.kind !== "blank") {
          note(
            field.tab,
            field.column,
            "Kept. The form does not offer this choice, so it was not withdrawn",
            current.text
          );
        }
        continue;
      }
      const cell = proposeCell(field.kind, current, answer, lists, today);
      if (cell) {
        add({
          ...cell,
          tab: field.tab,
          column: field.column,
          live: field.live,
        });
      }
    }

    const wantsSecond = !/^no\b/i.test(textOf(response, "second"));
    const first = planContact(1, person, sheet, lists, today);
    let second = wantsSecond ? planContact(2, person, sheet, lists, today) : {};
    const same =
      (second.row !== undefined && second.row === first.row) ||
      (second.changes &&
        second.changes.some((c) => c.group) &&
        isSameContact(
          {
            cells: {
              "Contact First Name": cellOf(response, "c1First"),
              "Contact Last Name": cellOf(response, "c1Last"),
              "Cell Phone": cellOf(response, "c1Phone"),
              Email: cellOf(response, "c1Email"),
            },
          },
          textOf(response, "c2Email"),
          tidy(`${textOf(response, "c2First")} ${textOf(response, "c2Last")}`),
          textOf(response, "c2Phone")
        ));
    if (same) {
      second = {
        note: "The second emergency contact looks the same as the first, so it was left out",
      };
    }
    for (const plan of [first, second]) {
      if (plan.note) note(CONTACTS_TAB, "", plan.note);
      for (const c of plan.changes || []) add(c);
    }
  }
  return { changes, unmatched, people: matched.length };
}

// ------------------------------------------------------------ the write

/**
 * A new value from the review tab, checked again because the operator can type
 * anything there. Returns what to write, or why not, without quoting it.
 */
function checkValue(tab, column, text, lists, today) {
  const no = (reason) => ({ ok: false, reason });
  const yes = (type, value) => ({ ok: true, type, value });
  const rule =
    tab === CONTACTS_TAB
      ? CONTACT_RULES.find((r) => r.column === column)
      : FIELDS.find((f) => f.tab === tab && f.column === column);
  if (!rule) return no("this script never writes that column");
  const next = tidy(text);
  if (!next)
    return no("the new value is blank, and a blank never clears a cell");
  switch (rule.kind) {
    case "pronouns":
    case "shirt":
    case "relationship":
    case "scope":
    case "season":
      // Exact, as the sheet's own dropdown rule will be.
      return lists[rule.kind].includes(next)
        ? yes("text", next)
        : no("the new value is not on the dropdown list");
    case "gender":
      return /^[FMX]$/.test(next)
        ? yes("text", next)
        : no("the new value is not F, M or X");
    case "email":
      return isEmail(next)
        ? yes("text", next)
        : no("the new value is not an email address");
    case "birthday":
      if (!isIsoDate(next)) return no("the new value is not a YYYY-MM-DD date");
      return next > today
        ? no("the new value is a future date")
        : yes("date", next);
    case "cori":
      return isIsoDate(next)
        ? yes("date", next)
        : no("CORI Expiry is not a YYYY-MM-DD date");
    case "rank":
      return /^[1-9]\d?$/.test(next)
        ? yes("number", Number(next))
        : no("Rank is not a whole number from 1 to 99");
    default:
      return yes("text", next);
  }
}

/**
 * Whether to write one ticked change, given the cell as it is this moment.
 * `line` is the review line; `cell` was read just now.
 */
function decideCell(line, cell, lists, today) {
  const no = (reason) => ({ ok: false, reason });
  if (line.tab === CONTACTS_TAB) {
    if (line.column === "Rank") return no("an existing Rank is never changed");
    if (line.column === "CORI Expiry") {
      return no("an existing CORI Expiry is never changed");
    }
  }
  if (cell.kind === "formula") return no("the cell holds a formula");
  if (
    line.column === "Media Release Scope" &&
    fold(cell.text) === fold(NO_IMAGE)
  ) {
    return no(
      "they asked for no recognizable image, and the form can't undo it"
    );
  }
  const checked = checkValue(line.tab, line.column, line.next, lists, today);
  if (!checked.ok) return checked;
  if (cell.text !== tidy(line.current)) {
    return no("the cell has changed since the review was built");
  }
  if (cell.text === String(checked.value)) {
    return no("the cell already says this");
  }
  return checked;
}

/**
 * Whether to add one new contact row. `lines` are its review lines and
 * `contactRows` the whole Emergency_Contacts tab as it is this moment.
 */
function decideContact(personId, lines, contactRows, lists, today) {
  const no = (reason) => ({ ok: false, reason });
  const values = {};
  for (const rule of CONTACT_RULES) {
    const found = lines.filter((l) => l.column === rule.column);
    if (found.length !== 1) return no("its lines on the review tab changed");
    const text = tidy(found[0].next);
    if (!text) continue;
    const checked = checkValue(CONTACTS_TAB, rule.column, text, lists, today);
    if (!checked.ok) return no(`${rule.column}: ${checked.reason}`);
    values[rule.column] = checked;
  }
  const value = (column) => (values[column] ? values[column].value : "");
  const name = tidy(
    `${value("Contact First Name")} ${value("Contact Last Name")}`
  );
  const email = value("Email");
  const phone = value("Cell Phone");
  if (!name) return no("the contact has no name");
  if (!phone && !email) {
    return no("the contact has neither a phone number nor an email address");
  }
  if (!values.Rank) return no("Rank is blank. Fill it in, then write again");

  const mine = contactRows.filter((r) => textOf(r, "Person ID") === personId);
  if (mine.some((r) => isSameContact(r, email, name, phone))) {
    return no("this contact is already on the sheet");
  }
  const rank = String(values.Rank.value);
  if (rank !== "99" && mine.some((r) => textOf(r, "Rank") === rank)) {
    return no("another contact of theirs already has that Rank");
  }
  const cori = coriFor(email, contactRows);
  const date = value("CORI Expiry");
  if (cori.agreed ? date !== cori.date : date && !cori.dates.includes(date)) {
    return no(
      "CORI Expiry can only be copied from the contact's other rows. Build the review again"
    );
  }
  return { ok: true, values };
}

/** Where each header is, or what is wrong. Exact, after trimming the ends. */
function locate(headerRow, wanted) {
  const found = headerRow.map((h) => String(h).trim());
  const at = {};
  const problems = [];
  for (const header of wanted) {
    const first = found.indexOf(header);
    if (first === -1) problems.push(`no column "${header}"`);
    else if (found.indexOf(header, first + 1) !== -1) {
      problems.push(`"${header}" appears twice`);
    }
    at[header] = first;
  }
  return { at, problems };
}
