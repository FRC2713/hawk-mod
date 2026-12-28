import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { GOOGLE_GROUP_IDS } from "../src/domain/lifecycle/groups.js";
import type { OnboardingSlackAccount } from "../src/domain/lifecycle/onboarding.js";
import {
  functionalAccounts,
  functionalAdmins,
  planOffboarding,
  planUnaccounted,
  type DomainGroup,
  type OffboardingAccount,
  type RosterEntry,
} from "../src/domain/lifecycle/offboarding.js";
import type { SheetPerson } from "../src/domain/lifecycle/sheet.js";

/**
 * Step 7 (capability I): what is left behind when someone leaves — an active
 * Google account, a live Slack account, a place in a group the sheet does not
 * compute — for a person to take away with a click. The planner takes
 * nothing away; these tests pin down who counts as leaving, and which of
 * their addresses.
 */

type Extra = {
  status?: SheetPerson["status"];
  roles?: SheetPerson["roles"];
  officialEmail?: string | null;
  slackUserId?: string | null;
  coriExpiry?: string | null;
  parentEmails?: string[];
};

function mentor(personId: string, extra: Extra = {}): SheetPerson {
  const id = personId.toLowerCase();
  return {
    personId,
    name: `Mentor ${personId}`,
    shortName: null,
    row: 2,
    officialEmail:
      extra.officialEmail === undefined
        ? `${id}@rhr.example`
        : extra.officialEmail,
    offDomain: false,
    slackUserId: extra.slackUserId ?? null,
    personalEmail: `${id}@personal.example`,
    status: extra.status ?? "active",
    roles: extra.roles ?? ["Mentor"],
    mentor: {
      row: 2,
      yptExpiry: "2027-08-01",
      screeningExpiry: "2028-06-01",
      coriExpiry:
        extra.coriExpiry === undefined ? "2028-06-01" : extra.coriExpiry,
      consentReleaseExpiry: null,
      dataPrivacyExpiry: null,
      mentorReadyCompleted: null,
      lead: false,
      ra: false,
    },
    student: null,
    adminRoles: [],
    parentEmails: extra.parentEmails ?? [],
  };
}

function student(personId: string, extra: Extra = {}): SheetPerson {
  const id = personId.toLowerCase();
  return {
    personId,
    name: `Student ${personId}`,
    shortName: null,
    row: 2,
    officialEmail:
      extra.officialEmail === undefined
        ? `${id}@school.example`
        : extra.officialEmail,
    offDomain: false,
    slackUserId: extra.slackUserId ?? null,
    personalEmail: `${id}@personal.example`,
    status: extra.status ?? "active",
    roles: extra.roles ?? ["Student"],
    mentor: null,
    student: {
      graduationYear: null,
      row: 2,
      lead: false,
      slackConsentExpiry: "2027-08-01",
    },
    adminRoles: [],
    parentEmails: extra.parentEmails ?? [],
  };
}

function volunteer(personId: string, extra: Extra = {}): SheetPerson {
  return {
    personId,
    name: `Volunteer ${personId}`,
    shortName: null,
    row: 2,
    officialEmail: "p0004@school.example",
    offDomain: false,
    slackUserId: null,
    personalEmail: `${personId.toLowerCase()}@personal.example`,
    status: extra.status ?? "active",
    roles: extra.roles ?? ["Volunteer"],
    mentor: null,
    student: null,
    adminRoles: [],
    parentEmails: [],
  };
}

/** A Google account the team owns, on the sheet as a Functional Account (#95). */
function functional(personId: string, extra: Extra = {}): SheetPerson {
  return {
    ...volunteer(personId, { roles: ["Functional Account"], ...extra }),
    name: `Account ${personId}`,
    officialEmail:
      extra.officialEmail === undefined
        ? `${personId.toLowerCase()}@rhr.example`
        : extra.officialEmail,
    personalEmail: null,
  };
}

function account(
  primaryEmail: string,
  extra: Partial<OffboardingAccount> = {}
): OffboardingAccount {
  return {
    primaryEmail,
    aliases: [],
    suspended: false,
    admin: false,
    ...extra,
  };
}

function slack(
  id: string,
  email: string | null,
  deactivated = false
): OnboardingSlackAccount {
  return { id, email, deactivated };
}

function group(
  name: string,
  members: [string, DomainGroup["members"][number]["role"]?][]
): DomainGroup {
  return {
    id: `id-${name}`,
    name,
    members: members.map(([address, role]) => ({
      address,
      role: role ?? "MEMBER",
    })),
  };
}

function plan(args: {
  people: SheetPerson[];
  roster?: RosterEntry[];
  slackAccounts?: OnboardingSlackAccount[];
  directory?: OffboardingAccount[] | null;
  groups?: DomainGroup[] | null;
}) {
  return planOffboarding({
    roster: [],
    slackAccounts: [],
    directory: [],
    groups: [],
    ...args,
  });
}

describe("offboarding: who is leaving", () => {
  it("leaves out everyone the sheet still declares", () => {
    const p = plan({
      people: [mentor("P0001"), student("P0002"), volunteer("P0003")],
      directory: [account("p0001@rhr.example")],
      slackAccounts: [
        slack("U1", "p0001@rhr.example"),
        slack("U2", "p0002@school.example"),
      ],
      groups: [
        group("grp-orders", [
          ["p0001@rhr.example"],
          ["p0003@personal.example"],
        ]),
      ],
    });
    assert.deepEqual(p.leavers, []);
  });

  it("an Inactive mentor leaves behind their Google account, Slack account and groups", () => {
    const p = plan({
      people: [mentor("P0001", { status: "inactive", slackUserId: "U1" })],
      directory: [account("p0001@rhr.example")],
      slackAccounts: [slack("U1", "p0001@rhr.example")],
      groups: [group("grp-orders", [["p0001@rhr.example", "OWNER"]])],
    });
    assert.deepEqual(p.leavers, [
      {
        personId: "P0001",
        name: "Mentor P0001",
        reason: { kind: "inactive" },
        google: { account: "p0001@rhr.example", admin: false },
        slack: { slackUserId: "U1" },
        groups: [
          {
            groupId: "id-grp-orders",
            groupName: "grp-orders",
            address: "p0001@rhr.example",
            role: "OWNER",
          },
        ],
      },
    ]);
  });

  it("a blank or unknown Active/Inactive is read as leaving, as the groups read it", () => {
    const p = plan({
      people: [mentor("P0001", { status: "unknown" })],
      directory: [account("p0001@rhr.example")],
    });
    assert.deepEqual(p.leavers[0]?.reason, { kind: "status_unknown" });
    assert.ok(p.leavers[0]?.google);
  });

  it("a mentor who is now only a Volunteer leaves their RHR account behind", () => {
    const p = plan({
      people: [mentor("P0001", { roles: ["Volunteer"] })],
      directory: [account("p0001@rhr.example")],
    });
    assert.deepEqual(p.leavers[0]?.reason, {
      kind: "role",
      roles: ["Volunteer"],
    });
    assert.equal(p.leavers[0]?.google?.account, "p0001@rhr.example");
  });

  it("a lapsed CORI is not leaving: that is cori_lapsed's, and suspends nothing", () => {
    const p = plan({
      people: [
        mentor("P0001", { coriExpiry: "2020-01-01", slackUserId: "U1" }),
      ],
      directory: [account("p0001@rhr.example")],
      slackAccounts: [slack("U1", "p0001@rhr.example")],
      groups: [group("grp-orders", [["p0001@rhr.example"]])],
    });
    assert.deepEqual(p.leavers, []);
  });

  it("someone leaving with nothing left behind is not listed", () => {
    const p = plan({
      people: [mentor("P0001", { status: "inactive" })],
      directory: [account("p0001@rhr.example", { suspended: true })],
      slackAccounts: [slack("U1", "p0001@rhr.example", true)],
    });
    assert.deepEqual(p.leavers, []);
  });
});

describe("offboarding: Google accounts", () => {
  it("a student has no Google account to suspend", () => {
    const p = plan({
      people: [student("P0002", { status: "inactive" })],
      directory: [account("p0001@rhr.example")],
      groups: [group("grp-orders", [["p0002@school.example"]])],
    });
    assert.equal(p.leavers[0]?.google, null);
    assert.equal(p.leavers[0]?.groups.length, 1);
  });

  it("an account holding an admin role is named, marked, and left to a Super Admin", () => {
    const p = plan({
      people: [mentor("P0001", { status: "inactive" })],
      directory: [account("p0001@rhr.example", { admin: true })],
    });
    assert.deepEqual(p.leavers[0]?.google, {
      account: "p0001@rhr.example",
      admin: true,
    });
  });

  it("finds the account behind an alias, and names its primary address", () => {
    const p = plan({
      people: [mentor("P0001", { status: "inactive" })],
      directory: [
        account("first.last@rhr.example", { aliases: ["p0001@rhr.example"] }),
      ],
    });
    assert.equal(p.leavers[0]?.google?.account, "first.last@rhr.example");
  });

  it("compares addresses lower-cased", () => {
    const p = plan({
      people: [
        mentor("P0001", {
          status: "inactive",
          officialEmail: "Pat@RHR.example",
        }),
      ],
      directory: [account("pat@rhr.example")],
    });
    assert.equal(p.leavers[0]?.google?.account, "pat@rhr.example");
  });

  it("never suspends an address an Active mentor still uses", () => {
    // Two rows with one Official Email is a sheet problem, not a reason to lock
    // out the person who is using it.
    const p = plan({
      people: [
        mentor("P0001", {
          status: "inactive",
          officialEmail: "shared@rhr.example",
        }),
        mentor("P0002", { officialEmail: "shared@rhr.example" }),
      ],
      directory: [account("shared@rhr.example")],
    });
    assert.deepEqual(p.leavers, []);
  });

  it("says Google was not read, and suspends nobody, when the directory is null", () => {
    const p = plan({
      people: [mentor("P0001", { status: "inactive", slackUserId: "U1" })],
      slackAccounts: [slack("U1", null)],
      directory: null,
    });
    assert.equal(p.directoryChecked, false);
    assert.equal(p.leavers[0]?.google, null);
    assert.deepEqual(p.leavers[0]?.slack, { slackUserId: "U1" });
  });
});

describe("offboarding: Slack accounts", () => {
  it("finds a leaver's live Slack account by their Slack User ID or their address", () => {
    const p = plan({
      people: [
        mentor("P0001", { status: "inactive", slackUserId: "U1" }),
        student("P0002", { status: "inactive" }),
      ],
      slackAccounts: [slack("U1", null), slack("U2", "p0002@school.example")],
    });
    assert.deepEqual(
      p.leavers.map((l) => [l.personId, l.slack?.slackUserId]),
      [
        ["P0001", "U1"],
        ["P0002", "U2"],
      ]
    );
  });

  it("a graduate who is now Active Alumni should leave Slack", () => {
    const p = plan({
      people: [student("P0002", { roles: ["Alumni"], slackUserId: "U2" })],
      slackAccounts: [slack("U2", "p0002@school.example")],
    });
    assert.deepEqual(p.leavers[0]?.reason, {
      kind: "role",
      roles: ["Alumni"],
    });
    assert.deepEqual(p.leavers[0]?.slack, { slackUserId: "U2" });
  });

  it("an Active mentor without CORI keeps their Slack account here: cori_lapsed asks about it", () => {
    const p = plan({
      people: [mentor("P0001", { coriExpiry: null, slackUserId: "U1" })],
      slackAccounts: [slack("U1", "p0001@rhr.example")],
    });
    assert.deepEqual(p.leavers, []);
  });

  it("never names a Slack account someone who belongs in Slack is using", () => {
    // A stale Slack User ID on a leaver's row that now belongs to an Active
    // student is the student's account.
    const p = plan({
      people: [
        mentor("P0001", { status: "inactive", slackUserId: "U9" }),
        student("P0002", { slackUserId: "U9" }),
      ],
      slackAccounts: [slack("U9", null)],
    });
    assert.deepEqual(p.leavers, []);
  });

  it("a former student now an Active mentor keeps the Slack account under their school address", () => {
    // Their Slack User ID is on their row: someone who belongs in Slack is
    // never asked about, whatever address the account has. The school address
    // is no longer known as theirs once Official Email is their RHR one, which
    // is why the sheet's "New mentor" steps take it out of groups first; here
    // it is a warning, never a removal.
    const former: SheetPerson = {
      ...mentor("P0004", { slackUserId: "U4" }),
      student: {
        graduationYear: null,
        row: 3,
        lead: false,
        slackConsentExpiry: null,
      },
    };
    const p = plan({
      people: [former],
      slackAccounts: [slack("U4", "p0004@school.example")],
      groups: [group("grp-orders", [["p0004@school.example"]])],
    });
    assert.deepEqual(p.leavers, []);
    assert.deepEqual(
      planUnaccounted({
        people: [former],
        roster: [],
        directory: null,
        groups: [group("grp-orders", [["p0004@school.example"]])],
      }).outsiders.map((o) => o.address),
      ["p0004@school.example"]
    );
  });
});

describe("offboarding: groups the sheet does not compute", () => {
  it("lists every untracked group, with the role held there, and never a tracked one", () => {
    const tracked: DomainGroup = {
      id: GOOGLE_GROUP_IDS["grp-mentors"],
      name: "grp-mentors",
      members: [{ address: "p0001@rhr.example", role: "MEMBER" }],
    };
    const p = plan({
      people: [mentor("P0001", { status: "inactive" })],
      directory: null,
      groups: [
        tracked,
        group("grp-orders", [["p0001@rhr.example", "MANAGER"]]),
        group("grp-grants", [["P0001@RHR.example"]]),
        group("grp-contact", [["someone@else.example"]]),
      ],
    });
    assert.deepEqual(
      p.leavers[0]?.groups.map((g) => [g.groupName, g.role]),
      [
        ["grp-grants", "MEMBER"],
        ["grp-orders", "MANAGER"],
      ]
    );
  });

  it("a graduate now Active Alumni leaves their Official Email behind and keeps their Personal Email", () => {
    const p = plan({
      people: [student("P0002", { roles: ["Alumni"] })],
      groups: [
        group("grp-orders", [
          ["p0002@school.example"],
          ["p0002@personal.example"],
        ]),
      ],
    });
    assert.deepEqual(
      p.leavers[0]?.groups.map((g) => g.address),
      ["p0002@school.example"]
    );
  });

  it("an Inactive volunteer leaves their Personal Email behind", () => {
    const p = plan({
      people: [volunteer("P0003", { status: "inactive" })],
      groups: [group("grp-orders", [["p0003@personal.example"]])],
    });
    assert.deepEqual(
      p.leavers[0]?.groups.map((g) => g.address),
      ["p0003@personal.example"]
    );
  });

  it("never looks for a mentor's or a student's Personal Email", () => {
    const p = plan({
      people: [
        mentor("P0001", { status: "inactive", officialEmail: null }),
        student("P0002", { status: "inactive", officialEmail: null }),
      ],
      groups: [
        group("grp-orders", [
          ["p0001@personal.example"],
          ["p0002@personal.example"],
        ]),
      ],
    });
    assert.deepEqual(p.leavers, []);
  });

  it("a parent address an Active student lists is never left behind", () => {
    // An Inactive volunteer who is also an Active student's parent, at the
    // same address: that address is still in use.
    const p = plan({
      people: [
        volunteer("P0003", { status: "inactive" }),
        student("P0002", { parentEmails: ["p0003@personal.example"] }),
      ],
      groups: [group("grp-orders", [["p0003@personal.example"]])],
    });
    assert.deepEqual(p.leavers, []);
  });

  it("says the groups were not read when they could not be", () => {
    const p = plan({
      people: [mentor("P0001", { status: "inactive" })],
      directory: [account("p0001@rhr.example")],
      groups: null,
    });
    assert.equal(p.groupsChecked, false);
    assert.deepEqual(p.leavers[0]?.groups, []);
  });
});

describe("offboarding: rows gone from the sheet", () => {
  it("uses hawk-mod's roster for someone whose Person ID is gone", () => {
    const p = plan({
      people: [mentor("P0001")],
      roster: [
        {
          personId: "P0001",
          name: "Mentor P0001",
          email: "p0001@rhr.example",
          slackUserId: "U1",
        },
        {
          personId: "P0009",
          name: "Gone P0009",
          email: "p0009@rhr.example",
          slackUserId: "U9",
        },
      ],
      directory: [account("p0001@rhr.example"), account("p0009@rhr.example")],
      slackAccounts: [slack("U1", null), slack("U9", null)],
      groups: [group("grp-orders", [["p0009@rhr.example"]])],
    });
    assert.deepEqual(p.leavers, [
      {
        personId: "P0009",
        name: "Gone P0009",
        reason: { kind: "gone" },
        google: { account: "p0009@rhr.example", admin: false },
        slack: { slackUserId: "U9" },
        groups: [
          {
            groupId: "id-grp-orders",
            groupName: "grp-orders",
            address: "p0009@rhr.example",
            role: "MEMBER",
          },
        ],
      },
    ]);
  });

  it("a gone row whose address someone on the sheet now uses leaves nothing behind", () => {
    const p = plan({
      people: [mentor("P0001")],
      roster: [
        {
          personId: "P0009",
          name: "Gone P0009",
          email: "p0001@rhr.example",
          slackUserId: null,
        },
      ],
      directory: [account("p0001@rhr.example")],
    });
    assert.deepEqual(p.leavers, []);
  });
});

describe("what nobody on the sheet accounts for", () => {
  function unaccounted(args: {
    people: SheetPerson[];
    roster?: RosterEntry[];
    directory?: OffboardingAccount[] | null;
    groups?: DomainGroup[] | null;
  }) {
    return planUnaccounted({ roster: [], directory: [], groups: [], ...args });
  }

  it("lists active Google accounts no Official Email reaches, and counts suspended ones", () => {
    const u = unaccounted({
      people: [
        mentor("P0001"),
        mentor("P0002", { status: "inactive" }),
        mentor("P0003", { officialEmail: "alias@rhr.example" }),
      ],
      roster: [
        {
          personId: "P0009",
          name: "Gone",
          email: "p0009@rhr.example",
          slackUserId: null,
        },
      ],
      directory: [
        account("p0001@rhr.example"),
        // An Inactive mentor's account is on the sheet: it is a leaver's.
        account("p0002@rhr.example"),
        // Reached through an alias.
        account("first.last@rhr.example", { aliases: ["alias@rhr.example"] }),
        account("p0009@rhr.example"),
        account("hawk-mod@rhr.example", { admin: true }),
        account("orders@rhr.example"),
        account("old.mentor@rhr.example", { suspended: true }),
      ],
    });
    assert.deepEqual(u.accounts, [
      { account: "hawk-mod@rhr.example", admin: true },
      { account: "orders@rhr.example", admin: false },
    ]);
    assert.equal(u.suspended, 1);
  });

  it("a mentor's Personal Email never accounts for a Google account, whatever their status or other role", () => {
    for (const status of ["active", "inactive", "unknown"] as const) {
      for (const roles of [
        ["Mentor"],
        ["Mentor", "Alumni"],
        ["Mentor", "Functional Account"],
      ] satisfies SheetPerson["roles"][]) {
        const typed = {
          ...mentor("P0001", { status, roles }),
          personalEmail: "inbox@rhr.example",
        };
        const directory = [
          account("p0001@rhr.example"),
          account("inbox@rhr.example", { admin: true }),
        ];
        assert.deepEqual(
          unaccounted({ people: [typed], directory }).accounts,
          [{ account: "inbox@rhr.example", admin: true }],
          `${status} ${roles.join("+")}`
        );
        // Nor is the shared account offered for suspension with the mentor's.
        for (const l of plan({ people: [typed], directory }).leavers) {
          assert.equal(l.google?.account, "p0001@rhr.example");
        }
        // A row of its own accounts for it.
        assert.deepEqual(
          unaccounted({
            people: [
              typed,
              functional("P0090", { officialEmail: "inbox@rhr.example" }),
            ],
            directory,
          }).accounts,
          []
        );
      }
    }
  });

  it("warns about members of other groups the sheet does not have, never of the nine it computes", () => {
    const tracked: DomainGroup = {
      id: GOOGLE_GROUP_IDS["grp-mentors"],
      name: "grp-mentors",
      members: [{ address: "stranger@gmail.example", role: "MEMBER" }],
    };
    const u = unaccounted({
      people: [
        mentor("P0001"),
        volunteer("P0003", { status: "inactive" }),
        student("P0002", { parentEmails: ["mom@home.example"] }),
      ],
      directory: null,
      groups: [
        tracked,
        group("grp-orders", [
          ["p0001@rhr.example"],
          // Under the mentor's name, not as an outsider.
          ["p0001@personal.example"],
          ["p0003@personal.example"],
          ["mom@home.example"],
          ["vendor@supplier.example", "MANAGER"],
        ]),
        group("bonfire", [["Friend@Gmail.example"]]),
      ],
    });
    assert.deepEqual(
      u.outsiders.map((o) => [o.groupName, o.address, o.role]),
      [
        ["bonfire", "friend@gmail.example", "MEMBER"],
        ["grp-orders", "vendor@supplier.example", "MANAGER"],
      ]
    );
  });

  it("warns about a student's Personal Email in a group: it is never a way in", () => {
    const u = unaccounted({
      people: [student("P0002")],
      groups: [group("grp-orders", [["p0002@personal.example"]])],
    });
    assert.deepEqual(
      u.outsiders.map((o) => o.address),
      ["p0002@personal.example"]
    );
  });

  it("names a mentor in a group by Personal Email, once, with every group", () => {
    const u = unaccounted({
      people: [mentor("P0001"), mentor("P0004", { status: "inactive" })],
      groups: [
        group("grp-orders", [
          ["p0001@rhr.example"],
          ["p0001@personal.example", "MANAGER"],
          ["p0004@personal.example"],
        ]),
        group("bonfire", [["P0001@Personal.example"]]),
      ],
    });
    assert.deepEqual(u.outsiders, []);
    assert.deepEqual(
      u.mentors.map((m) => [
        m.personId,
        m.status,
        m.groups.map((g) => [g.groupName, g.role]),
      ]),
      [
        [
          "P0001",
          "active",
          [
            ["bonfire", "MEMBER"],
            ["grp-orders", "MANAGER"],
          ],
        ],
        ["P0004", "inactive", [["grp-orders", "MEMBER"]]],
      ]
    );
  });

  it("leaves a mentor's Personal Email alone where it is right to be there", () => {
    const groups = [group("grp-orders", [["p0001@personal.example"]])];
    // An RHR address typed in both columns.
    assert.deepEqual(
      unaccounted({
        people: [mentor("P0001", { officialEmail: "p0001@personal.example" })],
        groups,
      }).mentors,
      []
    );
    // A mentor who is also a student's parent.
    const parent = unaccounted({
      people: [
        mentor("P0001"),
        student("P0002", { parentEmails: ["p0001@personal.example"] }),
      ],
      groups,
    });
    assert.deepEqual([parent.mentors, parent.outsiders], [[], []]);
    // The groups the sheet does compute are the groups run's business.
    assert.deepEqual(
      unaccounted({
        people: [mentor("P0001")],
        groups: [
          {
            id: GOOGLE_GROUP_IDS["grp-mentors"],
            name: "grp-mentors",
            members: [{ address: "p0001@personal.example", role: "MEMBER" }],
          },
        ],
      }).mentors,
      []
    );
  });

  it("changes nothing about who is leaving", () => {
    const { leavers } = planOffboarding({
      people: [mentor("P0001"), mentor("P0004", { status: "inactive" })],
      roster: [],
      slackAccounts: [],
      directory: [],
      groups: [
        group("grp-orders", [
          ["p0001@personal.example"],
          ["p0004@personal.example"],
        ]),
      ],
    });
    assert.deepEqual(leavers, []);
  });

  it("counts a Google alias in a group as its account", () => {
    const u = unaccounted({
      people: [mentor("P0001")],
      directory: [
        account("p0001@rhr.example", { aliases: ["pat@rhr.example"] }),
      ],
      groups: [group("grp-orders", [["pat@rhr.example"]])],
    });
    assert.deepEqual(u.outsiders, []);
  });

  it("lists nothing it could not read", () => {
    const u = unaccounted({
      people: [],
      directory: null,
      groups: null,
    });
    assert.deepEqual(u, {
      accounts: [],
      suspended: 0,
      outsiders: [],
      mentors: [],
    });
  });
});

describe("Functional Accounts (#95)", () => {
  const SELF = "hawk-mod@rhr.example";
  const warned = (
    people: SheetPerson[],
    directory: OffboardingAccount[] | null
  ) => functionalAdmins(functionalAccounts(people, directory), SELF);

  it("an Active one is accounted for, by any address of its account, and leaves nothing behind", () => {
    const people = [functional("P0090"), functional("P0091")];
    const directory = [
      account("p0090@rhr.example"),
      account("renamed@rhr.example", { aliases: ["p0091@rhr.example"] }),
      account("orders@rhr.example"),
    ];
    assert.deepEqual(
      planUnaccounted({ people, roster: [], directory, groups: [] }).accounts,
      [{ account: "orders@rhr.example", admin: false }]
    );
    assert.deepEqual(plan({ people, directory }).leavers, []);
  });

  it("warns about one whose account holds an admin role, and not one whose does not", () => {
    assert.deepEqual(
      warned(
        [functional("P0090"), functional("P0091"), functional("P0092")],
        [
          account("p0090@rhr.example", { admin: true }),
          account("p0091@rhr.example"),
          // Found through an alias, and named by its primary address.
          account("Renamed@rhr.example", {
            admin: true,
            aliases: ["P0092@rhr.example"],
          }),
        ]
      ),
      [
        {
          personId: "P0090",
          name: "Account P0090",
          account: "p0090@rhr.example",
        },
        {
          personId: "P0092",
          name: "Account P0092",
          account: "renamed@rhr.example",
        },
      ]
    );
  });

  it("warns once when two rows reach one account", () => {
    const people = [
      functional("P0090"),
      functional("P0091", { officialEmail: "alias@rhr.example" }),
    ];
    assert.deepEqual(
      warned(people, [
        account("p0090@rhr.example", {
          admin: true,
          aliases: ["alias@rhr.example"],
        }),
      ]).map((a) => a.personId),
      ["P0090"]
    );
  });

  it("still warns when the row wrongly has another role too", () => {
    const both = {
      ...mentor("P0090", {
        roles: ["Mentor", "Functional Account"],
        officialEmail: "inbox@rhr.example",
      }),
    };
    const directory = [
      account("p0090@rhr.example"),
      account("inbox@rhr.example", { admin: true }),
    ];
    assert.deepEqual(
      warned([both], directory).map((a) => a.account),
      ["inbox@rhr.example"]
    );
  });

  it("never warns about hawk-mod's own account, a suspended one, or a person's", () => {
    const own = functional("P0090", { officialEmail: SELF });
    assert.deepEqual(
      warned(
        [own, functional("P0091"), mentor("P0001")],
        [
          account("Hawk-Mod@rhr.example", { admin: true }),
          account("p0091@rhr.example", { admin: true, suspended: true }),
          account("p0001@rhr.example", { admin: true }),
        ]
      ),
      []
    );
  });

  it("its Personal Email accounts for nothing: only its Official Email is checked for an admin role", () => {
    const row = {
      ...functional("P0090", { officialEmail: null }),
      personalEmail: "inbox@rhr.example",
    };
    const directory = [account("inbox@rhr.example", { admin: true })];
    assert.deepEqual(warned([row], directory), []);
    assert.deepEqual(
      planUnaccounted({ people: [row], roster: [], directory, groups: [] })
        .accounts,
      [{ account: "inbox@rhr.example", admin: true }]
    );
  });

  it("hides nothing the row's other role left behind", () => {
    const directory = [account("p0090@rhr.example")];
    const left = (roles: SheetPerson["roles"]) =>
      plan({ people: [functional("P0090", { roles })], directory }).leavers.map(
        (l) => l.google?.account
      );
    assert.deepEqual(left(["Alumni"]), ["p0090@rhr.example"]);
    assert.deepEqual(left(["Alumni", "Functional Account"]), [
      "p0090@rhr.example",
    ]);
    assert.deepEqual(left(["Functional Account"]), []);
  });

  it("an Inactive one is a leaver with an account to suspend, not an admin warning", () => {
    const people = [functional("P0090", { status: "inactive" })];
    const directory = [account("p0090@rhr.example", { admin: true })];
    assert.deepEqual(warned(people, directory), []);
    const [l] = plan({ people, directory }).leavers;
    assert.equal(l?.personId, "P0090");
    assert.deepEqual(l?.reason, { kind: "inactive" });
    assert.deepEqual(l?.google, { account: "p0090@rhr.example", admin: true });
  });

  it("lists every one on the sheet, with no account when Google was not read", () => {
    const people = [
      functional("P0091", { status: "inactive" }),
      functional("P0090"),
      mentor("P0001"),
    ];
    assert.deepEqual(
      functionalAccounts(people, null).map((f) => [
        f.personId,
        f.status,
        f.google,
      ]),
      [
        ["P0090", "active", null],
        ["P0091", "inactive", null],
      ]
    );
    assert.deepEqual(warned(people, null), []);
  });
});
