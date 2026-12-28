import { labelOf, type PersonLabels } from "./labels.js";
import type { SlackStanding } from "./onboarding.js";
import type { SheetPerson } from "./sheet.js";

/** What the matcher needs to know about a Slack account. */
export type SlackAccount = {
  id: string;
  email: string | null;
  /** Deactivated in Slack, or a bot: never a match for a person. */
  live: boolean;
  /**
   * A person's account an administrator has deactivated (not a bot). Never
   * matched by email, but a Slack User ID typed for it is still that person's
   * account: deactivating a student who has no Slack Consent is the fix, and
   * must not read as a mistyped ID (#86).
   */
  deactivated?: boolean;
};

/** A `People` row: the only place a Slack User ID is ever written (#100). */
type Target = { personId: string; row: number };

export type SlackIdDecision =
  /** The cell is blank and exactly one live account has this email. */
  | (Target & { kind: "write"; slackUserId: string })
  /** The cell already holds the account that matches. */
  | (Target & { kind: "unchanged"; slackUserId: string })
  /**
   * Typed by hand, for a live account whose email is not the identity email
   * — the usual reason anyone types one. Trusted, as the roster trusts it
   * (docs/lifecycle-sync.md, "Cutover"): the typing is the statement.
   */
  | (Target & { kind: "typed"; slackUserId: string })
  /**
   * The cell holds an account an administrator has deactivated, and no live
   * account holds the identity email. Still theirs; left as it is (#86).
   */
  | (Target & { kind: "deactivated"; slackUserId: string })
  /**
   * No live account has this email: not invited, not joined, or not meant to
   * be in Slack. Which one is `slackStanding`'s to say (`onboarding.ts`).
   */
  | (Target & { kind: "not_in_slack" })
  /**
   * The cell holds something the match does not support. Never overwritten:
   * a person may have typed it in, and hawk-mod has no way to know which of
   * the two is right.
   */
  | (Target & {
      kind: "conflict";
      recorded: string | null;
      found: string | null;
      reason: string;
    });

/**
 * Decides, for every mentor and student, whether to fill in the Slack User ID on
 * their People row. Pure; the caller lists Slack accounts and does the writes.
 * Nobody else is in Slack, so nobody else's is filled; an ID already on another
 * row (a graduate's) is still looked at, so one account on two rows shows.
 *
 * Matching is by Official Email and nothing looser — never Personal Email. A wrong Slack ID is worse than a
 * missing one: the roster will join on it, so a mismatch would attach one
 * person's monitoring and findings to someone else. So this only ever fills a
 * blank cell with an exact, unambiguous match, and everything else is reported
 * for a person to look at.
 */
export function planSlackIds(
  people: readonly SheetPerson[],
  accounts: readonly SlackAccount[]
): SlackIdDecision[] {
  const liveByEmail = new Map<string, string>();
  const liveIds = new Set<string>();
  const deactivatedIds = new Set<string>();
  for (const a of accounts) {
    if (!a.live && a.deactivated) deactivatedIds.add(a.id);
    if (!a.live) continue;
    liveIds.add(a.id);
    if (a.email) liveByEmail.set(a.email.toLowerCase(), a.id);
  }

  const targets: (Target & {
    email: string | null;
    recorded: string | null;
  })[] = [];
  for (const p of people) {
    const inSlack = p.roles.includes("Mentor") || p.roles.includes("Student");
    if (!inSlack && !p.slackUserId) continue;
    targets.push({
      personId: p.personId,
      row: p.row,
      email: p.officialEmail,
      recorded: p.slackUserId,
    });
  }

  // One Slack account can be one person. If two rows would end up with the
  // same ID — the same address typed for two people, or an ID copied by hand
  // — neither gets written until someone sorts out which is which.
  const claims = new Map<string, number>();
  for (const t of targets) {
    const id = t.recorded ?? (t.email ? liveByEmail.get(t.email) : undefined);
    if (id) claims.set(id, (claims.get(id) ?? 0) + 1);
  }

  return targets.map(({ email, recorded, ...target }): SlackIdDecision => {
    const found = (email && liveByEmail.get(email)) ?? null;
    const id = recorded ?? found;
    if (id && (claims.get(id) ?? 0) > 1) {
      return {
        ...target,
        kind: "conflict",
        recorded,
        found,
        reason: "the same Slack account matches more than one row",
      };
    }
    if (recorded) {
      if (recorded === found) {
        return { ...target, kind: "unchanged", slackUserId: recorded };
      }
      // Nothing contradicts it: the account is live and no other account
      // holds the identity email. A different account holding that email
      // is still a conflict — two accounts, one person, which is worth a look.
      if (liveIds.has(recorded) && !found) {
        return { ...target, kind: "typed", slackUserId: recorded };
      }
      if (deactivatedIds.has(recorded) && !found) {
        return { ...target, kind: "deactivated", slackUserId: recorded };
      }
      return {
        ...target,
        kind: "conflict",
        recorded,
        found,
        reason: !liveIds.has(recorded)
          ? "the recorded Slack ID is not an active Slack account"
          : "the email matches a different Slack account",
      };
    }
    if (found) return { ...target, kind: "write", slackUserId: found };
    return { ...target, kind: "not_in_slack" };
  });
}

type NotInSlack = Extract<SlackIdDecision, { kind: "not_in_slack" }>;

const SLACK_ID_LABEL: Record<
  Exclude<SlackIdDecision["kind"], "not_in_slack">,
  string
> = {
  write: "To fill in",
  unchanged: "Already correct",
  typed: "Typed by hand, trusted (Slack email differs)",
  deactivated: "Deactivated in Slack, kept",
  conflict: "Needs a person to look at",
};

/**
 * People with no Slack account, by whether they should have one. "Not in
 * Slack" alone read as a problem when nobody on the list could be invited.
 * Inactive people are a count and never names: the sheet keeps everyone who
 * was ever on the team, so that list only grows.
 */
function formatNotInSlack(
  people: readonly NotInSlack[],
  labels: PersonLabels,
  standingOf: (personId: string) => SlackStanding
): string[] {
  const ready: string[] = [];
  const notReady: string[] = [];
  const unclear: string[] = [];
  let inactive = 0;
  for (const { personId } of people) {
    const who = labelOf(labels, personId);
    const standing = standingOf(personId);
    switch (standing.kind) {
      case "ready":
        ready.push(
          standing.reactivate
            ? `  ${who}: their Slack account is deactivated`
            : `  ${who}`
        );
        break;
      case "not_ready":
        notReady.push(`  ${who}: ${standing.reason}`);
        break;
      case "unclear":
        unclear.push(`  ${who}`);
        break;
      case "inactive":
        inactive++;
    }
  }
  const lines = [
    `Ready for Slack, no account yet: ${ready.length}`,
    ...ready,
    `Active, not ready for Slack: ${notReady.length}`,
    ...notReady,
  ];
  if (unclear.length) {
    lines.push(
      `No Slack account, and Active/Inactive is not clear on the sheet: ${unclear.length}`,
      ...unclear
    );
  }
  lines.push(`Inactive, no Slack account needed: ${inactive}`);
  return lines;
}

/**
 * The decisions as report lines, for `lifecycle slack-ids`: each person by
 * Person ID, short name and role (`labels.ts`), with the cell. Never an
 * address. `standingOf` says why someone has no account
 * (`slackStanding` in `onboarding.ts`).
 */
export function formatSlackIds(
  decisions: readonly SlackIdDecision[],
  labels: PersonLabels,
  standingOf: (personId: string) => SlackStanding
): string[] {
  const lines: string[] = [];
  for (const kind of Object.keys(
    SLACK_ID_LABEL
  ) as (keyof typeof SLACK_ID_LABEL)[]) {
    // Before the conflicts, which stay last: they are what needs a person.
    if (kind === "conflict") {
      lines.push(
        ...formatNotInSlack(
          decisions.filter((d) => d.kind === "not_in_slack"),
          labels,
          standingOf
        )
      );
    }
    const these = decisions.filter((d) => d.kind === kind);
    lines.push(`${SLACK_ID_LABEL[kind]}: ${these.length}`);
    for (const d of these) {
      const where = `${labelOf(labels, d.personId)}, People row ${d.row}`;
      if (d.kind === "write") lines.push(`  ${where} -> ${d.slackUserId}`);
      else if (d.kind === "conflict") lines.push(`  ${where}: ${d.reason}`);
    }
  }
  return lines;
}
