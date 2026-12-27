import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { personLabels } from "../src/domain/lifecycle/labels.js";
import type { OnboardingSlackAccount } from "../src/domain/lifecycle/onboarding.js";
import { formatOnboarding } from "../src/domain/lifecycle/onboardingReport.js";
import type { SheetPerson } from "../src/domain/lifecycle/sheet.js";
import {
  mentorSlackAddressFinding,
  mentorsOnAnotherAddress,
} from "../src/domain/lifecycle/slackAddress.js";
import { lifecycleAction } from "../src/slack/alerts.js";

/**
 * A mentor using Slack under an address that is not their Official Email
 * (#100): a warning naming them, and never the address in full. Everyone here
 * is made up.
 */

function person(extra: Partial<SheetPerson> = {}): SheetPerson {
  return {
    personId: "P0010",
    name: "Ana Example",
    shortName: "Ana E.",
    row: 2,
    officialEmail: "ana@rhr.example",
    offDomain: false,
    slackUserId: "U10",
    personalEmail: "ana.home@gmail.com",
    status: "active",
    roles: ["Mentor"],
    mentor: null,
    student: null,
    adminRoles: [],
    parentEmails: [],
    ...extra,
  };
}

const slack = (
  email: string | null,
  extra: Partial<OnboardingSlackAccount> = {}
): OnboardingSlackAccount => ({
  id: "U10",
  email,
  deactivated: false,
  ...extra,
});

const found = (p: SheetPerson, ...accounts: OnboardingSlackAccount[]) =>
  mentorsOnAnotherAddress([p], accounts).map((m) => m.personId);

describe("a mentor using Slack under another address", () => {
  it("is found by the Slack User ID on their row", () => {
    assert.deepEqual(found(person(), slack("ana.home@gmail.com")), ["P0010"]);
  });

  it("is not one whose Slack address is their Official Email, in any case", () => {
    assert.deepEqual(found(person(), slack("Ana@RHR.example")), []);
  });

  it("is not raised when an RHR address is also their Personal Email", () => {
    const p = person({ personalEmail: "ana@rhr.example" });
    assert.deepEqual(found(p, slack("ana@rhr.example")), []);
  });

  it("is only ever an Active mentor who is not also a student", () => {
    const other = slack("ana.home@gmail.com");
    for (const extra of [
      { status: "inactive" },
      { status: "unknown" },
      { roles: ["Student"] },
      { roles: ["Mentor", "Student"] },
      { roles: ["Volunteer"] },
      { roles: ["Alumni"] },
    ] satisfies Partial<SheetPerson>[]) {
      assert.deepEqual(found(person(extra), other), [], JSON.stringify(extra));
    }
    assert.deepEqual(found(person({ roles: ["Alumni", "Mentor"] }), other), [
      "P0010",
    ]);
  });

  it("says nothing when it cannot tell", () => {
    const other = slack("ana.home@gmail.com");
    // No ID on the sheet: an account by Personal Email is never guessed at.
    assert.deepEqual(found(person({ slackUserId: null }), other), []);
    assert.deepEqual(found(person({ officialEmail: null }), other), []);
    assert.deepEqual(found(person(), slack(null)), []);
    assert.deepEqual(found(person()), []);
    assert.deepEqual(
      found(person(), slack("ana.home@gmail.com", { deactivated: true })),
      []
    );
  });

  it("is one warning, naming them and hiding the address", () => {
    const [m] = mentorsOnAnotherAddress(
      [person()],
      [slack("Ana.Home@gmail.com")]
    );
    const f = mentorSlackAddressFinding(m!);
    assert.equal(f.kind, "mentor_slack_address");
    assert.equal(f.dedupeKey, "mentor_slack_address:P0010");
    assert.equal(f.severity, "warn");
    assert.match(f.summary, /^P0010 Ana Example, a mentor, uses Slack under/);
    assert.match(f.summary, /a…@gmail\.com/);
    assert.match(f.summary, /Nothing was changed/);
    assert.doesNotMatch(JSON.stringify(f), /ana\.home/i);
    // The default buttons: nothing here removes anyone.
    assert.equal(
      lifecycleAction({ kind: f.kind, dedupe_key: f.dedupeKey }),
      null
    );
  });

  it("is listed in the onboarding dry run without an address", () => {
    const text = formatOnboarding({
      plan: { requests: [], notReady: [], directoryChecked: true },
      labels: personLabels([person()]),
      asOf: "2026-12-27",
      slackAccounts: 10,
      directory: { count: 5 },
      channel: "#onboarding (C1)",
      channelIsFallback: false,
      otherSlackAddress: ["P0010"],
    });
    assert.match(
      text,
      /not their Official Email \(each a warning in the alert channel\): 1\n {2}P0010 Ana E\. \(Mentor\)\n/
    );
    assert.doesNotMatch(text, /gmail/);
  });
});
