import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  placement,
  schoolYearEnd,
  unplacedStudents,
} from "../src/domain/lifecycle/grades.js";
import { personLabels } from "../src/domain/lifecycle/labels.js";
import type { SheetPerson } from "../src/domain/lifecycle/sheet.js";
import { formatSlackCopies } from "../src/domain/lifecycle/slackGroupReport.js";
import {
  decideSlackCopies,
  membershipAfter,
  planSlackCopies,
  slackDifferFinding,
  type SlackCopy,
  type SlackCopyPlan,
} from "../src/domain/lifecycle/slackGroups.js";

/**
 * The grade Slack user groups (#90): @seniors…@freshmen, from the sheet's
 * Graduation Year, moving everyone up on 1 July. They are Slack copies, so
 * every other copy rule holds — this is what is particular to grades.
 */

function student(
  personId: string,
  graduationYear: number | null,
  extra: Partial<SheetPerson> & { slackConsentExpiry?: string | null } = {}
): SheetPerson {
  const { slackConsentExpiry, ...rest } = extra;
  return {
    personId,
    name: `Student ${personId}`,
    shortName: `Student ${personId.slice(-2)}.`,
    row: 2,
    officialEmail: `${personId.toLowerCase()}@school.example`,
    offDomain: false,
    slackUserId: null,
    personalEmail: null,
    status: "active",
    roles: ["Student"],
    mentor: null,
    student: {
      row: 2,
      lead: false,
      slackConsentExpiry:
        slackConsentExpiry === undefined ? "2027-08-01" : slackConsentExpiry,
      graduationYear,
    },
    adminRoles: [],
    parentEmails: [],
    ...rest,
  };
}

const u = (personId: string) => `U${personId.slice(1)}`;
const ids = (ms: { personId: string | null }[]) => ms.map((m) => m.personId);

function plan(
  people: SheetPerson[],
  actual: Partial<Record<SlackCopy, string[]>>,
  asOf: string
): Record<SlackCopy, SlackCopyPlan> {
  const plans = planSlackCopies({
    people,
    slackIds: new Map(people.map((p) => [p.personId, u(p.personId)])),
    actual,
    asOf,
  });
  return Object.fromEntries(plans.map((p) => [p.copy, p])) as Record<
    SlackCopy,
    SlackCopyPlan
  >;
}

describe("a student's grade, from Graduation Year", () => {
  it("counts the school year from 1 July to 30 June", () => {
    assert.equal(schoolYearEnd("2027-06-30"), 2027);
    assert.equal(schoolYearEnd("2027-07-01"), 2028);
    assert.equal(schoolYearEnd("2026-12-01"), 2027);
  });

  it("moves everyone up a grade on 1 July, not a day before", () => {
    assert.deepEqual(placement(2028, "2027-06-30"), {
      kind: "placed",
      grade: 11,
      copy: "grade-11",
    });
    assert.deepEqual(placement(2028, "2027-07-01"), {
      kind: "placed",
      grade: 12,
      copy: "grade-12",
    });
  });

  it("makes a senior's year past on 1 July after they graduate", () => {
    assert.equal(placement(2027, "2027-06-30").kind, "placed");
    assert.deepEqual(placement(2027, "2027-07-01"), {
      kind: "unplaced",
      why: "past",
    });
  });

  it("places freshmen through seniors, and nobody younger", () => {
    const grades = [2027, 2028, 2029, 2030].map((y) => {
      const p = placement(y, "2026-12-01");
      return p.kind === "placed" ? p.grade : p.why;
    });
    assert.deepEqual(grades, [12, 11, 10, 9]);
    assert.deepEqual(placement(2031, "2026-12-01"), {
      kind: "unplaced",
      why: "too_far",
    });
    assert.deepEqual(placement(null, "2026-12-01"), {
      kind: "unplaced",
      why: "blank",
    });
  });

  it("reports every Active student in no grade, by Person ID, and nobody else", () => {
    const people = [
      student("P0020", 2027),
      student("P0021", null),
      student("P0022", 2026),
      student("P0023", 2031),
      student("P0024", null, { status: "inactive" }),
      student("P0025", null, { roles: ["Alumni"] }),
    ];
    assert.deepEqual(unplacedStudents(people, "2026-12-01"), [
      { personId: "P0021", why: "blank" },
      { personId: "P0022", why: "past" },
      { personId: "P0023", why: "too_far" },
    ]);
  });
});

describe("planning the grade groups", () => {
  const AS_OF = "2026-12-01";

  it("adds each student to their grade's group only", () => {
    const p = plan([student("P0020", 2027), student("P0021", 2030)], {}, AS_OF);
    assert.deepEqual(ids(p["grade-12"].add), ["P0020"]);
    assert.deepEqual(ids(p["grade-9"].add), ["P0021"]);
    assert.deepEqual(p["grade-11"].add, []);
    assert.deepEqual(p["grade-10"].add, []);
  });

  it("does not add a student whose Slack Consent is not current", () => {
    const p = plan(
      [
        student("P0020", 2027, { slackConsentExpiry: null }),
        student("P0021", 2027, { slackConsentExpiry: "2026-08-01" }),
        student("P0022", 2027),
      ],
      {},
      AS_OF
    );
    assert.deepEqual(ids(p["grade-12"].add), ["P0022"]);
  });

  it("joins a student the sheet does not place nowhere, and leaves them where they are", () => {
    const p = plan(
      [student("P0020", null), student("P0021", 2031), student("P0022", 2027)],
      { "grade-12": [u("P0020"), u("P0021"), u("P0022")] },
      AS_OF
    );
    for (const copy of ["grade-12", "grade-11", "grade-10", "grade-9"] as const)
      assert.deepEqual(p[copy].add, [], copy);
    assert.deepEqual(p["grade-12"].remove, []);
    assert.deepEqual(p["grade-12"].held, []);
  });

  it("changes nothing when the whole column reads blank", () => {
    const people = ["P0020", "P0021", "P0022", "P0023"].map((id) =>
      student(id, null)
    );
    const p = plan(
      people,
      {
        "grade-12": [u("P0020"), u("P0021")],
        "grade-9": [u("P0022"), u("P0023")],
      },
      AS_OF
    );
    for (const copy of ["grade-12", "grade-9"] as const) {
      assert.deepEqual(p[copy].remove, [], copy);
      assert.equal(p[copy].refusal, null, copy);
    }
  });

  it("holds a graduate in @seniors, like any leaver", () => {
    const p = plan(
      [
        student("P0020", 2026, { roles: ["Alumni"] }),
        student("P0021", 2026, { status: "inactive" }),
        student("P0022", 2027),
      ],
      { "grade-12": [u("P0020"), u("P0021"), u("P0022")] },
      AS_OF
    );
    assert.deepEqual(p["grade-12"].remove, []);
    assert.deepEqual(
      p["grade-12"].held.map((h) => [h.personId, h.reason]),
      [
        ["P0020", "role_gone"],
        ["P0021", "inactive"],
      ]
    );
  });
});

describe("1 July: everyone moves up a grade", () => {
  // Two of each grade, in the 2026–27 groups; the class of 2027 graduated
  // and the sheet now says Alumni. No new freshmen on the sheet yet.
  const people = [
    student("P0012", 2027, { roles: ["Alumni"] }),
    student("P0013", 2027, { roles: ["Alumni"] }),
    student("P0022", 2028),
    student("P0023", 2028),
    student("P0032", 2029),
    student("P0033", 2029),
    student("P0042", 2030),
    student("P0043", 2030),
  ];
  const actual = {
    "grade-12": ["P0012", "P0013"].map(u),
    "grade-11": ["P0022", "P0023"].map(u),
    "grade-10": ["P0032", "P0033"].map(u),
    "grade-9": ["P0042", "P0043"].map(u),
  };

  it("changes nothing on 30 June", () => {
    const p = plan(people, actual, "2027-06-30");
    for (const copy of ["grade-11", "grade-10", "grade-9"] as const) {
      assert.deepEqual(p[copy].add, [], copy);
      assert.deepEqual(p[copy].remove, [], copy);
    }
  });

  const p = plan(people, actual, "2027-07-01");

  it("removes a student moving up on Apply, rather than holding them", () => {
    assert.deepEqual(ids(p["grade-11"].remove), ["P0022", "P0023"]);
    assert.deepEqual(p["grade-11"].held, []);
    assert.equal(p["grade-11"].remove[0]!.movedTo, "grade-12");
    assert.deepEqual(ids(p["grade-11"].add), ["P0032", "P0033"]);
    assert.equal(p["grade-11"].add[0]!.movedFrom, "grade-10");
  });

  it("holds the graduates in @seniors and adds the new seniors", () => {
    assert.deepEqual(ids(p["grade-12"].held), ["P0012", "P0013"]);
    assert.deepEqual(ids(p["grade-12"].add), ["P0022", "P0023"]);
    assert.deepEqual(p["grade-12"].remove, []);
  });

  // Decided 2026-12-01 (#90, option b): a move is not what the safety
  // refusal is for, or every grade group would be refused every July.
  it("refuses none of it, though every group swaps all its members", () => {
    for (const copy of ["grade-12", "grade-11", "grade-10", "grade-9"] as const)
      assert.equal(p[copy].refusal, null, copy);
    const d = decideSlackCopies({
      plans: Object.values(p),
      found: {
        "grade-11": { id: "S0JUNIORS", handle: "juniors" },
        "grade-10": { id: "S0SOPHS", handle: "sophomores" },
      },
    });
    assert.equal(d.find((x) => x.copy === "grade-11")?.kind, "apply");
    assert.equal(d.find((x) => x.copy === "grade-10")?.kind, "apply");
  });

  it("disables @freshmen when everyone moves up and nobody new has joined: Slack cannot empty a group", () => {
    assert.deepEqual(ids(p["grade-9"].remove), ["P0042", "P0043"]);
    assert.equal(p["grade-9"].disable, true);
    assert.equal(p["grade-9"].refusal, null);
    // They are sophomores from 1 July all the same: @sophomores adds them now.
    assert.deepEqual(ids(p["grade-10"].add), ["P0042", "P0043"]);
    for (const copy of ["grade-12", "grade-11", "grade-10"] as const)
      assert.equal(p[copy].disable, false, copy);

    const [d] = decideSlackCopies({
      plans: [p["grade-9"]],
      found: { "grade-9": { id: "S0FRESHMEN", handle: "freshmen" } },
    });
    assert.equal(d?.kind, "apply");
    if (d?.kind === "apply") {
      assert.equal(d.disable, true);
      assert.equal(d.enable, false);
      assert.deepEqual(membershipAfter(actual["grade-9"], d), []);
    }
  });

  it("turns @freshmen back on with only the new freshman in it", () => {
    // Disabled, so read as empty: nobody is mentioned by it.
    const later = plan(
      [...people, student("P0052", 2031, { slackConsentExpiry: "2028-08-01" })],
      { ...actual, "grade-9": [] },
      "2027-09-01"
    );
    assert.deepEqual(ids(later["grade-9"].add), ["P0052"]);
    assert.equal(later["grade-9"].disable, false);
    const [d] = decideSlackCopies({
      plans: [later["grade-9"]],
      found: {
        "grade-9": { id: "S0FRESHMEN", handle: "freshmen", disabled: true },
      },
    });
    assert.equal(d?.kind, "apply");
    if (d?.kind === "apply") {
      assert.equal(d.enable, true);
      assert.deepEqual(membershipAfter([], d), ["U0052"]);
    }

    // Still nobody to add: a disabled group is left alone.
    const [nothing] = decideSlackCopies({
      plans: [p["grade-9"]].map((x) => ({ ...x, remove: [], disable: false })),
      found: {
        "grade-9": { id: "S0FRESHMEN", handle: "freshmen", disabled: true },
      },
    });
    assert.equal(nothing?.kind, "nothing");
  });

  it("never disables a group someone is held in", () => {
    const left = plan(
      [...people, student("P0044", 2030, { status: "inactive" })],
      { ...actual, "grade-9": ["P0042", "P0043", "P0044"].map(u) },
      "2027-07-01"
    );
    assert.equal(left["grade-9"].disable, false);
    assert.deepEqual(ids(left["grade-9"].remove), ["P0042", "P0043"]);
    assert.deepEqual(ids(left["grade-9"].held), ["P0044"]);
  });

  it("names a move as a move in the Apply finding and the dry run", () => {
    const plans = Object.values(p);
    const decisions = decideSlackCopies({
      plans,
      found: {
        "grade-12": { id: "S0SENIORS", handle: "seniors" },
        "grade-11": { id: "S0JUNIORS", handle: "juniors" },
      },
    });
    const labels = personLabels(people);
    const finding = slackDifferFinding(decisions, labels);
    assert.match(
      finding?.summary ?? "",
      /\*@seniors\* — add P0022 Student 22\. \(Student\) \(from @juniors\)/
    );
    assert.match(
      finding?.summary ?? "",
      /\*@juniors\* — .*remove P0022 Student 22\. \(Student\) \(now @seniors\), .* \(moved to another grade\)/
    );

    const text = formatSlackCopies({
      plans,
      decisions,
      read: {
        "grade-9": {
          id: "S0FRESHMEN",
          handle: "freshmen",
          count: 2,
          channels: [],
          byHandle: false,
        },
      },
      disabled: new Set(),
      workspace: [],
      labels,
      accounts: new Map(),
      unplaced: [{ personId: "P0099", why: "blank" }],
      dryRun: true,
    });
    assert.match(
      text,
      /Would remove \(moved to another grade\): 2\n {6}P0042 Student 42\. \(Student\) \(now @sophomores\)/
    );
    assert.match(text, /Would disable it: everyone in it moved/);
    assert.match(
      text,
      /Active students in no grade group: 1\..*\n {2}P0099: no Graduation Year/
    );
  });
});
