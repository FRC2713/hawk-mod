import type { IsoDate } from "../dates.js";
import { addressKey } from "./address.js";
import { shortName } from "./labels.js";
import type { Header, SheetData, SheetRow, SheetTab } from "./schema.js";

/**
 * What the lifecycle sheet says about one person, reassembled from its tabs.
 *
 * Vocabulary is the sheet's, not the roster's: `Mentor` here is a sheet role,
 * and becomes a roster `adult` only in the roster sync. Volunteers and alumni
 * are people here and nowhere in hawk-mod's roster — they are not in Slack.
 *
 * A `Functional Account` is not a person at all: it is a Google account that
 * belongs to the team, used by several people or only by software (#95). It
 * has a row so that the sheet accounts for it, and is never on the roster.
 */
export const SHEET_ROLES = [
  "Mentor",
  "Volunteer",
  "Alumni",
  "Student",
  "Functional Account",
] as const;
export type SheetRole = (typeof SHEET_ROLES)[number];

export const ADMIN_ROLES = ["Groups Admin", "Help Desk Admin"] as const;
export type AdminRole = (typeof ADMIN_ROLES)[number];

/**
 * `unknown` is a blank or unrecognised Active/Inactive cell. It is kept
 * distinct rather than defaulted either way: defaulting to active would put a
 * departed person back into groups, defaulting to inactive would pull a current
 * one out. Each consumer decides what unknown means for it.
 */
export type SheetStatus = "active" | "inactive" | "unknown";

export type MentorDetails = {
  /** Sheet row this came from, so a problem can point at it. */
  row: number;
  /** Blocking: Youth Protection Training. Annual, to 1 August. */
  yptExpiry: IsoDate | null;
  /** Blocking: FIRST's background screening. Three years. */
  screeningExpiry: IsoDate | null;
  /** Blocking: CORI + fingerprints (Massachusetts). Three years. */
  coriExpiry: IsoDate | null;
  /** Reported only. */
  consentReleaseExpiry: IsoDate | null;
  /** Reported only. */
  dataPrivacyExpiry: IsoDate | null;
  /** Reported only; a one-time badge, so a completion date. */
  mentorReadyCompleted: IsoDate | null;
  lead: boolean;
  ra: boolean;
};

export type StudentDetails = {
  /** Sheet row this came from, so a problem can point at it. */
  row: number;
  lead: boolean;
  slackConsentExpiry: IsoDate | null;
  /**
   * The June they graduate, for the grade groups only (`grades.ts`). Null
   * when blank or not a year.
   */
  graduationYear: number | null;
};

export type SheetPerson = {
  /** `P####`. The only key; never reused. */
  personId: string;
  /** Their `People` row, so a write-back can find the cell. */
  row: number;
  /** Preferred first name (else legal) and legal last name. */
  name: string;
  /**
   * `Alex S.`: the same first name and the last name's initial, built from
   * the two cells rather than from `name`, whose last name may be several
   * words. What the previews print (`labels.ts`). Null when the row has no
   * name, so a report never prints the Person ID twice.
   */
  shortName: string | null;
  /**
   * The team address: a mentor's RHR email, a student's school email, a
   * Functional Account's own address. Null
   * when blank or malformed, and never filled from Personal Email. A
   * graduate's row may still carry the one they had, which is how offboarding
   * knows what they left behind.
   */
  officialEmail: string | null;
  /**
   * Official Email is not on the domain their role calls for. Reported for
   * all three roles. A student's still works (the few exceptions are entered by
   * hand); a mentor's is not used to add or invite them anywhere: see
   * `groupAddress`.
   */
  offDomain: boolean;
  personalEmail: string | null;
  /** Filled in by hawk-mod, or typed by hand and then trusted. */
  slackUserId: string | null;
  status: SheetStatus;
  roles: SheetRole[];
  mentor: MentorDetails | null;
  student: StudentDetails | null;
  adminRoles: AdminRole[];
  /**
   * Addresses of this person's `Parent/Guardian` contacts, lower-cased, not
   * counting any ranked 99 ("on file, not to be contacted"). Kept for
   * everyone; only an Active student's are put in grp-parents.
   */
  parentEmails: string[];
};

/** The Emergency_Contacts relationship that makes a contact a parent. */
export const PARENT_RELATIONSHIP = "Parent/Guardian";

/** The sheet's Rank for "on file, but not to be contacted". */
export const DO_NOT_CONTACT_RANK = "99";

/**
 * Something wrong with the sheet that a person should fix. Names a Person ID
 * and a cell, never a value: these are printed and will be posted, and the
 * value might be a minor's email.
 */
export type SheetProblem = {
  personId: string | null;
  tab: SheetTab;
  row: number;
  message: string;
};

/**
 * An emergency contact, with the CORI expiry the sheet records for them
 * (#63). Contacts are not people here: one is an address on
 * `Emergency_Contacts`, and the same contact can be listed under several
 * people — a parent of siblings, a mentor's spouse who is also a student's
 * parent — with a `CORI Expiry` cell under each. Rows are matched by
 * `addressKey`, as the groups compare them. Every relationship and rank is
 * read alike: CORI is mostly parents', but anyone listed may have it.
 *
 * Read, and used for nothing yet: what a contact's CORI is for is a decision
 * still to make, so nothing may change who joins a group, who counts as a
 * screened adult, or what alerts fire because of it.
 */
export type SheetContact = {
  /** As the first row listing them spells it, lower-cased. */
  email: string;
  /**
   * Null when blank or malformed, and when the contact's rows disagree —
   * including one blank where another has a date. Which cell is right is for
   * a person to say, and a guess must never be the later date.
   */
  coriExpiry: IsoDate | null;
  /** Every row listing them, so a report can point at the cells. */
  rows: { personId: string; row: number }[];
};

export type ParsedSheet = {
  people: SheetPerson[];
  /** Every Emergency_Contacts row with an email, one entry per contact. */
  contacts: SheetContact[];
  problems: SheetProblem[];
};

/**
 * P0001–P0003 are the sheet's own placeholder rows, and the sheet says those
 * IDs are never reused. Reading them as people would put "Maya Johnson" in
 * grp-students.
 */
export const SAMPLE_PERSON_IDS: ReadonlySet<string> = new Set([
  "P0001",
  "P0002",
  "P0003",
]);

/** The domain each role's Official Email belongs on, lower-cased. */
export type OfficialDomains = {
  /** Mentors: the team's Google Workspace. */
  team: string;
  /** Students: the one school the team works with (Rachel, 2026-12-27). */
  school: string;
};

const PERSON_ID = /^P\d{4}$/;
const SLACK_ID = /^[UW][A-Z0-9]{2,}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/**
 * Printable ASCII only. `\s` does not cover a zero-width space, and a pasted
 * address can carry one that nothing on screen shows: Google then treats it
 * as an address with no account behind it, and the add fails with nothing
 * visibly wrong in the cell.
 */
const PLAIN = /^[\x20-\x7e]+$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Enough of a row to point a problem at it. */
type RowRef = { readonly _row: number };

/** Collects problems for one parse; the helpers below report through it. */
class Problems {
  readonly list: SheetProblem[] = [];
  add(tab: SheetTab, row: number, personId: string | null, message: string) {
    this.list.push({ tab, row, personId, message });
  }
}

function date(
  raw: string,
  column: string,
  tab: SheetTab,
  row: RowRef,
  personId: string,
  problems: Problems
): IsoDate | null {
  if (raw === "") return null;
  if (ISO_DATE.test(raw)) {
    const [y, m, d] = raw.split("-").map(Number) as [number, number, number];
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d) return raw;
  }
  problems.add(tab, row._row, personId, `${column} is not a YYYY-MM-DD date`);
  return null;
}

function email(
  raw: string,
  column: string,
  tab: SheetTab,
  row: RowRef,
  personId: string,
  problems: Problems
): string | null {
  if (raw === "") return null;
  if (!PLAIN.test(raw)) {
    problems.add(
      tab,
      row._row,
      personId,
      `${column} has a hidden or non-ASCII character; retype it`
    );
    return null;
  }
  if (EMAIL.test(raw)) return raw.toLowerCase();
  problems.add(tab, row._row, personId, `${column} is not an email address`);
  return null;
}

function slackId(
  raw: string,
  tab: SheetTab,
  row: RowRef,
  personId: string,
  problems: Problems
): string | null {
  if (raw === "") return null;
  if (SLACK_ID.test(raw)) return raw;
  problems.add(tab, row._row, personId, "Slack User ID is not a Slack user ID");
  return null;
}

/** A four-digit year. Whether it is a plausible one depends on the day. */
function year(
  raw: string,
  column: string,
  tab: SheetTab,
  row: RowRef,
  personId: string,
  problems: Problems
): number | null {
  if (raw === "") return null;
  if (/^\d{4}$/.test(raw)) return Number(raw);
  problems.add(tab, row._row, personId, `${column} is not a four-digit year`);
  return null;
}

/** Blank reads as N, per the sheet's own default for these flags. */
function yesNo(
  raw: string,
  column: string,
  tab: SheetTab,
  row: RowRef,
  personId: string,
  problems: Problems
): boolean {
  if (raw === "Y") return true;
  if (raw === "N" || raw === "") return false;
  problems.add(tab, row._row, personId, `${column} is not Y or N`);
  return false;
}

/**
 * Rows of an extension tab, keyed by Person ID. A malformed ID, a sample ID, an
 * ID the People tab does not have, or a second row for the same person is a
 * problem and the row is skipped — the first row for a person wins.
 */
function keyed<T extends SheetTab>(
  tab: T,
  rows: SheetRow<T>[],
  known: ReadonlySet<string>,
  problems: Problems,
  { unique }: { unique: boolean }
): Map<string, SheetRow<T>[]> {
  const byId = new Map<string, SheetRow<T>[]>();
  for (const row of rows) {
    const id = (row as unknown as { "Person ID": string })["Person ID"];
    if (id === "" || SAMPLE_PERSON_IDS.has(id)) continue;
    if (!known.has(id)) {
      problems.add(
        tab,
        row._row,
        PERSON_ID.test(id) ? id : null,
        "Person ID is not on the People tab"
      );
      continue;
    }
    const existing = byId.get(id);
    if (existing && unique) {
      problems.add(tab, row._row, id, `second ${tab} row for this person`);
      continue;
    }
    byId.set(id, [...(existing ?? []), row]);
  }
  return byId;
}

/** The People columns that replaced a pair on the details tabs (#100). */
type PeopleColumn = "Official Email" | "Slack User ID";

/** One contact row's CORI Expiry cell, kept apart from a missing one. */
type CoriCell =
  { kind: "blank" } | { kind: "malformed" } | { kind: "date"; date: IsoDate };

function isBlank(row: object): boolean {
  return Object.entries(row).every(([k, v]) => k === "_row" || v === "");
}

/**
 * Sheet rows in, people and problems out. Pure: no Google, no database.
 *
 * A problem never stops the parse — one typo must not block the sync for the
 * whole team. The row or cell in question is skipped or read as blank, and the
 * problem is reported, so the result is always "what the sheet clearly says"
 * plus a list of what it did not say clearly. A shape problem (a missing
 * column) is different, and is refused before this runs.
 */
export function parseSheet(
  data: SheetData,
  domains: OfficialDomains
): ParsedSheet {
  const problems = new Problems();

  // People first: every other tab hangs off a Person ID this tab defines.
  const people = new Map<string, SheetPerson>();
  const peopleRows = new Map<string, SheetRow<"People">>();
  let sawSample = false;
  for (const row of data.People) {
    if (isBlank(row)) continue;
    const id = row["Person ID"];
    if (SAMPLE_PERSON_IDS.has(id)) {
      sawSample = true;
      continue;
    }
    if (!PERSON_ID.test(id)) {
      problems.add("People", row._row, null, "Person ID is not P####");
      continue;
    }
    if (people.has(id)) {
      problems.add("People", row._row, id, "Person ID appears twice");
      continue;
    }
    const first = row["Preferred First Name"] || row["Legal First Name"];
    const name = [first, row["Legal Last Name"]].filter(Boolean).join(" ");
    if (!name) problems.add("People", row._row, id, "no name");
    const rawStatus = row["Active/Inactive"];
    const status: SheetStatus =
      rawStatus === "Active"
        ? "active"
        : rawStatus === "Inactive"
          ? "inactive"
          : "unknown";
    if (status === "unknown") {
      problems.add(
        "People",
        row._row,
        id,
        "Active/Inactive is blank or unknown"
      );
    }
    peopleRows.set(id, row);
    people.set(id, {
      personId: id,
      row: row._row,
      name: name || id,
      shortName: shortName(first, row["Legal Last Name"]),
      officialEmail: email(
        row["Official Email"],
        "Official Email",
        "People",
        row,
        id,
        problems
      ),
      offDomain: false, // Once their roles are known, below.
      personalEmail: email(
        row["Personal Email"],
        "Personal Email",
        "People",
        row,
        id,
        problems
      ),
      slackUserId: slackId(row["Slack User ID"], "People", row, id, problems),
      status,
      roles: [],
      mentor: null,
      student: null,
      adminRoles: [],
      parentEmails: [],
    });
  }
  if (sawSample) {
    problems.add(
      "People",
      0,
      null,
      "sample people P0001–P0003 are still in the sheet; they are ignored, " +
        "and the sheet says to delete them"
    );
  }
  const known = new Set(people.keys());

  /**
   * While the addresses and Slack User IDs move to People (#100), the old
   * cells are still read, to say where they disagree with the new ones — by
   * Person ID and row, never by value. Nothing else reads them. A blank old
   * cell is no disagreement: new values are only ever entered on People.
   */
  const compareWithOld = (
    tab: "Mentor_Details" | "Student_Details",
    row: number,
    personId: string,
    oldColumn: string,
    old: string,
    column: PeopleColumn
  ) => {
    const now = peopleRows.get(personId)![column];
    if (old === "" || old.toLowerCase() === now.toLowerCase()) return;
    const where = `${column} on People row ${people.get(personId)!.row}`;
    problems.add(
      tab,
      row,
      personId,
      now === ""
        ? `${oldColumn} is filled in here, but ${where} is blank; hawk-mod reads only People`
        : `${oldColumn} here differs from ${where}; hawk-mod reads only People`
    );
  };

  for (const [id, rows] of keyed(
    "People_Roles",
    data.People_Roles.filter((r) => !isBlank(r)),
    known,
    problems,
    { unique: false }
  )) {
    const person = people.get(id)!;
    for (const row of rows) {
      const role = row.Role as SheetRole;
      if (!SHEET_ROLES.includes(role)) {
        problems.add("People_Roles", row._row, id, "Role is not a known role");
      } else if (!person.roles.includes(role)) {
        person.roles.push(role);
      }
    }
  }

  for (const [id, [row]] of keyed(
    "Mentor_Details",
    data.Mentor_Details.filter((r) => !isBlank(r)),
    known,
    problems,
    { unique: true }
  )) {
    const tab = "Mentor_Details";
    const r = row!;
    const d = (column: Header<"Mentor_Details">) =>
      date(r[column], column, tab, r, id, problems);
    const old = (column: "RHR Email" | "Slack User ID", now: PeopleColumn) =>
      compareWithOld(tab, r._row, id, column, r[column], now);
    old("RHR Email", "Official Email");
    old("Slack User ID", "Slack User ID");
    people.get(id)!.mentor = {
      row: r._row,
      yptExpiry: d("YPT Expiry"),
      screeningExpiry: d("Background Screening Expiry"),
      coriExpiry: d("CORI Expiry"),
      consentReleaseExpiry: d("Consent & Release Expiry"),
      dataPrivacyExpiry: d("Data Privacy Expiry"),
      mentorReadyCompleted: d("Mentor Ready Completed"),
      lead: yesNo(
        r["Mentor Lead (Y/N)"],
        "Mentor Lead (Y/N)",
        tab,
        r,
        id,
        problems
      ),
      ra: yesNo(r["RA (Y/N)"], "RA (Y/N)", tab, r, id, problems),
    };
  }

  for (const [id, [row]] of keyed(
    "Student_Details",
    data.Student_Details.filter((r) => !isBlank(r)),
    known,
    problems,
    { unique: true }
  )) {
    const tab = "Student_Details";
    const r = row!;
    const old = (column: "School Email" | "Slack User ID", now: PeopleColumn) =>
      compareWithOld(tab, r._row, id, column, r[column], now);
    old("School Email", "Official Email");
    old("Slack User ID", "Slack User ID");
    people.get(id)!.student = {
      row: r._row,
      lead: yesNo(
        r["Student Lead (Y/N)"],
        "Student Lead (Y/N)",
        tab,
        r,
        id,
        problems
      ),
      slackConsentExpiry: date(
        r["Slack Consent Expiry"],
        "Slack Consent Expiry",
        tab,
        r,
        id,
        problems
      ),
      graduationYear: year(
        r["Graduation Year"],
        "Graduation Year",
        tab,
        r,
        id,
        problems
      ),
    };
  }

  for (const [id, rows] of keyed(
    "Mentor_Admin_Roles",
    data.Mentor_Admin_Roles.filter((r) => !isBlank(r)),
    known,
    problems,
    { unique: false }
  )) {
    const person = people.get(id)!;
    for (const row of rows) {
      const role = row["Admin Role"] as AdminRole;
      if (!ADMIN_ROLES.includes(role)) {
        problems.add(
          "Mentor_Admin_Roles",
          row._row,
          id,
          "Admin Role is not a known admin role"
        );
      } else if (!person.adminRoles.includes(role)) {
        person.adminRoles.push(role);
      }
    }
  }

  // Every contact is read for CORI; only Parent/Guardian rows for
  // grp-parents — the tab covers every person's contacts, spouses and
  // friends included.
  const contactRows = new Map<
    string,
    { email: string; personId: string; row: number; cori: CoriCell }[]
  >();
  for (const [id, rows] of keyed(
    "Emergency_Contacts",
    data.Emergency_Contacts.filter((r) => !isBlank(r)),
    known,
    problems,
    { unique: false }
  )) {
    const tab = "Emergency_Contacts";
    const person = people.get(id)!;
    for (const r of rows) {
      const address = email(r.Email, "Email", tab, r, id, problems);
      const rank = r.Rank;
      if (
        r.Relationship === PARENT_RELATIONSHIP &&
        rank !== DO_NOT_CONTACT_RANK
      ) {
        // A garbled rank might have meant 99, and a mailing list is contact,
        // so it is left out and reported. A blank one says nothing either way.
        if (rank !== "" && !/^\d+$/.test(rank)) {
          problems.add(tab, r._row, id, "Rank is not a number");
        } else if (address && !person.parentEmails.includes(address)) {
          person.parentEmails.push(address);
        }
      }

      const raw = r["CORI Expiry"];
      const d = date(raw, "CORI Expiry", tab, r, id, problems);
      if (!address) {
        // A malformed Email is already reported; a missing one is reported
        // here, since without it the date belongs to nobody.
        if (raw !== "" && r.Email === "") {
          problems.add(tab, r._row, id, "CORI Expiry but no Email");
        }
        continue;
      }
      const cori: CoriCell =
        raw === ""
          ? { kind: "blank" }
          : d
            ? { kind: "date", date: d }
            : { kind: "malformed" };
      const key = addressKey(address);
      contactRows.set(key, [
        ...(contactRows.get(key) ?? []),
        { email: address, personId: id, row: r._row, cori },
      ]);
    }
  }

  const contacts: SheetContact[] = [];
  for (const rows of contactRows.values()) {
    const where = rows.map((x) => ({ personId: x.personId, row: x.row }));
    const dates = new Set(
      rows.map((x) => (x.cori.kind === "date" ? x.cori.date : ""))
    );
    let coriExpiry: IsoDate | null = null;
    // A malformed cell is already a problem of its own, and makes the contact
    // not current; saying the rows also disagree would say it twice.
    if (!rows.some((x) => x.cori.kind === "malformed")) {
      if (dates.size === 1) {
        coriExpiry = [...dates][0] || null;
      } else {
        const first = rows[0]!;
        problems.add(
          "Emergency_Contacts",
          first.row,
          first.personId,
          "CORI Expiry differs between the rows listing this contact (" +
            where.map((w) => `${w.personId} row ${w.row}`).join(", ") +
            "); make them match"
        );
      }
    }
    contacts.push({ email: rows[0]!.email, coriExpiry, rows: where });
  }

  // One person, one Person ID. A second Person ID for someone already on the
  // sheet is the likeliest import mistake (#65), and it shows as one Official
  // Email on two people. Personal Email is left out: siblings can share a
  // family address, and that is not a duplicate. Which row is the real person
  // is for a person to say, so this only reports.
  const holders = new Map<string, SheetPerson[]>();
  for (const p of people.values()) {
    if (!p.officialEmail) continue;
    const key = addressKey(p.officialEmail);
    holders.set(key, [...(holders.get(key) ?? []), p]);
  }
  for (const [first, ...others] of holders.values()) {
    if (!others.length) continue;
    problems.add(
      "People",
      first!.row,
      first!.personId,
      "Official Email is also on " +
        others.map((p) => `${p.personId}'s People row ${p.row}`).join(", ") +
        "; one person has one Person ID"
    );
  }

  // Cross-tab consistency: a role and its details row travel together.
  for (const p of people.values()) {
    const isMentor = p.roles.includes("Mentor");
    const isStudent = p.roles.includes("Student");
    if (isMentor && !p.mentor) {
      problems.add(
        "Mentor_Details",
        0,
        p.personId,
        "Mentor with no Mentor_Details row"
      );
    }
    if (!isMentor && p.mentor) {
      problems.add(
        "Mentor_Details",
        0,
        p.personId,
        "Mentor_Details row but no Mentor role"
      );
    }
    // Whatever their status: an import pastes people in as Inactive and checks
    // them before they go Active. Someone wrongly listed as both roles is
    // read as a student, as groupAddress does.
    const role = isStudent
      ? "Student"
      : isMentor
        ? "Mentor"
        : p.roles.includes("Functional Account")
          ? "Functional Account"
          : null;
    if (role && p.officialEmail) {
      const domain = isStudent ? domains.school : domains.team;
      if (!p.officialEmail.endsWith(`@${domain}`)) {
        p.offDomain = true;
        problems.add(
          "People",
          p.row,
          p.personId,
          `${role}'s Official Email is not @${domain}` +
            (role === "Mentor"
              ? "; they are not added to a group or invited to Slack by it"
              : "")
        );
      }
    }
    // A missing address matters once someone is to be reached: onboarding,
    // groups and invites all skip an Inactive row, so a prospective mentor
    // (on the sheet before CORI) or a student not yet started is not a
    // problem for having none. An unknown status still is — it may be Active,
    // and it is reported on its own above. A Functional Account's always
    // matters: its address is all the row is for, and an Inactive one without
    // it cannot be offered for suspension (#100).
    const reachable = p.status !== "inactive" || role === "Functional Account";
    if (reachable && role && !p.officialEmail) {
      problems.add(
        "People",
        p.row,
        p.personId,
        `${role} with no Official Email`
      );
    }
    if (isStudent && !p.student) {
      problems.add(
        "Student_Details",
        0,
        p.personId,
        "Student with no Student_Details row"
      );
    }
    if (!isStudent && p.student) {
      problems.add(
        "Student_Details",
        0,
        p.personId,
        "Student_Details row but no Student role"
      );
    }
    // Places them in no grade group (#90). Only an Active student's matters:
    // grade groups hold nobody else. A malformed cell is reported above.
    if (
      p.status === "active" &&
      isStudent &&
      p.student &&
      p.student.graduationYear === null &&
      !problems.list.some(
        (x) =>
          x.personId === p.personId && x.message.startsWith("Graduation Year ")
      )
    ) {
      problems.add(
        "Student_Details",
        p.student.row,
        p.personId,
        "Active Student with no Graduation Year"
      );
    }
    // A student is never a mentor. Both at once is the one combination the
    // roster cannot represent, and guessing either way is wrong: one guess
    // ends a minor's monitoring, the other counts them as a screened adult.
    if (isStudent && isMentor) {
      problems.add("People_Roles", 0, p.personId, "both Student and Mentor");
    }
    // A functional account is not a person, so no other role fits it. Only
    // reported: the other role keeps working exactly as it would alone, so a
    // stray Functional Account row can never end or prevent monitoring.
    if (p.roles.includes("Functional Account") && p.roles.length > 1) {
      const others = p.roles.filter((r) => r !== "Functional Account");
      problems.add(
        "People_Roles",
        0,
        p.personId,
        `both Functional Account and ${others.join(" and ")}; a functional ` +
          "account is not a person"
      );
    }
    if (p.adminRoles.length && !isMentor) {
      problems.add(
        "Mentor_Admin_Roles",
        0,
        p.personId,
        "admin role but no Mentor role"
      );
    }
    if (!p.roles.length) {
      problems.add("People_Roles", 0, p.personId, "no role");
    }
  }

  return { people: [...people.values()], contacts, problems: problems.list };
}

/**
 * The one address a person is added to Google Groups (and so Slack) by.
 *
 * A student is added by their Official Email and nothing else: their school
 * address, or for a few the one entered there by hand. Their Personal Email
 * may identify them — it can match records — but it is never an address
 * hawk-mod adds anywhere: a minor's private inbox is not a team channel, and a
 * student with no Official Email is left out and reported rather than reached
 * some other way. This holds even for a student who also has another role.
 *
 * A mentor is added by their Official Email and nothing else, and only when it
 * is on the team's domain — an RHR email, never a personal one typed into that
 * cell (Rachel, 2026-12-27) — for the same kind
 * of reason: the access plan makes the mentor groups domain accounts only,
 * because adults reach students from official accounts, never personal ones.
 * A mentor without one is left out and reported. (Also true of a
 * mentor who is an alum: one address per person, and it is the RHR one.)
 *
 * Volunteers and alumni are added by their personal address, which is the only
 * one they have. A Functional Account is in no group.
 */
export function groupAddress(p: SheetPerson): string | null {
  if (p.roles.includes("Student")) return p.officialEmail;
  if (p.roles.includes("Mentor")) return p.offDomain ? null : p.officialEmail;
  return p.personalEmail;
}
