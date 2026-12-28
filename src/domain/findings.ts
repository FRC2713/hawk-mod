export const FINDING_KINDS = [
  /** A DM/group DM that the conduct agreement does not permit. */
  "adult_student_dm",
  /** A student channel below two screened adults. */
  "lone_adult_channel",
  /** A Slack account for a student with no current parental consent. */
  "unconsented_account",
  /** A Slack account with no roster row at all. */
  "unknown_account",
  /** A adult whose screening has lapsed or was never recorded. */
  "screening_lapsed",
  /** A adult who has never authorized hawk-mod — their DMs are invisible. */
  "adult_not_enrolled",
  /** A previously enrolled adult whose token stopped working. */
  "enrollment_revoked",
  /** Fewer than two workspace owners, or a student holding admin (§6). */
  "workspace_config",
  /**
   * Someone left `student` without a person deciding it: from a Slack user
   * group move, or — keyed `roster_drift:sheet:` — the lifecycle sheet says
   * Mentor and the move is held for a Make adult click.
   */
  "roster_drift",
  /** Someone is in both the students and the adults user group. */
  "usergroup_conflict",
  /** A student authorized hawk-mod, which would expose their peer DMs. */
  "student_enrolled",
  /** Still monitored, though the lifecycle sheet no longer declares them. */
  "sheet_undeclared",
  /** The lifecycle sheet contradicts itself or the roster; nothing changed. */
  "sheet_conflict",
  /** The lifecycle sheet could not be read; the roster was left as it was. */
  "lifecycle_unreadable",
  /**
   * Nothing was applied to a Google Group: its plan was refused (Apply
   * anyway), its ID leads to the wrong group, or it could not be found.
   */
  "google_group_held",
  /** Someone the groups run left in a group they no longer belong in. */
  "group_member_held",
  /** A mentor in the mentor groups without CORI current. */
  "cori_lapsed",
  /** A mentor's CORI expires within 60 days. */
  "cori_expiring",
  /**
   * The Slack user group copies differ from the lifecycle sheet (Apply), one
   * copy's plan was refused (Apply anyway), or a copy could not be applied to.
   */
  "slack_groups_differ",
  /** An Active mentor has no Google account: a Super Admin creates the account. */
  "onboarding_google_account",
  /** An Active mentor's Official Email is not a working Google account. */
  "onboarding_rhr_email",
  /** Someone ready for Slack is not in it: invite, or reactivate. */
  "onboarding_slack_invite",
  /** An Active mentor's Slack account is not under their Official Email. */
  "mentor_slack_address",
  /**
   * Someone leaving still has a Google account (Suspend) or a Slack account
   * (an admin deactivates it by hand).
   */
  "offboarding_accounts",
  /** An active Google account no Official Email (or other address) reaches. */
  "google_account_unknown",
  /** An Active Functional Account whose Google account holds an admin role. */
  "functional_account_admin",
  /** An address the sheet does not have, in a group it does not compute. */
  "group_outsider",
  /** A mentor's Personal Email in a group the sheet does not compute. */
  "mentor_personal_address",
] as const;

export type FindingKind = (typeof FINDING_KINDS)[number];
export type Severity = "info" | "warn" | "violation";
export type FindingStatus = "open" | "acknowledged" | "resolved";

export type Finding = {
  id: number;
  kind: FindingKind;
  dedupe_key: string;
  severity: Severity;
  summary: string;
  detail: string | null;
  subject_person_id: number | null;
  subject_ref: string | null;
  status: FindingStatus;
  first_seen_at: string;
  last_seen_at: string;
  resolved_at: string | null;
  resolved_by: string | null;
  resolution_note: string | null;
  alert_ts: string | null;
  /** The channel `alert_ts` is in; null on alerts older than migration 0010,
   * which are all in the alert channel. */
  alert_channel: string | null;
  /** 1 when `alert_ts` is a summary shared with others (`alertGroups.ts`). */
  alert_grouped: number;
};

export type NewFinding = {
  kind: FindingKind;
  dedupeKey: string;
  severity: Severity;
  summary: string;
  detail?: unknown;
  subjectPersonId?: number | null;
  subjectRef?: string | null;
};

/**
 * The identity of a finding across sweeps. Two sweeps that notice the same
 * problem must land on the same key, or the alert channel becomes noise and
 * nobody reads it — which is the failure mode §4.4 warns about.
 */
export function dedupeKey(kind: FindingKind, ...parts: string[]): string {
  return [kind, ...parts].join(":");
}

const EMOJI: Record<Severity, string> = {
  info: ":information_source:",
  warn: ":warning:",
  violation: ":rotating_light:",
};

export function severityEmoji(s: Severity): string {
  return EMOJI[s];
}
