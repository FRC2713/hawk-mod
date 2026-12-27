import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { personLabels } from "../src/domain/lifecycle/labels.js";
import type { SheetPerson } from "../src/domain/lifecycle/sheet.js";
import {
  formatSlackCopies,
  type ReadCopy,
} from "../src/domain/lifecycle/slackGroupReport.js";
import {
  decideSlackCopies,
  planSlackCopies,
  type FoundSlackGroup,
  type SlackCopy,
} from "../src/domain/lifecycle/slackGroups.js";

/**
 * What `/hawkmod lifecycle slack-groups` prints: who would be added, removed
 * or held, each group's default channels, and — while SLACK_GROUP_IDS is
 * empty — every user group in Slack with its ID. People are named as every
 * lifecycle preview names them: Person ID, short name and role (#74), never
 * the full name. (Names here are made up.)
 */

const AS_OF = "2026-09-28";

function student(personId: string, first: string, last: string): SheetPerson {
  return {
    personId,
    name: `${first} ${last}`,
    shortName: `${first} ${last[0]}.`,
    row: 2,
    officialEmail: `${personId.toLowerCase()}@school.example`,
    offDomain: false,
    slackUserId: null,
    personalEmail: null,
    status: "active",
    roles: ["Student"],
    mentor: null,
    student: {
      graduationYear: null,
      row: 2,
      lead: false,
      // Current, so a student joins the student groups (#86).
      slackConsentExpiry: "2027-08-01",
    },
    adminRoles: [],
    parentEmails: [],
  };
}

const people = [
  student("P0020", "Alex", "Samplewood"),
  student("P0021", "Jordan", "Testerly"),
  { ...student("P0022", "Casey", "Unwin"), status: "inactive" as const },
];
const slackIds = new Map([
  ["P0020", "U0020"],
  ["P0021", "U0021"],
  ["P0022", "U0022"],
]);

function report(opts: {
  read: Partial<Record<SlackCopy, ReadCopy>>;
  found?: Partial<Record<SlackCopy, FoundSlackGroup>>;
  disabled?: SlackCopy[];
}) {
  const plans = planSlackCopies({
    people,
    slackIds,
    actual: { "grp-students": ["U0020", "U0022", "UOTHER"] },
    asOf: AS_OF,
  });
  return formatSlackCopies({
    plans,
    decisions: decideSlackCopies({ plans, found: opts.found ?? {} }),
    read: opts.read,
    disabled: new Set(opts.disabled ?? []),
    workspace: [
      {
        id: "S0STUDENTS",
        handle: "students",
        name: "Students",
        disabled: false,
      },
      { id: "S0OLD", handle: "old-team", name: "Old team", disabled: true },
    ],
    labels: personLabels(people),
    accounts: new Map([["UOTHER", "Someone Elsewhere"]]),
    dryRun: true,
  });
}

const students: ReadCopy = {
  id: "S0STUDENTS",
  handle: "students",
  count: 3,
  channels: ["#general (C0GENERAL)", "#students (C0STUDENTS)"],
  byHandle: true,
};

describe("the Slack groups dry run", () => {
  const text = report({ read: { "grp-students": students } });

  it("names who would be added and who is held, and why", () => {
    assert.match(text, /Would add: 1\n {6}P0021 Jordan T\. \(Student\)\n/);
    assert.match(text, /P0022 Casey U\. \(Student\): Inactive on the sheet/);
    assert.match(text, /Someone E\. \(UOTHER\): not on the sheet/);
    assert.match(text, /Would add: 1 · would remove .*: 0 · held .*: 2/);
  });

  it("never prints a full name, a Slack account's included", () => {
    for (const full of ["Samplewood", "Testerly", "Unwin", "Elsewhere"]) {
      assert.ok(!text.includes(full), `report contains "${full}"`);
    }
  });

  it("never prints an address", () => {
    assert.ok(!text.includes("@school"), text);
    assert.doesNotMatch(text, /[a-z0-9]@[a-z]/);
  });

  it("shows each group's default channels by name and ID", () => {
    assert.match(
      text,
      /Default channels: #general \(C0GENERAL\), #students \(C0STUDENTS\)/
    );
  });

  it("says a group found by handle has no ID yet, and lists Slack's groups", () => {
    assert.match(text, /NO ID YET: .*Put S0STUDENTS in SLACK_GROUP_IDS/);
    assert.match(text, /@students {2}S0STUDENTS {2}Students/);
    assert.match(text, /@old-team {2}S0OLD {2}Old team {2}\(disabled\)/);
  });

  it("never lets a group found by handle be applied", () => {
    const plans = planSlackCopies({
      people,
      slackIds,
      actual: { "grp-students": ["U0020"] },
      asOf: AS_OF,
    });
    const d = decideSlackCopies({ plans, found: {} }).find(
      (x) => x.copy === "grp-students"
    );
    assert.equal(d?.kind === "held" && d.why, "missing");
  });

  it("reports copies Slack has no group for, and disabled ones", () => {
    const t = report({ read: {}, disabled: ["grp-mentors"] });
    assert.match(
      t,
      /@students \(grp-students\): Slack has no user group S0BQL3CLA3S/
    );
    assert.match(t, /User groups in Slack, to check/);
    assert.match(t, /@mentors \(grp-mentors\): disabled in Slack/);
    assert.match(t, /Would add: 0/);
  });

  it("flags an ID that leads to a group with another handle", () => {
    const t = report({
      read: {
        "grp-students": { ...students, handle: "mentors", byHandle: false },
      },
      found: { "grp-students": { id: "S0STUDENTS", handle: "mentors" } },
    });
    assert.match(t, /WRONG GROUP: its ID belongs to @mentors, not @students/);
  });

  it("says a group with no default channels has none", () => {
    const t = report({
      read: { "grp-students": { ...students, channels: [] } },
    });
    assert.match(t, /Default channels: none/);
  });
});
