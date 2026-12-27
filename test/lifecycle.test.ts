import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { planGoogleGroups } from "../src/domain/lifecycle/groupPlan.js";
import { planOnboarding } from "../src/domain/lifecycle/onboarding.js";
import { planRoster } from "../src/domain/lifecycle/roster.js";
import {
  addresses,
  intendedGroups,
  intendedParents,
  SUBSETS,
} from "../src/domain/lifecycle/groups.js";
import { planLifecycle } from "../src/domain/lifecycle/plan.js";
import {
  locateHeaders,
  SHEET_TABS,
  type Header,
  type SheetData,
  type SheetRow,
  type SheetTab,
} from "../src/domain/lifecycle/schema.js";
import {
  groupAddress,
  parseSheet as parse,
} from "../src/domain/lifecycle/sheet.js";
import { columnLetter } from "../src/google/sheets.js";

const AS_OF = "2026-09-25";

const DOMAINS = { team: "redhawkrobotics.org", school: "school.example" };
const parseSheet = (data: SheetData) => parse(data, DOMAINS);

/** A row with every allowlisted column blank except the ones given. */
function row<T extends SheetTab>(
  tab: T,
  n: number,
  values: Partial<Record<Header<T>, string>>
): SheetRow<T> {
  const blank = Object.fromEntries(SHEET_TABS[tab].map((h) => [h, ""]));
  return { ...blank, ...values, _row: n } as SheetRow<T>;
}

type Spec = {
  id: string;
  status?: string;
  roles?: string[];
  mentor?: Partial<Record<Header<"Mentor_Details">, string>>;
  student?: Partial<Record<Header<"Student_Details">, string>>;
  /** People's Official Email; by default an address on their role's domain. */
  officialEmail?: string;
  slackUserId?: string;
  personalEmail?: string;
  /** Emergency_Contacts rows: [Email, Relationship, Rank, CORI Expiry?]. */
  contacts?: [string, string, string, string?][];
};

const CLEARED = {
  "YPT Expiry": "2027-08-01",
  "Background Screening Expiry": "2028-05-01",
  "CORI Expiry": "2028-01-01",
};

/** Builds all five tabs from a list of people, one row each where needed. */
function sheet(...specs: Spec[]): SheetData {
  const data: SheetData = {
    People: [],
    People_Roles: [],
    Mentor_Details: [],
    Mentor_Admin_Roles: [],
    Student_Details: [],
    Emergency_Contacts: [],
  };
  specs.forEach((s, i) => {
    const n = i + 2;
    data.People.push(
      row("People", n, {
        "Person ID": s.id,
        "Legal First Name": `First${s.id}`,
        "Legal Last Name": `Last${s.id}`,
        "Official Email":
          s.officialEmail ??
          (s.mentor
            ? `${s.id.toLowerCase()}@${DOMAINS.team}`
            : s.student
              ? `${s.id.toLowerCase()}@${DOMAINS.school}`
              : ""),
        "Personal Email": s.personalEmail ?? "",
        "Slack User ID": s.slackUserId ?? "",
        "Active/Inactive": s.status ?? "Active",
      })
    );
    for (const r of s.roles ?? []) {
      data.People_Roles.push(
        row("People_Roles", data.People_Roles.length + 2, {
          "Person ID": s.id,
          Role: r,
        })
      );
    }
    if (s.mentor) {
      data.Mentor_Details.push(
        row("Mentor_Details", data.Mentor_Details.length + 2, {
          "Person ID": s.id,
          ...s.mentor,
        })
      );
    }
    for (const [Email, Relationship, Rank, cori] of s.contacts ?? []) {
      data.Emergency_Contacts.push(
        row("Emergency_Contacts", data.Emergency_Contacts.length + 2, {
          "Person ID": s.id,
          Email,
          Relationship,
          Rank,
          "CORI Expiry": cori ?? "",
        })
      );
    }
    if (s.student) {
      data.Student_Details.push(
        row("Student_Details", data.Student_Details.length + 2, {
          "Person ID": s.id,
          "Graduation Year": "2028",
          ...s.student,
        })
      );
    }
  });
  return data;
}

const mentor = (id: string, extra: Spec["mentor"] = {}): Spec => ({
  id,
  roles: ["Mentor"],
  mentor: { ...CLEARED, ...extra },
});

const student = (id: string, extra: Spec["student"] = {}): Spec => ({
  id,
  roles: ["Student"],
  student: extra,
});

describe("lifecycle sheet shape", () => {
  it("finds allowlisted headers wherever they are", () => {
    const { columns, problem } = locateHeaders("People_Roles", [
      "Notes",
      " Role ",
      "Person ID",
    ]);
    assert.equal(problem, null);
    assert.equal(columns.get("Role"), 1);
    assert.equal(columns.get("Person ID"), 2);
  });

  it("refuses a renamed column rather than reading it as blank", () => {
    // The rename this whole naming exercise was about: read as blank, the old
    // header would make every mentor unscreened.
    const headers = SHEET_TABS.Mentor_Details.map((h) =>
      h === "YPT Expiry" ? "YPP Expiry" : h
    );
    const { problem } = locateHeaders("Mentor_Details", headers);
    assert.deepEqual(problem?.missing, ["YPT Expiry"]);
  });

  it("refuses a header that appears twice", () => {
    const { problem } = locateHeaders("People_Roles", [
      "Person ID",
      "Role",
      "Role",
    ]);
    assert.deepEqual(problem?.duplicated, ["Role"]);
  });

  it("names columns past Z the way Sheets does", () => {
    assert.equal(columnLetter(0), "A");
    assert.equal(columnLetter(25), "Z");
    assert.equal(columnLetter(26), "AA");
    assert.equal(columnLetter(51), "AZ");
    assert.equal(columnLetter(52), "BA");
  });
});

describe("lifecycle sheet parsing", () => {
  it("reassembles a person from their tabs", () => {
    const { people, problems } = parseSheet(
      sheet({
        ...mentor("P0010", { "Mentor Lead (Y/N)": "Y" }),
        slackUserId: "U123ABC",
      })
    );
    assert.deepEqual(problems, []);
    assert.equal(people.length, 1);
    const [p] = people;
    assert.equal(p!.status, "active");
    assert.deepEqual(p!.roles, ["Mentor"]);
    assert.equal(p!.officialEmail, "p0010@redhawkrobotics.org");
    assert.equal(p!.slackUserId, "U123ABC");
    assert.equal(p!.mentor?.lead, true);
    assert.equal(p!.mentor?.ra, false);
  });

  it("maps YPT Expiry to training and Background Screening Expiry to screening", () => {
    const [p] = parseSheet(
      sheet(
        mentor("P0010", {
          "YPT Expiry": "2027-08-01",
          "Background Screening Expiry": "2029-03-01",
        })
      )
    ).people;
    assert.equal(p!.mentor?.yptExpiry, "2027-08-01");
    assert.equal(p!.mentor?.screeningExpiry, "2029-03-01");
  });

  it("ignores the sample people and says so", () => {
    const { people, problems } = parseSheet(
      sheet(mentor("P0001"), student("P0002"), mentor("P0010"))
    );
    assert.deepEqual(
      people.map((p) => p.personId),
      ["P0010"]
    );
    assert.ok(problems.some((p) => p.message.includes("sample people")));
  });

  it("reports a date that is not YYYY-MM-DD, and reads it as blank", () => {
    const { people, problems } = parseSheet(
      sheet(mentor("P0010", { "CORI Expiry": "8/1/2027" }))
    );
    assert.equal(people[0]!.mentor?.coriExpiry, null);
    assert.deepEqual(
      problems.map((p) => [p.personId, p.message]),
      [["P0010", "CORI Expiry is not a YYYY-MM-DD date"]]
    );
  });

  it("reads a student's Graduation Year (#90)", () => {
    const { people, problems } = parseSheet(
      sheet(student("P0020", { "Graduation Year": "2027" }))
    );
    assert.equal(people[0]!.student?.graduationYear, 2027);
    assert.deepEqual(problems, []);
  });

  it("reports a Graduation Year that is not a year once, by Person ID and never the value", () => {
    const { people, problems } = parseSheet(
      sheet(student("P0020", { "Graduation Year": "Class of '27" }))
    );
    assert.equal(people[0]!.student?.graduationYear, null);
    assert.deepEqual(
      problems.map((p) => [p.personId, p.message]),
      [["P0020", "Graduation Year is not a four-digit year"]]
    );
  });

  it("reports an Active student with no Graduation Year, and nobody Inactive", () => {
    const { problems } = parseSheet(
      sheet(student("P0020", { "Graduation Year": "" }), {
        ...student("P0021", { "Graduation Year": "" }),
        status: "Inactive",
      })
    );
    assert.deepEqual(
      problems.map((p) => [p.personId, p.tab, p.message]),
      [["P0020", "Student_Details", "Active Student with no Graduation Year"]]
    );
  });

  it("rejects an impossible date", () => {
    const { problems } = parseSheet(
      sheet(mentor("P0010", { "YPT Expiry": "2027-02-30" }))
    );
    assert.equal(problems.length, 1);
  });

  it("keeps an unknown Active/Inactive distinct from either answer", () => {
    const { people, problems } = parseSheet(
      sheet({ ...mentor("P0010"), status: "Activ" })
    );
    assert.equal(people[0]!.status, "unknown");
    assert.equal(problems.length, 1);
  });

  it("keeps the first of two rows for one Person ID", () => {
    const data = sheet(mentor("P0010"));
    data.People.push(
      row("People", 9, { "Person ID": "P0010", "Active/Inactive": "Inactive" })
    );
    const { people, problems } = parseSheet(data);
    assert.equal(people.length, 1);
    assert.equal(people[0]!.status, "active");
    assert.deepEqual(
      problems.map((p) => p.message),
      ["Person ID appears twice"]
    );
  });

  it("reports detail rows for people the People tab does not have", () => {
    const data = sheet(mentor("P0010"));
    data.Student_Details.push(
      row("Student_Details", 5, { "Person ID": "P0099" })
    );
    const { problems } = parseSheet(data);
    assert.deepEqual(
      problems.map((p) => [p.personId, p.message]),
      [["P0099", "Person ID is not on the People tab"]]
    );
  });

  it("flags a person who is both Student and Mentor", () => {
    const { problems } = parseSheet(
      sheet({
        id: "P0010",
        roles: ["Student", "Mentor"],
        mentor: CLEARED,
        student: {},
      })
    );
    assert.ok(problems.some((p) => p.message === "both Student and Mentor"));
  });

  it("reports a missing Official Email only for someone not Inactive", () => {
    const messages = (status: string) =>
      parseSheet(
        sheet(
          { ...mentor("P0010"), officialEmail: "", status },
          { ...student("P0011"), officialEmail: "", status }
        )
      ).problems.map((p) => [p.personId, p.message]);

    // Active: they are to be reached, and cannot be.
    assert.deepEqual(messages("Active"), [
      ["P0010", "Mentor with no Official Email"],
      ["P0011", "Student with no Official Email"],
    ]);
    // Inactive: a prospective mentor before CORI, or a student not yet
    // started. Nothing reaches them, so nothing is missing yet.
    assert.deepEqual(messages("Inactive"), []);
    // Unknown may be Active, so the address is still asked for.
    assert.deepEqual(
      messages("").filter(
        ([, m]) => m !== "Active/Inactive is blank or unknown"
      ),
      [
        ["P0010", "Mentor with no Official Email"],
        ["P0011", "Student with no Official Email"],
      ]
    );
  });

  it("still reports an Inactive row's other sheet mistakes", () => {
    const { problems } = parseSheet(
      sheet({ id: "P0010", status: "Inactive", roles: ["Mentor"] })
    );
    assert.deepEqual(
      problems.map((p) => p.message),
      ["Mentor with no Mentor_Details row"]
    );
  });

  it("never puts a cell's value in a problem", () => {
    const secret = "someone@private.example";
    const { problems } = parseSheet(
      sheet({ ...mentor("P0010"), officialEmail: `not an email ${secret}` })
    );
    assert.ok(problems.length > 0);
    for (const p of problems) assert.ok(!p.message.includes(secret));
  });

  it("refuses an email with a hidden or non-ASCII character, by Person ID", () => {
    for (const bad of [
      "p0010\u200b@redhawkrobotics.org", // zero-width space
      "p0010@redhawkrobotics.org\u00a0x", // non-breaking space
      "zoë@redhawkrobotics.org",
      "\ufeffp0010@redhawkrobotics.org", // byte-order mark
    ]) {
      const parsed = parseSheet(
        sheet({ ...mentor("P0010"), officialEmail: bad })
      );
      assert.equal(parsed.people[0]!.officialEmail, null, bad);
      const problem = parsed.problems.find((p) =>
        p.message.includes("Official Email")
      );
      assert.equal(problem?.personId, "P0010");
      assert.match(problem!.message, /hidden or non-ASCII/);
      assert.ok(!problem!.message.includes("redhawkrobotics"));
    }
  });

  it("still calls a visible space not an email address", () => {
    const { problems } = parseSheet(
      sheet({ ...mentor("P0010"), officialEmail: "p0010 @redhawkrobotics.org" })
    );
    assert.ok(
      problems.some(
        (p) => p.message === "Official Email is not an email address"
      )
    );
  });

  it("refuses a hidden character in a parent's email too", () => {
    const parsed = parseSheet(
      sheet({
        ...student("P0020"),
        contacts: [["mum\u200b@home.example", "Parent/Guardian", "1"]],
      })
    );
    assert.deepEqual(parsed.people[0]!.parentEmails, []);
    assert.ok(
      parsed.problems.some(
        (p) => p.personId === "P0020" && /hidden or non-ASCII/.test(p.message)
      )
    );
  });

  it("skips blank rows", () => {
    const data = sheet(mentor("P0010"));
    data.People.push(row("People", 20, {}));
    data.People_Roles.push(row("People_Roles", 20, {}));
    assert.deepEqual(parseSheet(data).problems, []);
  });
});

describe("Official Email and Slack User ID on People (#100)", () => {
  const messages = (...specs: Spec[]) =>
    parseSheet(sheet(...specs)).problems.map((p) => [
      p.personId,
      p.tab,
      p.row,
      p.message,
    ]);

  it("expects both columns on People, and refuses the sheet without them", () => {
    const { problem } = locateHeaders(
      "People",
      SHEET_TABS.People.filter(
        (h) => h !== "Official Email" && h !== "Slack User ID"
      )
    );
    assert.deepEqual(problem?.missing, ["Official Email", "Slack User ID"]);
  });

  it("reads them only from People, even with the old cells filled", () => {
    const { people } = parseSheet(
      sheet(
        {
          ...mentor("P0010", {
            "RHR Email": "old@redhawkrobotics.org",
            "Slack User ID": "UOLD",
          }),
          officialEmail: "",
        },
        {
          ...student("P0020", {
            "School Email": "old@school.example",
            "Slack User ID": "UOLD2",
          }),
          officialEmail: "",
          personalEmail: "kid@home.example",
        }
      )
    );
    assert.deepEqual(
      people.map((p) => [p.officialEmail, p.slackUserId, groupAddress(p)]),
      [
        [null, null, null],
        [null, null, null],
      ]
    );
  });

  it("reports each row where old and new disagree, by Person ID and never by value", () => {
    const got = messages(
      {
        ...mentor("P0010", {
          "RHR Email": "old@redhawkrobotics.org",
          "Slack User ID": "UOLD",
        }),
        slackUserId: "UNEW",
      },
      {
        ...student("P0020", {
          "School Email": "p0020@school.example",
          "Slack User ID": "UOLD2",
        }),
        status: "Inactive",
        officialEmail: "",
      }
    );
    assert.deepEqual(got, [
      [
        "P0010",
        "Mentor_Details",
        2,
        "RHR Email here differs from Official Email on People row 2; hawk-mod reads only People",
      ],
      [
        "P0010",
        "Mentor_Details",
        2,
        "Slack User ID here differs from Slack User ID on People row 2; hawk-mod reads only People",
      ],
      [
        "P0020",
        "Student_Details",
        2,
        "School Email is filled in here, but Official Email on People row 3 is blank; hawk-mod reads only People",
      ],
      [
        "P0020",
        "Student_Details",
        2,
        "Slack User ID is filled in here, but Slack User ID on People row 3 is blank; hawk-mod reads only People",
      ],
    ]);
  });

  it("says nothing when they agree, ignoring case, or when only the new one is filled", () => {
    assert.deepEqual(
      messages(
        {
          ...mentor("P0010", {
            "RHR Email": "P0010@RedHawkRobotics.org",
            "Slack User ID": "U1ABC",
          }),
          slackUserId: "U1ABC",
        },
        { ...student("P0020"), slackUserId: "U2ABC" }
      ),
      []
    );
  });

  it("reports a mentor off the team's domain, Inactive included", () => {
    const m = { ...mentor("P0010"), officialEmail: "pat@home.example" };
    for (const status of ["Active", "Inactive"]) {
      assert.deepEqual(messages({ ...m, status }), [
        [
          "P0010",
          "People",
          2,
          "Mentor's Official Email is not @redhawkrobotics.org; they are not added to a group or invited to Slack by it",
        ],
      ]);
    }
  });

  it("reports a student off the school's domain, and still adds them by it", () => {
    const parsed = parseSheet(
      sheet({ ...student("P0020"), officialEmail: "kid@other.example" })
    );
    assert.deepEqual(
      parsed.problems.map((p) => p.message),
      ["Student's Official Email is not @school.example"]
    );
    assert.equal(groupAddress(parsed.people[0]!), "kid@other.example");
  });

  it("is not fooled by a domain that only ends alike", () => {
    assert.equal(
      messages({
        ...mentor("P0010"),
        officialEmail: "pat@notredhawkrobotics.org",
      }).length,
      1
    );
  });

  it("raises nothing for an RHR address that is also the Personal Email", () => {
    assert.deepEqual(
      messages({
        ...mentor("P0010"),
        personalEmail: "p0010@redhawkrobotics.org",
      }),
      []
    );
  });

  it("asks nothing of a volunteer or alum, who are added by Personal Email", () => {
    const parsed = parseSheet(
      sheet(
        {
          id: "P0030",
          roles: ["Volunteer"],
          personalEmail: "vol@home.example",
        },
        // A graduate's school address may still be on their row.
        {
          id: "P0031",
          roles: ["Alumni"],
          officialEmail: "p0031@school.example",
          personalEmail: "alum@home.example",
        }
      )
    );
    assert.deepEqual(parsed.problems, []);
    assert.deepEqual(parsed.people.map(groupAddress), [
      "vol@home.example",
      "alum@home.example",
    ]);
  });
});

describe("one person, one Person ID (#65)", () => {
  const dup = <T extends { message: string }>(problems: T[]) =>
    problems.filter((p) => /one person has one Person ID/.test(p.message));

  it("reports two Person IDs with the same Official Email, by Person ID and row", () => {
    const { problems } = parseSheet(
      sheet(
        { ...student("P0020"), officialEmail: "kid@school.example" },
        student("P0021"),
        { ...student("P0042"), officialEmail: "Kid@School.example" }
      )
    );
    assert.deepEqual(dup(problems), [
      {
        tab: "People",
        row: 2,
        personId: "P0020",
        message:
          "Official Email is also on P0042's People row 4; one person has one Person ID",
      },
    ]);
  });

  it("reports two Person IDs with the same Official Email, for mentors too", () => {
    const { problems } = parseSheet(
      sheet(
        { ...mentor("P0010"), officialEmail: "pat@redhawkrobotics.org" },
        { ...mentor("P0011"), officialEmail: "pat@redhawkrobotics.org" }
      )
    );
    assert.equal(dup(problems).length, 1);
    assert.equal(dup(problems)[0]!.personId, "P0010");
  });

  it("compares Gmail addresses as Gmail does", () => {
    const { problems } = parseSheet(
      sheet(
        { ...student("P0020"), officialEmail: "first.last@gmail.com" },
        { ...student("P0021"), officialEmail: "firstlast+team@gmail.com" }
      )
    );
    assert.equal(dup(problems).length, 1);
  });

  it("never names the address", () => {
    const { problems } = parseSheet(
      sheet(
        { ...student("P0020"), officialEmail: "kid@school.example" },
        { ...student("P0042"), officialEmail: "kid@school.example" }
      )
    );
    assert.ok(dup(problems).every((p) => !p.message.includes("kid@")));
  });

  it("leaves a shared Personal Email alone: siblings can share a family address", () => {
    const { problems } = parseSheet(
      sheet(
        { ...student("P0020"), personalEmail: "family@gmail.com" },
        { ...student("P0021"), personalEmail: "family@gmail.com" }
      )
    );
    assert.deepEqual(problems, []);
  });
});

describe("computed groups", () => {
  const people = parseSheet(
    sheet(
      mentor("P0010", { "Mentor Lead (Y/N)": "Y", "RA (Y/N)": "Y" }),
      mentor("P0011", { "Background Screening Expiry": "" }),
      mentor("P0012", { "YPT Expiry": "2026-08-01" }),
      student("P0020", { "Student Lead (Y/N)": "Y" }),
      student("P0021"),
      { ...student("P0022"), status: "Inactive" },
      { ...student("P0023"), status: "" },
      {
        id: "P0030",
        roles: ["Volunteer"],
        personalEmail: "vol@example.org",
      },
      {
        id: "P0040",
        roles: ["Alumni", "Mentor"],
        mentor: CLEARED,
        personalEmail: "alum@example.org",
      }
    )
  ).people;
  const groups = intendedGroups(people, AS_OF);
  const ids = (name: keyof typeof groups) =>
    groups[name].map((p) => p.personId).sort();

  it("puts only active people in groups", () => {
    assert.deepEqual(ids("grp-students"), ["P0020", "P0021"]);
  });

  it("derives leads and RA from the flags", () => {
    assert.deepEqual(ids("grp-mentor-leads"), ["P0010"]);
    assert.deepEqual(ids("grp-student-leads"), ["P0020"]);
    assert.deepEqual(ids("grp-ra"), ["P0010"]);
  });

  it("puts mentors with CORI current in grp-all-team, screened or not", () => {
    // P0011 has no background screening on file; P0012's training lapsed on
    // 1 August. Both have CORI, so both may have access; the plan lists them
    // as not screened, which is the two-adult rule's business, not a group's.
    assert.deepEqual(ids("grp-all-team"), [
      "P0010",
      "P0011",
      "P0012",
      "P0020",
      "P0021",
      "P0040",
    ]);
    const plan = planLifecycle({ people, contacts: [], problems: [] }, AS_OF);
    assert.deepEqual(
      plan.notCleared.map((m) => m.personId),
      ["P0011", "P0012"]
    );
  });

  it("counts an expiry date as still valid on the day itself", () => {
    const { people } = parseSheet(
      sheet(mentor("P0010", { "YPT Expiry": AS_OF }))
    );
    assert.deepEqual(
      planLifecycle({ people, contacts: [], problems: [] }, AS_OF).notCleared,
      []
    );
  });

  it("leaves volunteers and alumni out of grp-all-team", () => {
    assert.deepEqual(ids("grp-volunteers"), ["P0030"]);
    assert.ok(!ids("grp-all-team").includes("P0030"));
  });

  it("addresses a mentor who is also an alum by their RHR email", () => {
    assert.deepEqual(addresses(groups["grp-alumni"]), [
      "p0040@redhawkrobotics.org",
    ]);
  });

  it("never adds a student by their personal email", () => {
    // A student with no school address is left out and reported. Their
    // personal inbox is never where hawk-mod adds them — not to a group, and
    // so not to Slack.
    const { people } = parseSheet(
      sheet(
        {
          ...student("P0050"),
          officialEmail: "",
          personalEmail: "kid@home.example",
        },
        {
          ...student("P0051"),
          personalEmail: "other@home.example",
        }
      )
    );
    const intended = intendedGroups(people, AS_OF);
    assert.deepEqual(addresses(intended["grp-students"]), [
      "p0051@school.example",
    ]);
    for (const members of Object.values(intended)) {
      for (const a of addresses(members))
        assert.ok(!a.endsWith("home.example"));
    }
    const plan = planLifecycle(
      parseSheet(
        sheet({
          ...student("P0050"),
          officialEmail: "",
          personalEmail: "kid@home.example",
        })
      ),
      AS_OF
    );
    assert.deepEqual(plan.noAddress, ["P0050"]);
  });

  it("uses a student's school email even when they also hold another role", () => {
    const { people } = parseSheet(
      sheet({
        id: "P0052",
        roles: ["Student", "Alumni"],
        student: {},
        personalEmail: "alum@home.example",
      })
    );
    assert.deepEqual(addresses(intendedGroups(people, AS_OF)["grp-alumni"]), [
      "p0052@school.example",
    ]);
  });

  it("keeps every subset group inside its superset, with no nesting", () => {
    // Flat groups mean Google does not enforce "a lead is a mentor" or "a
    // mentor is on the team"; the sync has to. Checked over a roster with
    // leads, RA, a mentor who is also an alum, an uncleared mentor, a student
    // with no school address and someone inactive.
    const { people } = parseSheet(
      sheet(
        mentor("P0010", { "Mentor Lead (Y/N)": "Y", "RA (Y/N)": "Y" }),
        mentor("P0011", { "Background Screening Expiry": "" }),
        { ...mentor("P0012"), roles: ["Mentor", "Alumni"] },
        student("P0020", { "Student Lead (Y/N)": "Y" }),
        { ...student("P0021"), officialEmail: "" },
        { ...student("P0022"), status: "Inactive" }
      )
    );
    const groups = intendedGroups(people, AS_OF);
    for (const [subset, superset] of SUBSETS) {
      const outer = new Set(groups[superset]);
      for (const p of groups[subset]) {
        assert.ok(
          outer.has(p),
          `${p.personId} is in ${subset} but not ${superset}`
        );
      }
      const outerAddresses = new Set(addresses(groups[superset]));
      for (const a of addresses(groups[subset])) {
        assert.ok(outerAddresses.has(a), `${a}: ${subset} but not ${superset}`);
      }
    }
  });

  it("never adds a mentor by their personal email", () => {
    // The access plan makes mentor groups domain accounts only.
    const { people } = parseSheet(
      sheet({
        ...mentor("P0013"),
        officialEmail: "",
        personalEmail: "mentor@home.example",
      })
    );
    const intended = intendedGroups(people, AS_OF);
    for (const members of Object.values(intended)) {
      assert.deepEqual(addresses(members), []);
    }
    assert.deepEqual(
      planLifecycle({ people, contacts: [], problems: [] }, AS_OF).noAddress,
      ["P0013"]
    );
  });

  it("adds volunteers and alumni by their personal email", () => {
    const { people } = parseSheet(
      sheet({
        id: "P0031",
        roles: ["Volunteer"],
        personalEmail: "v@home.example",
      })
    );
    assert.deepEqual(
      addresses(intendedGroups(people, AS_OF)["grp-volunteers"]),
      ["v@home.example"]
    );
  });

  it("plans with reasons for each uncleared mentor", () => {
    const plan = planLifecycle(
      parseSheet(sheet(mentor("P0011", { "Background Screening Expiry": "" }))),
      AS_OF
    );
    assert.deepEqual(plan.notCleared, [
      { personId: "P0011", missing: ["Background Screening"] },
    ]);
  });
});

describe("the access gate: CORI current", () => {
  it("keeps a mentor without CORI out of every group, and says why", () => {
    const parsed = parseSheet(
      sheet(
        mentor("P0010", { "CORI Expiry": "" }),
        mentor("P0011", { "CORI Expiry": "2026-09-24" }),
        mentor("P0012")
      )
    );
    const groups = intendedGroups(parsed.people, AS_OF);
    for (const members of Object.values(groups)) {
      const ids = members.map((p) => p.personId);
      assert.ok(!ids.includes("P0010") && !ids.includes("P0011"));
    }
    assert.deepEqual(addresses(groups["grp-mentors"]), [
      "p0012@redhawkrobotics.org",
    ]);
    assert.deepEqual(planLifecycle(parsed, AS_OF).noAccess, [
      { personId: "P0010", why: "no CORI Expiry" },
      { personId: "P0011", why: "CORI expired 2026-09-24" },
    ]);
  });

  it("does not take a CORI date further out than CORI lasts", () => {
    const { people } = parseSheet(
      sheet(mentor("P0010", { "CORI Expiry": "2031-01-01" }))
    );
    assert.deepEqual(intendedGroups(people, AS_OF)["grp-mentors"], []);
  });

  it("admits a mentor with CORI current but YPT lapsed; they are not screened", () => {
    const parsed = parseSheet(
      sheet(mentor("P0010", { "YPT Expiry": "2026-08-01" }))
    );
    const groups = intendedGroups(parsed.people, AS_OF);
    assert.deepEqual(
      groups["grp-mentors"].map((p) => p.personId),
      ["P0010"]
    );
    assert.deepEqual(
      planLifecycle(parsed, AS_OF).notCleared.map((m) => m.personId),
      ["P0010"]
    );
  });

  it("asks a screened adult to join grp-ra", () => {
    const { people } = parseSheet(
      sheet(
        mentor("P0010", { "RA (Y/N)": "Y" }),
        mentor("P0011", { "RA (Y/N)": "Y", "YPT Expiry": "2026-08-01" })
      )
    );
    assert.deepEqual(
      intendedGroups(people, AS_OF)["grp-ra"].map((p) => p.personId),
      ["P0010"]
    );
  });
});

describe("grp-parents", () => {
  const P = "Parent/Guardian";

  it("is each Active student's Parent/Guardian addresses, lower-cased", () => {
    const { people } = parseSheet(
      sheet({
        ...student("P0020"),
        contacts: [
          ["Mom@Home.example", P, "1"],
          ["dad@home.example", P, "2"],
        ],
      })
    );
    assert.deepEqual([...intendedParents(people).keys()].sort(), [
      "dad@home.example",
      "mom@home.example",
    ]);
  });

  it("leaves out rank 99, other relationships, and a mentor's own parent", () => {
    const { people } = parseSheet(
      sheet(
        {
          ...student("P0020"),
          contacts: [
            ["nocontact@home.example", P, "99"],
            ["gran@home.example", "Grandparent", "1"],
          ],
        },
        { ...mentor("P0010"), contacts: [["mentors.mom@home.example", P, "1"]] }
      )
    );
    assert.deepEqual([...intendedParents(people).keys()], []);
  });

  it("leaves out a garbled rank and reports it, never the value", () => {
    const parsed = parseSheet(
      sheet({ ...student("P0020"), contacts: [["a@home.example", P, "one"]] })
    );
    assert.deepEqual([...intendedParents(parsed.people).keys()], []);
    const problem = parsed.problems.find((x) => x.tab === "Emergency_Contacts");
    assert.equal(problem?.message, "Rank is not a number");
    assert.ok(!JSON.stringify(parsed.problems).includes("a@home.example"));
  });

  it("keeps a parent for an Active sibling when the older one leaves", () => {
    const { people } = parseSheet(
      sheet(
        {
          ...student("P0020"),
          status: "Inactive",
          contacts: [["mom@home.example", P, "1"]],
        },
        { ...student("P0021"), contacts: [["mom@home.example", P, "1"]] }
      )
    );
    assert.deepEqual(
      [...intendedParents(people)],
      [["mom@home.example", ["P0021"]]]
    );
  });

  it("reports an Active student with no parent email", () => {
    const parsed = parseSheet(sheet(student("P0020")));
    assert.deepEqual(planLifecycle(parsed, AS_OF).noParentEmail, ["P0020"]);
  });
});

describe("a contact's CORI (#63): recorded, used for nothing yet", () => {
  const P = "Parent/Guardian";

  it("attaches the expiry to the parent", () => {
    const parsed = parseSheet(
      sheet({
        ...student("P0020"),
        contacts: [
          ["mom@home.example", P, "1", "2028-01-01"],
          ["dad@home.example", P, "2"],
        ],
      })
    );
    assert.deepEqual(
      parsed.contacts.map((p) => [p.email, p.coriExpiry]),
      [
        ["mom@home.example", "2028-01-01"],
        ["dad@home.example", null],
      ]
    );
    assert.deepEqual(parsed.problems, []);
  });

  it("reads one parent of siblings once, when their rows agree", () => {
    const parsed = parseSheet(
      sheet(
        {
          ...student("P0020"),
          contacts: [["h.smith@gmail.com", P, "1", "2028-01-01"]],
        },
        {
          ...student("P0021"),
          contacts: [["hsmith@gmail.com", P, "1", "2028-01-01"]],
        }
      )
    );
    assert.equal(parsed.contacts.length, 1);
    assert.equal(parsed.contacts[0]!.coriExpiry, "2028-01-01");
    assert.deepEqual(parsed.problems, []);
  });

  it("treats siblings' rows that disagree as not current, and says where", () => {
    for (const second of ["2027-06-01", ""]) {
      const parsed = parseSheet(
        sheet(
          {
            ...student("P0020"),
            contacts: [["mom@home.example", P, "1", "2028-01-01"]],
          },
          {
            ...student("P0021"),
            contacts: [["mom@home.example", P, "1", second]],
          }
        )
      );
      assert.equal(parsed.contacts[0]!.coriExpiry, null);
      const problem = parsed.problems.find(
        (x) => x.tab === "Emergency_Contacts"
      );
      assert.match(problem!.message, /differs.*P0020 row 2, P0021 row 3/);
      const text = JSON.stringify(parsed.problems);
      assert.ok(!text.includes("mom@home.example"));
      assert.ok(!text.includes("2028-01-01"));
    }
  });

  it("reports a malformed date once, never the value", () => {
    const parsed = parseSheet(
      sheet(
        {
          ...student("P0020"),
          contacts: [["mom@home.example", P, "1", "Jan 2028"]],
        },
        {
          ...student("P0021"),
          contacts: [["mom@home.example", P, "1", "2028-01-01"]],
        }
      )
    );
    assert.equal(parsed.contacts[0]!.coriExpiry, null);
    assert.deepEqual(
      parsed.problems.map((x) => x.message),
      ["CORI Expiry is not a YYYY-MM-DD date"]
    );
    assert.ok(!JSON.stringify(parsed.problems).includes("Jan 2028"));
  });

  it("is read for every contact: a mentor's parent, rank 99, a spouse", () => {
    const parsed = parseSheet(
      sheet(
        {
          ...student("P0020"),
          contacts: [["nocontact@home.example", P, "99", "2028-01-01"]],
        },
        {
          ...mentor("P0010"),
          contacts: [
            ["mentors.mom@home.example", P, "1", "2028-02-01"],
            ["spouse@home.example", "Spouse", "1", "2028-03-01"],
          ],
        }
      )
    );
    assert.deepEqual(
      parsed.contacts.map((c) => [c.email, c.coriExpiry]),
      [
        ["nocontact@home.example", "2028-01-01"],
        ["mentors.mom@home.example", "2028-02-01"],
        ["spouse@home.example", "2028-03-01"],
      ]
    );
    assert.deepEqual(parsed.problems, []);
    // grp-parents is unchanged: none of these is a student's contactable parent.
    assert.deepEqual([...intendedParents(parsed.people).keys()], []);
  });

  it("checks one contact across relationships: a mentor's spouse who is a parent", () => {
    const parsed = parseSheet(
      sheet(
        {
          ...mentor("P0010"),
          contacts: [["sam@home.example", "Spouse", "1", "2028-01-01"]],
        },
        { ...student("P0020"), contacts: [["sam@home.example", P, "1"]] }
      )
    );
    assert.equal(parsed.contacts[0]!.coriExpiry, null);
    assert.match(
      parsed.problems.map((x) => x.message).join("\n"),
      /differs.*P0010 row 2, P0020 row 3/
    );
  });

  it("reports a CORI Expiry with no Email to say whose it is", () => {
    const parsed = parseSheet(
      sheet({
        ...mentor("P0010"),
        contacts: [["", "Spouse", "1", "2028-01-01"]],
      })
    );
    assert.deepEqual(parsed.contacts, []);
    assert.deepEqual(
      parsed.problems.map((x) => x.message),
      ["CORI Expiry but no Email"]
    );
  });

  it("changes no group", () => {
    const contacts: Spec["contacts"] = [["mom@home.example", P, "1"]];
    const without = parseSheet(
      sheet({ ...mentor("P0010") }, { ...student("P0020"), contacts })
    );
    const withCori = parseSheet(
      sheet(
        { ...mentor("P0010") },
        {
          ...student("P0020"),
          contacts: [["mom@home.example", P, "1", "2028-01-01"]],
        }
      )
    );
    assert.deepEqual(withCori.people, without.people);
    assert.deepEqual(
      intendedGroups(withCori.people, AS_OF),
      intendedGroups(without.people, AS_OF)
    );
  });
});

describe("planning a Google Group: joining is automatic, leaving waits", () => {
  const plan = (
    specs: Spec[],
    actual: Parameters<typeof planGoogleGroups>[0]["actual"]
  ) => {
    const byGroup = new Map(
      planGoogleGroups({
        people: parseSheet(sheet(...specs)).people,
        actual,
        asOf: AS_OF,
      }).map((g) => [g.group, g])
    );
    return (g: Parameters<typeof byGroup.get>[0]) => byGroup.get(g)!;
  };
  const addrs = (xs: { address: string }[]) => xs.map((x) => x.address);

  it("adds everyone the sheet puts in a group", () => {
    const g = plan([student("P0020"), mentor("P0010")], {});
    assert.deepEqual(addrs(g("grp-students").add), ["p0020@school.example"]);
    assert.deepEqual(addrs(g("grp-all-team").add), [
      "p0010@redhawkrobotics.org",
      "p0020@school.example",
    ]);
    assert.equal(g("grp-students").refusal, null);
  });

  it("holds an Inactive student where they are", () => {
    const g = plan([{ ...student("P0020"), status: "Inactive" }], {
      "grp-students": ["p0020@school.example"],
    });
    assert.deepEqual(g("grp-students").automatic, []);
    assert.deepEqual(g("grp-students").held, [
      {
        address: "p0020@school.example",
        personIds: ["P0020"],
        reason: "inactive",
      },
    ]);
  });

  it("holds a graduate in grp-students and adds them to grp-alumni", () => {
    const g = plan(
      [
        {
          ...student("P0020"),
          roles: ["Alumni"],
          personalEmail: "grad@home.example",
        },
      ],
      { "grp-students": ["p0020@school.example"] }
    );
    assert.equal(g("grp-students").held[0]?.reason, "role_gone");
    assert.deepEqual(addrs(g("grp-alumni").add), ["grad@home.example"]);
  });

  it("holds a mentor whose CORI lapsed, and adds them nowhere new", () => {
    const g = plan([mentor("P0010", { "CORI Expiry": "2026-09-01" })], {
      "grp-mentors": ["p0010@redhawkrobotics.org"],
    });
    assert.equal(g("grp-mentors").held[0]?.reason, "no_access");
    assert.deepEqual(g("grp-all-team").add, []);
  });

  it("keeps an RA whose training lapsed, and asks nothing", () => {
    const g = plan(
      [mentor("P0010", { "RA (Y/N)": "Y", "YPT Expiry": "2026-08-01" })],
      { "grp-ra": ["p0010@redhawkrobotics.org"] }
    );
    assert.deepEqual(g("grp-ra").held, []);
    assert.deepEqual(g("grp-ra").automatic, []);
  });

  it("removes on its own only when a lead or RA flag is turned off", () => {
    const g = plan([mentor("P0010"), student("P0020")], {
      "grp-mentor-leads": [
        "p0010@redhawkrobotics.org",
        "x@redhawkrobotics.org",
      ],
      "grp-student-leads": ["p0020@school.example"],
    });
    assert.deepEqual(addrs(g("grp-mentor-leads").automatic), [
      "p0010@redhawkrobotics.org",
    ]);
    assert.deepEqual(addrs(g("grp-student-leads").automatic), [
      "p0020@school.example",
    ]);
  });

  it("holds an address nobody on the sheet is added by", () => {
    const g = plan([student("P0020")], {
      "grp-students": ["p0020@school.example", "Handadded@Example.org"],
    });
    assert.deepEqual(g("grp-students").held, [
      {
        address: "handadded@example.org",
        personIds: [],
        reason: "not_on_sheet",
      },
    ]);
  });

  it("holds a student's personal address rather than removing it", () => {
    const g = plan(
      [{ ...student("P0020"), personalEmail: "kid@home.example" }],
      { "grp-students": ["p0020@school.example", "kid@home.example"] }
    );
    assert.equal(g("grp-students").held[0]?.reason, "not_on_sheet");
  });

  it("never adds a mentor by a personal address in Official Email, and holds one already in", () => {
    const g = plan(
      [
        { ...mentor("P0010"), officialEmail: "pat@home.example" },
        { ...mentor("P0011"), officialEmail: "sam@home.example" },
      ],
      { "grp-mentors": ["pat@home.example"] }
    );
    assert.deepEqual(g("grp-mentors").add, []);
    assert.deepEqual(g("grp-mentors").automatic, []);
    assert.deepEqual(g("grp-mentors").held, [
      {
        address: "pat@home.example",
        personIds: ["P0010"],
        reason: "other_address",
      },
    ]);
  });

  it("removes nobody whose Official Email was blanked or mistyped", () => {
    for (const officialEmail of ["", "not an address", "typo@school.example"]) {
      const g = plan(
        [
          { ...student("P0020", { "Student Lead (Y/N)": "Y" }), officialEmail },
          student("P0021"),
        ],
        {
          "grp-students": ["p0020@school.example", "p0021@school.example"],
          "grp-student-leads": ["p0020@school.example"],
        }
      );
      for (const group of ["grp-students", "grp-student-leads"] as const) {
        assert.deepEqual(g(group).automatic, [], officialEmail);
        assert.deepEqual(
          g(group).held.map((h) => [h.address, h.reason]),
          [["p0020@school.example", "not_on_sheet"]],
          officialEmail
        );
      }
    }
  });

  it("holds a parent only when the last child's listing goes", () => {
    const P = "Parent/Guardian";
    const g = plan(
      [
        {
          ...student("P0020"),
          status: "Inactive",
          contacts: [
            ["mom@home.example", P, "1"],
            ["dad@home.example", P, "1"],
          ],
        },
        { ...student("P0021"), contacts: [["mom@home.example", P, "1"]] },
      ],
      { "grp-parents": ["mom@home.example", "dad@home.example"] }
    );
    assert.deepEqual(g("grp-parents").held, [
      {
        address: "dad@home.example",
        personIds: ["P0020"],
        reason: "parent_not_listed",
      },
    ]);
  });

  it("refuses when flags turned off would empty a group or take a quarter", () => {
    const leads = ["P0010", "P0011", "P0012", "P0013"];
    const g = plan(
      leads.map((id) => mentor(id)),
      {
        "grp-mentor-leads": leads.map(
          (id) => `${id.toLowerCase()}@redhawkrobotics.org`
        ),
      }
    );
    assert.equal(g("grp-mentor-leads").automatic.length, 4);
    assert.match(g("grp-mentor-leads").refusal ?? "", /empty the group/);
  });

  it("never counts held members toward the refusal", () => {
    const people = ["P0020", "P0021", "P0022", "P0023"].map((id) => ({
      ...student(id),
      status: "Inactive",
    }));
    const g = plan(people, {
      "grp-students": people.map((p) => `${p.id.toLowerCase()}@school.example`),
    });
    assert.equal(g("grp-students").held.length, 4);
    assert.equal(g("grp-students").refusal, null);
  });

  it("matches addresses whatever their case", () => {
    const g = plan([student("P0020")], {
      "grp-students": ["P0020@School.Example"],
    });
    assert.deepEqual(g("grp-students").add, []);
    assert.deepEqual(g("grp-students").held, []);
  });
});

describe("a Functional Account (#95): on the sheet, and nowhere else", () => {
  const functional: Spec = {
    id: "P0090",
    roles: ["Functional Account"],
    officialEmail: "p0090@redhawkrobotics.org",
  };
  const roster = (data: SheetData) =>
    planRoster({
      roster: [],
      sheet: parseSheet(data).people,
      accounts: [],
      firstApply: false,
    });

  it("parses with no sheet problem", () => {
    const { people, problems } = parseSheet(sheet(functional));
    assert.deepEqual(problems, []);
    assert.deepEqual(people[0]!.roles, ["Functional Account"]);
    assert.equal(people[0]!.officialEmail, "p0090@redhawkrobotics.org");
  });

  it("is reported, whatever its status, with no Official Email or one off the team's domain", () => {
    for (const status of ["Active", "Inactive"]) {
      const messages = (officialEmail: string) => {
        const { problems } = parseSheet(
          sheet({ ...functional, status, officialEmail })
        );
        return problems.map((p) => [p.tab, p.personId, p.message]);
      };
      assert.deepEqual(messages(""), [
        ["People", "P0090", "Functional Account with no Official Email"],
      ]);
      assert.deepEqual(messages("inbox@home.example"), [
        [
          "People",
          "P0090",
          "Functional Account's Official Email is not @redhawkrobotics.org",
        ],
      ]);
    }
  });

  it("gets no roster row, no onboarding request and no group", () => {
    const data = sheet(functional);
    const { people } = parseSheet(data);
    const planned = roster(data);
    assert.deepEqual(planned.changes, []);
    assert.deepEqual(planned.findings, []);
    // Even with a Slack account at its address, which `unknown_account` keeps
    // reporting because there is no roster row.
    const slack = [
      { id: "U90", email: "p0090@redhawkrobotics.org", deactivated: false },
    ];
    const directory = [
      {
        primaryEmail: "p0090@redhawkrobotics.org",
        aliases: [],
        suspended: false,
      },
    ];
    for (const accounts of [[], slack]) {
      assert.deepEqual(
        planOnboarding(people, accounts, directory, AS_OF).requests,
        []
      );
    }
    for (const [group, members] of Object.entries(
      intendedGroups(people, AS_OF)
    )) {
      assert.deepEqual(members, [], group);
    }
  });

  it("is reported, by Person ID, when the row has another role too", () => {
    for (const role of ["Mentor", "Student", "Volunteer", "Alumni"]) {
      const { problems } = parseSheet(
        sheet({
          ...functional,
          roles: ["Functional Account", role],
          ...(role === "Mentor" ? { mentor: CLEARED } : {}),
          ...(role === "Student"
            ? { student: {}, officialEmail: "p0090@school.example" }
            : {}),
        })
      );
      assert.deepEqual(
        problems.map((p) => [p.tab, p.personId, p.message]),
        [
          [
            "People_Roles",
            "P0090",
            `both Functional Account and ${role}; a functional account is ` +
              "not a person",
          ],
        ]
      );
    }
  });

  it("changes nothing about the other role: a student is still declared one, a mentor an adult", () => {
    const FA = "Functional Account";
    const mixed = sheet(
      { ...student("P0011"), roles: ["Student", FA] },
      { ...mentor("P0012"), roles: [FA, "Mentor"] }
    );
    const alone = sheet(student("P0011"), mentor("P0012"));
    const planned = roster(mixed);
    assert.deepEqual(
      planned.changes.map((c) => c.kind),
      ["create", "create"]
    );
    assert.deepEqual(planned.changes, roster(alone).changes);
    assert.match(JSON.stringify(planned.changes[0]), /"role":"student"/);
    assert.match(JSON.stringify(planned.changes[1]), /"role":"adult"/);

    const members = (data: SheetData) =>
      Object.entries(intendedGroups(parseSheet(data).people, AS_OF)).map(
        ([group, people]) => [group, addresses(people)]
      );
    assert.deepEqual(members(mixed), members(alone));
  });
});
