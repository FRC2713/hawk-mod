import type { IsoDate } from "../dates.js";
import { dedupeKey, type NewFinding } from "../findings.js";
import { gradeCopyOf, GRADE_COPIES, type GradeCopy } from "./grades.js";
import { belongs, intendedGroups, type PersonGroup } from "./groups.js";
import { leaving, planRefusal, type LeavingReason } from "./groupPlan.js";
import { labelOf, type PersonLabels } from "./labels.js";
import type { SheetPerson } from "./sheet.js";
import { consentStatus, mayHoldAccount } from "../rules/consent.js";

/**
 * The Slack user groups that copy a Google group (docs/lifecycle-sync.md,
 * "Copied to Slack (E)"). Each is computed by the same `intendedGroups` as its
 * Google group, so the two cannot disagree about who belongs — restricted to
 * people with a Slack account, because a mentor not yet invited is in the
 * Google group and absent from the Slack one, which is not a difference.
 *
 * What a copy is *for* is its default channels: adding someone to @students
 * adds them to the channels a student should be in. That is why onboarding
 * wants this automated, and why joining @mentors waits for CORI like joining
 * grp-mentors does.
 *
 * The grade groups (#90, `grades.ts`) are Slack copies with no Google group:
 * @students split by Graduation Year. They follow every rule below, with one
 * difference in what Apply removes — see `planSlackCopies`.
 */
const GROUP_COPIES = [
  "grp-students",
  "grp-mentors",
  "grp-student-leads",
  "grp-mentor-leads",
  "grp-ra",
] as const satisfies readonly PersonGroup[];

type GroupCopy = (typeof GROUP_COPIES)[number];

export const SLACK_COPIES = [...GROUP_COPIES, ...GRADE_COPIES] as const;

export type SlackCopy = GroupCopy | GradeCopy;

export function isGradeCopy(copy: SlackCopy): copy is GradeCopy {
  return (GRADE_COPIES as readonly string[]).includes(copy);
}

/**
 * Each copy's Slack user group, by its permanent ID — never by handle, the
 * same rule as channels and Google Groups (decided 2026-09-28). A handle can
 * be renamed in Slack; the ID cannot. `handle` is what the ID must lead to:
 * an ID pasted onto the wrong line leads to a group with another handle, and
 * nothing is applied to it.
 *
 * An empty `id` is a copy with no Slack group yet; it is reported and skipped.
 */
export const SLACK_GROUP_IDS: Record<
  SlackCopy,
  { id: string; handle: string }
> = {
  "grp-students": { id: "S0BQL3CLA3S", handle: "students" },
  "grp-mentors": { id: "S05P154MJP2", handle: "mentors" },
  "grp-student-leads": { id: "S0C5K1YN4U8", handle: "student-leads" },
  "grp-mentor-leads": { id: "S0C4SK8LDK3", handle: "mentor-leads" },
  "grp-ra": { id: "S0BRV857SC8", handle: "ra-adults" },
  "grade-12": { id: "S0CNMLB6P9Q", handle: "seniors" },
  "grade-11": { id: "S0CNRH1FN2Y", handle: "juniors" },
  "grade-10": { id: "S0CN6EFCVGX", handle: "sophomores" },
  "grade-9": { id: "S0CPG760SSU", handle: "freshmen" },
};

/** Whether a Slack user group ID is one of the copies. */
export function isSlackCopy(usergroupId: string): boolean {
  if (!usergroupId) return false;
  return SLACK_COPIES.some((c) => SLACK_GROUP_IDS[c].id === usergroupId);
}

/** A Slack account in a copy, and whose it is on the sheet, if anyone's. */
export type SlackMember = {
  slackUserId: string;
  personId: string | null;
  /** Grade groups only: an add of someone now in this other grade group. */
  movedFrom?: GradeCopy;
  /** Grade groups only: a removal of someone whose grade is now this one. */
  movedTo?: GradeCopy;
};

/**
 * Why a member is kept until an administrator removes them — the Google
 * reasons that can apply to a Slack account. There is no `other_address`: a
 * person has one Slack account on the roster, and a second account is
 * nobody's on the sheet.
 */
export type SlackHeldReason = LeavingReason | "not_on_sheet";

export type SlackHeldMember = SlackMember & { reason: SlackHeldReason };

export type SlackCopyPlan = {
  copy: SlackCopy;
  add: SlackMember[];
  /**
   * Removed by Apply: a lead or RA flag turned off, or in a grade group a
   * student whose grade is now another — nothing else.
   */
  remove: SlackMember[];
  /** Kept until their own finding's button removes them. */
  held: SlackHeldMember[];
  /**
   * Grade groups only: everyone in it is moving to another grade and nobody
   * new is joining — @freshmen on 1 July, before any recruits are on the
   * sheet. Slack cannot empty a user group, so Apply disables it instead:
   * nobody is mentioned by a group of last year's freshmen. The first
   * Apply with someone to add turns it back on (`decideSlackCopies`).
   */
  disable: boolean;
  /** Why `add` and `remove` must not be applied, or null. */
  refusal: string | null;
};

/** The copies made of students, which wait for their Slack Consent. */
const STUDENT_COPIES: ReadonlySet<SlackCopy> = new Set([
  "grp-students",
  "grp-student-leads",
  ...GRADE_COPIES,
]);

/**
 * Whether a person belongs in a copy — to join it, or to stay once there.
 * A grade group is @students for one grade. An Active student the sheet
 * places in no grade joins none and stays where they are: a blank or
 * mistyped Graduation Year says nothing about where they belong.
 */
function copyBelongs(
  copy: SlackCopy,
  p: SheetPerson,
  asOf: IsoDate,
  joining: boolean
): boolean {
  if (!isGradeCopy(copy)) return belongs(copy, p, asOf, joining);
  if (!belongs("grp-students", p, asOf, joining)) return false;
  const mine = gradeCopyOf(p, asOf);
  return mine === copy || (!joining && mine === null);
}

/**
 * Whether a person may be *added* to a copy as far as Slack Consent goes
 * (#86). A student copy's default channels are what make a Slack account
 * useful, so a student joins one only with their Slack Consent current, the
 * way a mentor joins @mentors only with CORI current. The Google groups do
 * not wait: Slack Consent is about Slack.
 *
 * It decides joining and nothing else. A student already in the group whose
 * consent lapses stays — no one is held or removed for it — because what the
 * consent gates is whether their account is active, which the
 * `unconsented_account` finding is about. On 1 August that is everyone.
 */
function consentAllowsJoining(
  copy: SlackCopy,
  p: SheetPerson,
  asOf: IsoDate
): boolean {
  if (!STUDENT_COPIES.has(copy)) return true;
  return mayHoldAccount(
    consentStatus(
      {
        role: "student",
        slack_consent_expires_on: p.student?.slackConsentExpiry ?? null,
      },
      asOf
    )
  );
}

/**
 * What Apply would do to each Slack copy. Pure: sheet people, their Slack
 * accounts and each group's current members in, a plan out.
 *
 * The rule is the Google one (decided 2026-09-28). Someone the sheet puts in
 * a copy is added — including someone removed from it by hand, so a hand
 * removal does not stick. Someone leaving (Inactive, role gone, CORI lapsed)
 * or an account the sheet does not account for is **held**: kept, never
 * removed by Apply, and removed only from their own finding. Only a lead or
 * RA flag turned off is removed by Apply. Apply is a click either way; the
 * difference is that a person leaving gets a decision with their own name on
 * it rather than one line in a list.
 *
 * A held person is kept where they are and never added anywhere: someone who
 * removes a leaver by hand is not undone.
 *
 * **Grade groups move everyone on 1 July** (decided 2026-12-01, #90). A
 * student whose grade is now another is removed by Apply — they are not
 * leaving anything, so nothing is held — and that removal does not count
 * toward the safety refusal, or every grade group would be refused every
 * July. Only a move is exempt: a removal that is not one still counts. A
 * graduate is held in @seniors like any leaver. And because Slack cannot
 * hold an empty user group, a group everyone moves out of and nobody joins
 * (the old freshmen, before the new ones are on the sheet) is disabled
 * rather than emptied — never a group anyone is leaving or held in.
 *
 * `slackIds` is Person ID → the Slack account the roster matched, and only
 * accounts that can be added: the caller leaves out deactivated ones.
 */
export function planSlackCopies(args: {
  people: readonly SheetPerson[];
  slackIds: ReadonlyMap<string, string>;
  /** Each copy's current members; a copy missing here is read as empty. */
  actual: Partial<Record<SlackCopy, Iterable<string>>>;
  asOf: IsoDate;
}): SlackCopyPlan[] {
  const { people, slackIds, asOf } = args;
  const intended = intendedGroups(people, asOf);
  const intendedFor = (copy: SlackCopy): readonly SheetPerson[] =>
    isGradeCopy(copy)
      ? people.filter((p) => gradeCopyOf(p, asOf) === copy)
      : intended[copy];
  const byId = new Map(people.map((p) => [p.personId, p]));
  const owner = new Map<string, SheetPerson>();
  for (const [personId, slackUserId] of slackIds) {
    const p = byId.get(personId);
    if (p) owner.set(slackUserId, p);
  }

  // Read once: `actual` may be any iterable, and grade moves look across.
  const actual = new Map<SlackCopy, ReadonlySet<string>>(
    SLACK_COPIES.map((c) => [c, new Set(args.actual[c] ?? [])])
  );

  return SLACK_COPIES.map((copy): SlackCopyPlan => {
    const current = actual.get(copy)!;

    const want = new Map<string, string>();
    for (const p of intendedFor(copy)) {
      const id = slackIds.get(p.personId);
      if (id && consentAllowsJoining(copy, p, asOf)) want.set(id, p.personId);
    }

    const add: SlackMember[] = [];
    for (const [slackUserId, personId] of want) {
      if (current.has(slackUserId)) continue;
      const movedFrom = isGradeCopy(copy)
        ? GRADE_COPIES.find(
            (g) => g !== copy && actual.get(g)!.has(slackUserId)
          )
        : undefined;
      add.push({ slackUserId, personId, ...(movedFrom ? { movedFrom } : {}) });
    }

    const remove: SlackMember[] = [];
    const held: SlackHeldMember[] = [];
    for (const slackUserId of current) {
      if (want.has(slackUserId)) continue;
      const p = owner.get(slackUserId);
      if (!p) {
        held.push({ slackUserId, personId: null, reason: "not_on_sheet" });
        continue;
      }
      // Still entitled to stay: grp-ra's lapsed screening, or a student's
      // lapsed Slack Consent (that is about their account, not the group).
      if (copyBelongs(copy, p, asOf, false)) continue;
      const reason = leaving(
        isGradeCopy(copy) ? "grp-students" : copy,
        p,
        asOf
      );
      const member: SlackMember = { slackUserId, personId: p.personId };
      if (reason) {
        held.push({ ...member, reason });
        continue;
      }
      const movedTo = isGradeCopy(copy) ? gradeCopyOf(p, asOf) : null;
      remove.push(movedTo ? { ...member, movedTo } : member);
    }

    // Slack cannot empty a group, so one that only moves empty is disabled.
    const disable =
      current.size > 0 &&
      current.size + add.length - remove.length === 0 &&
      remove.every((m) => m.movedTo);

    const desired = new Set(current);
    for (const m of add) desired.add(m.slackUserId);
    for (const m of remove) desired.delete(m.slackUserId);
    // A move is not a removal the safety refusal is for: judge the plan as
    // if the people moving were staying.
    const judged = new Set(desired);
    for (const m of remove) if (m.movedTo) judged.add(m.slackUserId);
    const refusal = disable
      ? null
      : desired.size === 0
        ? planRefusal(current, desired)
        : planRefusal(current, judged);

    const byAccount = (x: SlackMember, y: SlackMember) =>
      x.slackUserId < y.slackUserId ? -1 : 1;
    return {
      copy,
      add: add.sort(byAccount),
      remove: remove.sort(byAccount),
      held: held.sort(byAccount),
      disable,
      refusal,
    };
  });
}

/** A Slack user group as read: its ID and its handle now. */
export type FoundSlackGroup = {
  id: string;
  handle: string;
  /**
   * Disabled in Slack. Only a grade group is read when disabled — as empty,
   * since nobody is mentioned by it; any other copy disabled is skipped.
   */
  disabled?: boolean;
};

export type SlackCopyDecision =
  | {
      copy: SlackCopy;
      kind: "apply";
      groupId: string;
      handle: string;
      add: SlackMember[];
      remove: SlackMember[];
      /** Disable the group rather than empty it (`SlackCopyPlan.disable`). */
      disable: boolean;
      /** Turn a disabled grade group back on before adding to it. */
      enable: boolean;
    }
  | {
      copy: SlackCopy;
      kind: "held";
      why: "refused" | "wrong_group" | "missing";
      message: string;
    }
  | { copy: SlackCopy; kind: "nothing" };

/**
 * What Apply may do to each copy, from its plan. The three stops are the
 * Google ones: a **refused** plan waits for Apply anyway; an ID that leads to
 * a group with another handle is the **wrong group** and nothing overrides
 * it; a copy with no ID, or whose group Slack does not have, is **missing**.
 */
export function decideSlackCopies(args: {
  plans: readonly SlackCopyPlan[];
  /** Each copy's group as Slack has it now, looked up by its ID. */
  found: Partial<Record<SlackCopy, FoundSlackGroup>>;
  /** Copies an administrator has said to apply anyway, despite a refusal. */
  force?: ReadonlySet<SlackCopy>;
}): SlackCopyDecision[] {
  return args.plans.map((plan): SlackCopyDecision => {
    const { copy } = plan;
    const expected = SLACK_GROUP_IDS[copy];
    const found = args.found[copy];
    if (!found) {
      return {
        copy,
        kind: "held",
        why: "missing",
        message: expected.id
          ? `Slack has no user group ${expected.id}`
          : `no ID yet in SLACK_GROUP_IDS for @${expected.handle}`,
      };
    }
    if (found.handle.trim().toLowerCase() !== expected.handle) {
      return {
        copy,
        kind: "held",
        why: "wrong_group",
        message: `its ID belongs to @${found.handle}, not @${expected.handle}`,
      };
    }
    if (plan.refusal && !args.force?.has(copy)) {
      return { copy, kind: "held", why: "refused", message: plan.refusal };
    }
    if (!plan.add.length && !plan.remove.length) {
      return { copy, kind: "nothing" };
    }
    return {
      copy,
      kind: "apply",
      groupId: found.id,
      handle: found.handle,
      add: plan.add,
      remove: plan.remove,
      disable: plan.disable,
      enable: Boolean(found.disabled) && plan.add.length > 0,
    };
  });
}

/**
 * The membership to send to Slack for an applied decision: everyone there
 * now, plus the adds, minus the flag-off removals and grade moves. Empty only
 * for a decision that disables the group instead. Held members are simply
 * still there — `usergroups.users.update` replaces the whole list, so leaving
 * them out would remove them.
 */
export function membershipAfter(
  current: Iterable<string>,
  d: Extract<SlackCopyDecision, { kind: "apply" }>
): string[] {
  const out = new Set(current);
  for (const m of d.add) out.add(m.slackUserId);
  for (const m of d.remove) out.delete(m.slackUserId);
  return [...out].sort();
}

/** Why Apply removes someone from a copy: the only removal it makes there. */
export function removeWhy(copy: SlackCopy): string {
  return isGradeCopy(copy) ? "moved to another grade" : "lead/RA flag off";
}

/**
 * ` (from @juniors)` on an add, ` (now @seniors)` on a removal, so a grade
 * move reads as one move rather than an unrelated add and remove.
 */
export function moveNote(m: SlackMember): string {
  if (m.movedFrom) return ` (from @${SLACK_GROUP_IDS[m.movedFrom].handle})`;
  if (m.movedTo) return ` (now @${SLACK_GROUP_IDS[m.movedTo].handle})`;
  return "";
}

/** Every key the Slack copies own; a clean check closes what it no longer sees. */
export const SLACK_DIFFER_PREFIX = "slack_groups_differ";

/** The one finding that carries **Apply**. */
export const SLACK_DIFFER_KEY = dedupeKey("slack_groups_differ");

export function slackRefusedKey(copy: SlackCopy): string {
  return dedupeKey("slack_groups_differ", "refused", copy);
}

/**
 * The one "Slack groups differ" finding, from every copy Apply may change.
 * It is the preview for **Apply**, so it names people as every lifecycle
 * preview does — Person ID, short name and role (`labels.ts`); the alert
 * channel may, and the clicker needs to know who they are adding — and ends
 * with what Apply does, since the text is an hour old by the time someone
 * reads it. Null when nothing differs.
 */
export function slackDifferFinding(
  decisions: readonly SlackCopyDecision[],
  labels: PersonLabels
): NewFinding | null {
  const apply = decisions.filter(
    (d): d is Extract<SlackCopyDecision, { kind: "apply" }> =>
      d.kind === "apply"
  );
  if (!apply.length) return null;
  const who = (m: SlackMember) =>
    (m.personId ? labelOf(labels, m.personId) : m.slackUserId) + moveNote(m);
  // One line per group: a list of sixteen names in one sentence is unreadable.
  const lines = apply.map(
    (d) =>
      `• *@${d.handle}* — ` +
      [
        d.enable ? "turn it back on" : "",
        d.add.length ? `add ${d.add.map(who).join(", ")}` : "",
        d.remove.length
          ? `remove ${d.remove.map(who).join(", ")} (${removeWhy(d.copy)})`
          : "",
        d.disable
          ? "then disable it until someone joins (Slack cannot empty a group)"
          : "",
      ]
        .filter(Boolean)
        .join("; ")
  );
  return {
    kind: "slack_groups_differ",
    dedupeKey: SLACK_DIFFER_KEY,
    severity: "info",
    summary: [
      "Slack groups differ from the lifecycle sheet.",
      ...lines,
      "Apply reads the sheet and the groups again and makes what differs " +
        "then, as you. Nobody leaving is removed.",
    ].join("\n"),
    detail: {
      copies: apply.map((d) => ({
        copy: d.copy,
        add: d.add.length,
        remove: d.remove.length,
      })),
    },
  };
}

/**
 * A copy nothing is applied to. A refusal carries **Apply anyway**; a wrong
 * or missing group is fixed in `SLACK_GROUP_IDS` or in Slack and offers
 * nothing.
 */
export function slackHeldFinding(
  d: Extract<SlackCopyDecision, { kind: "held" }>
): NewFinding {
  const { handle } = SLACK_GROUP_IDS[d.copy];
  const fix =
    d.why === "refused"
      ? "Check the lifecycle sheet: if the change is right, an administrator " +
        "can apply it anyway."
      : "Check its ID in SLACK_GROUP_IDS, and that the group still exists " +
        "and is enabled in Slack.";
  return {
    kind: "slack_groups_differ",
    dedupeKey:
      d.why === "refused"
        ? slackRefusedKey(d.copy)
        : dedupeKey("slack_groups_differ", d.why, d.copy),
    severity: "warn",
    summary: `Nothing will be applied to @${handle}: ${d.message}. ${fix}`,
    subjectRef: d.copy,
    detail: { copy: d.copy, why: d.why },
  };
}

/**
 * The hourly check could not read the sheet or Slack. Closed by the next
 * check that runs cleanly. The message is the error's own.
 */
export function slackCheckFailedFinding(message: string): NewFinding {
  return {
    kind: "slack_groups_differ",
    dedupeKey: dedupeKey("slack_groups_differ", "check_failed"),
    severity: "warn",
    summary:
      `hawk-mod could not compare the Slack user groups with the lifecycle ` +
      `sheet (${message}). Nothing was changed; the next hourly check tries again.`,
    detail: { why: "check_failed" },
  };
}
