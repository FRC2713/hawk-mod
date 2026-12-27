import type { IsoDate } from "../dates.js";
import { consentStatus, mayHoldAccount } from "../rules/consent.js";
import { hasAccess } from "./groups.js";
import { groupAddress, type SheetPerson } from "./sheet.js";

/**
 * Step 6 of the lifecycle sync (capability H): what hawk-mod asks a person to
 * do so that someone the sheet declares can get into Google and Slack. Pure —
 * sheet people, Slack accounts and Google accounts in, requests out — so
 * every rule is a test with plain objects (docs/lifecycle-sync.md, "What
 * hawk-mod asks a human to do").
 *
 * hawk-mod creates nothing here. Slack Pro has no invite API, and Google
 * accounts are made by a Super Admin (decided 2026-09-29). A request is the
 * whole of it: posted once, and gone when the sheet or Slack shows it done.
 * Nothing in this file decides how often anyone is told; the caller keeps one
 * finding per request, so a request that is still true is not news.
 *
 * Addresses: a Slack invite carries the one address the person may be invited
 * by — their Official Email, and never a personal one (`groupAddress`'s
 * rule). Everything else names a Person ID.
 */

/** A Slack account, as far as onboarding needs one. The caller leaves out bots. */
export type OnboardingSlackAccount = {
  id: string;
  email: string | null;
  /** Deactivated in Slack: the person is invited back by reactivating it. */
  deactivated: boolean;
};

/** A Google account in the Workspace directory. */
export type DirectoryAccount = {
  primaryEmail: string;
  aliases: readonly string[];
  suspended: boolean;
};

/** Why a mentor's Official Email does not reach a working account. */
export type RhrEmailProblem =
  /**
   * No Google account has this address. Usually not a mistake: the address
   * a mentor has agreed to goes on the sheet first, and the account is
   * created from it (as Rachel described the flow, 2026-09-29). So this is a
   * Google account request, naming the address — which is also where a typo
   * gets seen, by the person about to create it.
   */
  | { kind: "not_an_account" }
  /** The account exists and is suspended. */
  | { kind: "suspended" }
  /**
   * The address is another account's alias. Google adds the account behind
   * it to a group under its primary address, so the groups run would add the
   * alias every hour and hold the primary as unknown.
   */
  | { kind: "alias"; primaryEmail: string };

export type OnboardingRole = "mentor" | "student";

/** What is wrong with a mentor's Official Email that has an account behind it. */
export type AccountProblem = Exclude<
  RhrEmailProblem,
  { kind: "not_an_account" }
>;

export type OnboardingRequest =
  /**
   * An Active mentor with no Google account: a Super Admin creates it, at
   * the Official Email on the sheet, or — when that is blank, or not on the
   * team's domain — at an address agreed with them, which then goes there.
   */
  | {
      kind: "google_account";
      personId: string;
      name: string;
      /** Their RHR address on the sheet, or null if there is none. */
      address: string | null;
    }
  /** An Active mentor's Official Email is suspended, or an alias. */
  | {
      kind: "rhr_email";
      personId: string;
      name: string;
      problem: AccountProblem;
    }
  /** Ready, with no Slack account: an admin invites this address. */
  | {
      kind: "slack_invite";
      personId: string;
      name: string;
      role: OnboardingRole;
      address: string;
    }
  /** Ready, with a deactivated Slack account: an admin reactivates it. */
  | {
      kind: "slack_reactivate";
      personId: string;
      name: string;
      role: OnboardingRole;
      slackUserId: string;
    };

export type OnboardingKind = OnboardingRequest["kind"];

/** Someone not in Slack and not yet ready to be, and why — for the dry run. */
export type NotReady = {
  personId: string;
  role: OnboardingRole;
  reason: string;
};

export type OnboardingPlan = {
  requests: OnboardingRequest[];
  notReady: NotReady[];
  /**
   * Whether mentors' Official Emails were checked against Google. `false` when the
   * directory could not be read: no request that depends on Google is made
   * (an account to create at a filled-in address, a suspended account, an
   * alias), and so none that is open may be closed on the strength of this
   * plan.
   */
  directoryChecked: boolean;
};

/**
 * Who onboarding looks at, and as what. Only Active people: `unknown` is the
 * cautious reading, as for groups. A student who is also a mentor is onboarded
 * as a student. Volunteers and alumni are never in Slack.
 */
function onboardingRole(p: SheetPerson): OnboardingRole | null {
  if (p.status !== "active") return null;
  if (p.roles.includes("Student")) return "student";
  if (p.roles.includes("Mentor")) return "mentor";
  return null;
}

/** Why someone has no Slack account, for the `slack-ids` report. */
export type SlackStanding =
  /** May be in Slack now: an administrator invites or reactivates them. */
  | { kind: "ready"; reactivate: boolean }
  /** Active, and something has to happen first. */
  | { kind: "not_ready"; reason: string }
  /** `Active/Inactive` is blank or unreadable, so nobody can say. */
  | { kind: "unclear" }
  /** Not expected in Slack at all. */
  | { kind: "inactive" };

/**
 * Where each person without a Slack account stands, read off the onboarding
 * plan rather than decided again, so the two reports cannot disagree. Only
 * for people who have no live account: the plan says nothing about the rest.
 */
export function slackStanding(
  p: SheetPerson,
  plan: OnboardingPlan
): SlackStanding {
  if (p.status === "unknown") return { kind: "unclear" };
  if (!onboardingRole(p)) return { kind: "inactive" };
  const waiting = plan.notReady.find((n) => n.personId === p.personId);
  if (waiting) return { kind: "not_ready", reason: waiting.reason };
  const mine = plan.requests.filter((r) => r.personId === p.personId);
  if (mine.some((r) => r.kind === "slack_reactivate")) {
    return { kind: "ready", reactivate: true };
  }
  if (mine.some((r) => r.kind === "slack_invite")) {
    return { kind: "ready", reactivate: false };
  }
  // The one case the plan asks for something else first: a mentor with no
  // Official Email, who needs a Google account.
  return { kind: "not_ready", reason: "no Official Email on the sheet" };
}

const lower = (s: string) => s.toLowerCase();

/**
 * Whether a mentor's Official Email is a working Google account, or `null` if it is.
 * Directory addresses are compared lower-cased, as Google does.
 */
export function rhrEmailProblem(
  email: string,
  directory: readonly DirectoryAccount[]
): RhrEmailProblem | null {
  const want = lower(email);
  const primary = directory.find((a) => lower(a.primaryEmail) === want);
  if (primary) return primary.suspended ? { kind: "suspended" } : null;
  const aliased = directory.find((a) =>
    a.aliases.some((x) => lower(x) === want)
  );
  if (aliased)
    return { kind: "alias", primaryEmail: lower(aliased.primaryEmail) };
  return { kind: "not_an_account" };
}

/**
 * The person's Slack account: the one their sheet row's Slack User ID names,
 * or one with their identity address. A live account wins over a deactivated
 * one, so someone who rejoined under a new account is simply in Slack.
 */
function slackAccountOf(
  slackUserId: string | null,
  address: string | null,
  accounts: readonly OnboardingSlackAccount[]
): OnboardingSlackAccount | null {
  const matches = accounts.filter(
    (a) =>
      (slackUserId !== null && a.id === slackUserId) ||
      (address !== null &&
        a.email !== null &&
        lower(a.email) === lower(address))
  );
  return matches.find((a) => !a.deactivated) ?? matches[0] ?? null;
}

/**
 * Every request the sheet, Slack and Google call for today, and everyone not
 * yet ready for Slack. Pass `directory` as `null` when Google could not be
 * read: Google account requests come from the sheet alone and are still made,
 * and Slack invites go ahead unchecked rather than wait on Google.
 */
export function planOnboarding(
  people: readonly SheetPerson[],
  slackAccounts: readonly OnboardingSlackAccount[],
  directory: readonly DirectoryAccount[] | null,
  asOf: IsoDate
): OnboardingPlan {
  const requests: OnboardingRequest[] = [];
  const notReady: NotReady[] = [];
  const sorted = [...people].sort((a, b) =>
    a.personId.localeCompare(b.personId)
  );

  for (const p of sorted) {
    const role = onboardingRole(p);
    if (!role) continue;
    const { personId, name } = p;

    if (role === "mentor") {
      const rhr = groupAddress(p);
      if (!rhr) {
        // Not waiting for CORI: the account may exist before CORI is done;
        // it joins no group and gets no Slack invite until then.
        requests.push({
          kind: "google_account",
          personId,
          name,
          address: null,
        });
        continue;
      }
      // Unknown when Google could not be read: then nothing is asked about
      // the account, and the Slack invite goes ahead unchecked.
      const problem = directory ? rhrEmailProblem(rhr, directory) : null;
      if (problem?.kind === "not_an_account") {
        requests.push({ kind: "google_account", personId, name, address: rhr });
      } else if (problem) {
        requests.push({ kind: "rhr_email", personId, name, problem });
      }
      const account = slackAccountOf(p.slackUserId, rhr, slackAccounts);
      if (account && !account.deactivated) continue;
      if (!hasAccess(p, asOf)) {
        notReady.push({
          personId,
          role,
          reason: p.mentor?.coriExpiry
            ? "CORI has expired"
            : "no CORI Expiry on the sheet",
        });
        continue;
      }
      if (problem) {
        // Inviting an address that does not reach them helps nobody; the
        // request above is what has to happen first.
        notReady.push({
          personId,
          role,
          reason:
            problem.kind === "not_an_account"
              ? "their Google account has not been created yet"
              : "their Official Email needs fixing first",
        });
        continue;
      }
      requests.push(
        account
          ? {
              kind: "slack_reactivate",
              personId,
              name,
              role,
              slackUserId: account.id,
            }
          : { kind: "slack_invite", personId, name, role, address: rhr }
      );
      continue;
    }

    const address = groupAddress(p);
    const account = slackAccountOf(p.slackUserId, address, slackAccounts);
    if (account && !account.deactivated) continue;
    const consent = consentStatus(
      {
        role: "student",
        slack_consent_expires_on: p.student?.slackConsentExpiry ?? null,
      },
      asOf
    );
    if (!mayHoldAccount(consent)) {
      notReady.push({
        personId,
        role,
        reason:
          consent.state === "expired"
            ? "Slack Consent has expired"
            : "no Slack Consent Expiry on the sheet",
      });
      continue;
    }
    if (account) {
      requests.push({
        kind: "slack_reactivate",
        personId,
        name,
        role,
        slackUserId: account.id,
      });
      continue;
    }
    if (!address) {
      // Never reached some other way: a student is invited by Official Email
      // or not at all.
      notReady.push({
        personId,
        role,
        reason: "no Official Email on the sheet",
      });
      continue;
    }
    requests.push({ kind: "slack_invite", personId, name, role, address });
  }

  return { requests, notReady, directoryChecked: directory !== null };
}
