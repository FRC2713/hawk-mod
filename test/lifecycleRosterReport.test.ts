import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Person } from "../src/domain/people.js";
import { planRoster } from "../src/domain/lifecycle/roster.js";
import { formatRosterPlan } from "../src/domain/lifecycle/rosterReport.js";
import { personLabels, shortNameOf } from "../src/domain/lifecycle/labels.js";
import type { SheetPerson } from "../src/domain/lifecycle/sheet.js";

/**
 * The dry run is an administrator's preview before Apply, and mostly
 * describes minors. It names each person by Person ID, short name and role
 * (#74), with roster rows, Slack IDs and dates — never a full name and never
 * an address. This builds a plan that touches every section and checks the
 * text. (Names here are made up.)
 */

function rosterRow(id: number, overrides: Partial<Person>): Person {
  return {
    id,
    person_id: null,
    slack_user_id: null,
    email: null,
    full_name: `Roster Name ${id}`,
    role: "student",
    active: 1,
    screening_expires_on: null,
    training_expires_on: null,
    cori_expires_on: null,
    consent_release_expires_on: null,
    data_privacy_expires_on: null,
    mentor_ready_completed_on: null,
    slack_consent_expires_on: null,
    notes: null,
    created_at: "x",
    updated_at: "x",
    ...overrides,
  };
}

function student(
  personId: string,
  name: string,
  overrides: Partial<SheetPerson> = {}
): SheetPerson {
  return {
    personId,
    name,
    shortName: shortNameOf(name),
    row: 2,
    officialEmail: `${name.split(" ")[0]!.toLowerCase()}@school.example`,
    offDomain: false,
    slackUserId: null,
    personalEmail: `${name.split(" ")[0]!.toLowerCase()}@home.example`,
    status: "active",
    roles: ["Student"],
    mentor: null,
    student: {
      graduationYear: null,
      row: 2,
      lead: false,
      slackConsentExpiry: null,
    },
    adminRoles: [],
    parentEmails: [],
    ...overrides,
  };
}

const sheet: SheetPerson[] = [
  student("P0100", "Avery Quinn"), // new row
  student("P0101", "Blake Rowe"), // matched by email, consent cleared
  student("P0102", "Casey Stone", { status: "inactive" }), // undeclared
  {
    ...student("P0103", "Drew Tate"),
    officialEmail: "drew@rhr.example",
    roles: ["Mentor"],
    student: null,
    mentor: {
      row: 3,
      yptExpiry: null,
      screeningExpiry: null,
      coriExpiry: null,
      consentReleaseExpiry: null,
      dataPrivacyExpiry: null,
      mentorReadyCompleted: null,
      lead: false,
      ra: false,
    },
  }, // roster_drift
];

const roster: Person[] = [
  rosterRow(1, {
    email: "blake@school.example",
    full_name: "Blake R",
    slack_user_id: "U1",
    slack_consent_expires_on: "2027-08-01",
  }),
  rosterRow(2, { person_id: "P0102", full_name: "Casey Stone" }),
  rosterRow(3, { person_id: "P0103", full_name: "Drew Tate" }),
  rosterRow(4, {
    email: "emery@personal.example",
    full_name: "Emery Vance",
    slack_user_id: "U4",
  }), // unmatched, refuses the first apply
  // Gone from the sheet: named from the roster, with no role.
  rosterRow(5, { person_id: "P0199", full_name: "Finley Van Der Berg" }),
];

const plan = planRoster({
  roster,
  sheet,
  accounts: [
    { id: "U1", email: "blake@school.example", live: true },
    { id: "U4", email: "emery@personal.example", live: true },
  ],
  firstApply: true,
});

const text = formatRosterPlan({
  plan,
  roster,
  labels: personLabels(sheet),
  sheetProblems: 2,
  dryRun: true,
});

describe("roster dry run text", () => {
  it("prints no full name and quotes no address", () => {
    for (const secret of [
      "Quinn",
      "Rowe",
      "Stone",
      "Tate",
      "Vance",
      "Van Der Berg",
      "@",
      "example",
    ]) {
      assert.ok(!text.includes(secret), `report contains "${secret}"`);
    }
  });

  it("says nothing changed, and that the first apply would be refused", () => {
    assert.match(text, /dry run: nothing changed/);
    assert.match(text, /WOULD BE REFUSED: 1 roster row/);
  });

  it("lists every date that would be cleared, with the value it had", () => {
    assert.match(
      text,
      /P0101 Blake R\. \(Student\), row 1: Slack Consent 2027-08-01 -> blank/
    );
  });

  it("shows matches, new rows and every kind of question", () => {
    assert.match(text, /row 1 -> P0101 Blake R\. \(Student\)\n/);
    assert.match(
      text,
      /P0100 Avery Q\. \(Student\), student, not in Slack yet/
    );
    assert.match(
      text,
      /P0102 Casey S\. \(Student\), row 2 student: Inactive on the sheet/
    );
    assert.match(
      text,
      /Emery V\., row 4, Slack U4 student: matches nobody on the sheet/
    );
    assert.match(
      text,
      /\[Make adult\]: 1\n {4}P0103 Drew T\. \(Mentor\), row 3\n/
    );
    assert.match(text, /2 sheet problem\(s\)/);
  });

  it("names a row the sheet no longer has from the roster, cut down", () => {
    assert.match(
      text,
      /P0199 Finley V\., row 5 student: their Person ID is no longer on the sheet/
    );
  });
});
