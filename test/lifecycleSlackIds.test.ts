import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { personLabels } from "../src/domain/lifecycle/labels.js";
import {
  planOnboarding,
  slackStanding,
  type DirectoryAccount,
} from "../src/domain/lifecycle/onboarding.js";
import type { SheetPerson } from "../src/domain/lifecycle/sheet.js";
import {
  formatSlackIds,
  planSlackIds,
  type SlackAccount,
} from "../src/domain/lifecycle/slackIds.js";
import { guardWrites, type CellWrite } from "../src/google/sheets.js";

let row = 2;

function mentor(
  personId: string,
  officialEmail: string | null,
  slackUserId: string | null = null
): SheetPerson {
  return {
    personId,
    name: personId,
    shortName: null,
    row: row++,
    officialEmail,
    offDomain: false,
    slackUserId: slackUserId,
    personalEmail: null,
    status: "active",
    roles: ["Mentor"],
    mentor: {
      row: 2,
      yptExpiry: null,
      screeningExpiry: null,
      coriExpiry: null,
      consentReleaseExpiry: null,
      dataPrivacyExpiry: null,
      mentorReadyCompleted: null,
      lead: false,
      ra: false,
    },
    student: null,
    adminRoles: [],
    parentEmails: [],
  };
}

function student(
  personId: string,
  officialEmail: string | null,
  slackUserId: string | null = null
): SheetPerson {
  return {
    personId,
    name: personId,
    shortName: null,
    row: row++,
    officialEmail,
    offDomain: false,
    slackUserId: slackUserId,
    personalEmail: null,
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
  };
}

const account = (
  id: string,
  email: string | null,
  live = true
): SlackAccount => ({
  id,
  email,
  live,
});

const kinds = (people: SheetPerson[], accounts: SlackAccount[]) =>
  planSlackIds(people, accounts).map((d) => [d.personId, d.kind]);

describe("Slack ID write-back", () => {
  it("fills a blank cell from an exact email match", () => {
    const [d] = planSlackIds(
      [mentor("P0010", "ana@redhawkrobotics.org")],
      [account("U1", "Ana@RedHawkRobotics.org")]
    );
    assert.equal(d?.kind, "write");
    assert.equal(d?.kind === "write" && d.slackUserId, "U1");
  });

  it("matches a student by their school address in Official Email", () => {
    const [d] = planSlackIds(
      [student("P0020", "kid@school.example")],
      [account("U2", "kid@school.example")]
    );
    assert.equal(d?.kind, "write");
  });

  it("leaves a correct cell alone", () => {
    assert.deepEqual(
      kinds(
        [mentor("P0010", "ana@redhawkrobotics.org", "U1")],
        [account("U1", "ana@redhawkrobotics.org")]
      ),
      [["P0010", "unchanged"]]
    );
  });

  it("reports someone with no Slack account, and writes nothing", () => {
    assert.deepEqual(kinds([mentor("P0010", "ana@redhawkrobotics.org")], []), [
      ["P0010", "not_in_slack"],
    ]);
  });

  it("never matches a deactivated account or a bot", () => {
    assert.deepEqual(
      kinds(
        [mentor("P0010", "ana@redhawkrobotics.org")],
        [account("U1", "ana@redhawkrobotics.org", false)]
      ),
      [["P0010", "not_in_slack"]]
    );
  });

  it("never overwrites an ID that disagrees with the match", () => {
    const [d] = planSlackIds(
      [mentor("P0010", "ana@redhawkrobotics.org", "U9")],
      [account("U1", "ana@redhawkrobotics.org"), account("U9", "other@x.org")]
    );
    assert.equal(d?.kind, "conflict");
    assert.equal(
      d?.kind === "conflict" && d.reason,
      "the email matches a different Slack account"
    );
  });

  it("points at the People row, the only place an ID is written", () => {
    const p = { ...mentor("P0010", "ana@redhawkrobotics.org"), row: 41 };
    const [d] = planSlackIds([p], [account("U1", "ana@redhawkrobotics.org")]);
    assert.equal(d?.row, 41);
  });

  it("never matches by Personal Email", () => {
    const p = { ...mentor("P0010", null), personalEmail: "ana@home.example" };
    assert.deepEqual(kinds([p], [account("U1", "ana@home.example")]), [
      ["P0010", "not_in_slack"],
    ]);
  });

  it("fills nobody's but a mentor's or student's, and still sees an ID on two rows", () => {
    const graduate: SheetPerson = {
      ...student("P0020", "kid@school.example"),
      roles: ["Alumni"],
    };
    const accounts = [account("U2", "kid@school.example")];
    assert.deepEqual(kinds([graduate], accounts), []);
    assert.deepEqual(
      kinds(
        [
          { ...graduate, slackUserId: "U2" },
          mentor("P0010", "ana@redhawkrobotics.org", "U2"),
        ],
        accounts
      ),
      [
        ["P0020", "conflict"],
        ["P0010", "conflict"],
      ]
    );
  });

  it("reports a recorded ID whose account is gone", () => {
    const [d] = planSlackIds(
      [mentor("P0010", "ana@redhawkrobotics.org", "U9")],
      [account("U9", "ana@redhawkrobotics.org", false)]
    );
    assert.equal(
      d?.kind === "conflict" && d.reason,
      "the recorded Slack ID is not an active Slack account"
    );
  });

  it("keeps a recorded ID whose account an administrator deactivated", () => {
    const [d] = planSlackIds(
      [mentor("P0010", "ana@redhawkrobotics.org", "U9")],
      [
        {
          id: "U9",
          email: "ana@redhawkrobotics.org",
          live: false,
          deactivated: true,
        },
      ]
    );
    assert.equal(d?.kind, "deactivated");
  });

  it("trusts a hand-typed ID whose account signed up with another email", () => {
    const [d] = planSlackIds(
      [mentor("P0010", "ana@redhawkrobotics.org", "U9")],
      [account("U9", "ana.personal@gmail.example")]
    );
    assert.equal(d?.kind, "typed");
  });

  it("trusts a hand-typed ID for someone with no identity email yet", () => {
    const [d] = planSlackIds(
      [mentor("P0010", null, "U9")],
      [account("U9", "ana.personal@gmail.example")]
    );
    assert.equal(d?.kind, "typed");
  });

  it("writes neither row when one address is typed for two people", () => {
    assert.deepEqual(
      kinds(
        [
          mentor("P0010", "ana@redhawkrobotics.org"),
          mentor("P0011", "ana@redhawkrobotics.org"),
        ],
        [account("U1", "ana@redhawkrobotics.org")]
      ),
      [
        ["P0010", "conflict"],
        ["P0011", "conflict"],
      ]
    );
  });

  it("will not hand out an ID another row already holds", () => {
    assert.deepEqual(
      kinds(
        [
          mentor("P0010", "ana@redhawkrobotics.org"),
          mentor("P0011", "ben@redhawkrobotics.org", "U1"),
        ],
        [account("U1", "ana@redhawkrobotics.org")]
      ),
      [
        ["P0010", "conflict"],
        ["P0011", "conflict"],
      ]
    );
  });
});

describe("people with no Slack account, in the slack-ids report", () => {
  const TODAY = "2026-12-27";
  const LATER = "2027-08-01";

  const withCori = (p: SheetPerson, coriExpiry: string): SheetPerson => ({
    ...p,
    mentor: p.mentor && { ...p.mentor, coriExpiry },
  });
  const withConsent = (p: SheetPerson, expiry: string): SheetPerson => ({
    ...p,
    student: p.student && { ...p.student, slackConsentExpiry: expiry },
  });
  const google = (primaryEmail: string): DirectoryAccount => ({
    primaryEmail,
    aliases: [],
    suspended: false,
  });

  /** The report the way `slackIdsReport` builds it. */
  function report(
    people: SheetPerson[],
    accounts: SlackAccount[] = [],
    directory: DirectoryAccount[] | null = null
  ): string[] {
    const plan = planOnboarding(
      people,
      accounts.map((a) => ({
        id: a.id,
        email: a.email,
        deactivated: !a.live,
      })),
      directory,
      TODAY
    );
    return formatSlackIds(
      planSlackIds(people, accounts),
      personLabels(people),
      (id) =>
        slackStanding(
          people.find((p) => p.personId === id)!,
          plan
        )
    );
  }

  /** The lines under a heading, up to the next one. */
  function under(lines: string[], heading: string): string[] {
    const at = lines.indexOf(heading);
    assert.notEqual(at, -1, `${heading} not in:\n${lines.join("\n")}`);
    const rest = lines.slice(at + 1);
    const end = rest.findIndex((l) => !l.startsWith("  "));
    return rest.slice(0, end === -1 ? undefined : end);
  }

  it("counts inactive people and never names them", () => {
    const lines = report([
      { ...mentor("P0010", "ana@redhawkrobotics.org"), status: "inactive" },
      { ...student("P0020", "kid@school.example"), status: "inactive" },
    ]);
    assert.ok(lines.includes("Inactive, no Slack account needed: 2"));
    assert.ok(lines.includes("Ready for Slack, no account yet: 0"));
    assert.ok(lines.includes("Active, not ready for Slack: 0"));
    assert.ok(!lines.join("\n").includes("P00"), lines.join("\n"));
  });

  it("says what an active person is waiting for", () => {
    const lines = report([
      student("P0020", "kid@school.example"),
      withConsent(student("P0021", null), LATER),
      mentor("P0010", "ana@redhawkrobotics.org"),
      withCori(mentor("P0011", "ben@redhawkrobotics.org"), "2026-01-01"),
      withCori(mentor("P0012", null), LATER),
    ]);
    const waiting = under(lines, "Active, not ready for Slack: 5");
    for (const [id, reason] of [
      ["P0020", "no Slack Consent Expiry on the sheet"],
      ["P0021", "no Official Email on the sheet"],
      ["P0010", "no CORI Expiry on the sheet"],
      ["P0011", "CORI has expired"],
      ["P0012", "no Official Email on the sheet"],
    ] as const) {
      assert.ok(
        waiting.some((l) => l.includes(id) && l.endsWith(`: ${reason}`)),
        `${id}: ${waiting.join("\n")}`
      );
    }
  });

  it("names who is ready, and whose account only needs reactivating", () => {
    const lines = report(
      [
        withConsent(student("P0020", "kid@school.example"), LATER),
        withConsent(student("P0021", "two@school.example"), LATER),
      ],
      [account("U2", "two@school.example", false)]
    );
    const ready = under(lines, "Ready for Slack, no account yet: 2");
    assert.ok(ready[0]?.includes("P0020") && !ready[0].includes("deactivated"));
    assert.ok(ready[1]?.includes("P0021"));
    assert.ok(ready[1]?.endsWith("their Slack account is deactivated"));
  });

  it("agrees with onboarding that a Google account comes first", () => {
    const ana = withCori(mentor("P0010", "ana@redhawkrobotics.org"), LATER);
    assert.match(
      under(report([ana], [], []), "Active, not ready for Slack: 1")[0] ?? "",
      /Google account has not been created yet$/
    );
    assert.equal(
      under(
        report([ana], [], [google("ana@redhawkrobotics.org")]),
        "Ready for Slack, no account yet: 1"
      ).length,
      1
    );
  });

  it("never calls someone inactive on an unreadable status", () => {
    const lines = report([
      { ...student("P0020", "kid@school.example"), status: "unknown" },
    ]);
    assert.ok(lines.includes("Inactive, no Slack account needed: 0"));
    assert.equal(
      under(
        lines,
        "No Slack account, and Active/Inactive is not clear on the sheet: 1"
      ).length,
      1
    );
  });
});

describe("guarded sheet writes", () => {
  const write = (personId: string, row: number): CellWrite => ({
    tab: "Mentor_Details",
    row,
    header: "Slack User ID",
    personId,
    value: "U1",
  });

  // Row 1 is the header; each array is a column from row 1 down.
  const sheetNow =
    (ids: string[], slack: string[]) => (_tab: string, header: string) =>
      header === "Person ID"
        ? ["Person ID", ...ids]
        : ["Slack User ID", ...slack];

  it("writes when the row still belongs to the same person and is blank", () => {
    const { ok, skipped } = guardWrites(
      [write("P0010", 2)],
      sheetNow(["P0010"], [""])
    );
    assert.equal(ok.length, 1);
    assert.equal(skipped.length, 0);
  });

  it("skips a row that someone sorted or inserted above", () => {
    // Planned when P0010 was on row 2; someone has since inserted P0011.
    const { ok, skipped } = guardWrites(
      [write("P0010", 2)],
      sheetNow(["P0011", "P0010"], ["", ""])
    );
    assert.equal(ok.length, 0);
    assert.equal(skipped[0]?.reason, "the row now holds someone else");
  });

  it("skips a cell someone filled in meanwhile", () => {
    const { skipped } = guardWrites(
      [write("P0010", 2)],
      sheetNow(["P0010"], ["U7"])
    );
    assert.equal(skipped[0]?.reason, "the cell is no longer blank");
  });

  it("skips a row that no longer exists", () => {
    const { skipped } = guardWrites(
      [write("P0010", 5)],
      sheetNow(["P0010"], [])
    );
    assert.equal(skipped.length, 1);
  });
});
