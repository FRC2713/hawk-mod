import {
  findingsInSummary,
  getFinding,
  setFindingAlertTs,
} from "../db/repo.js";
import { chunkLines, summaryText } from "../domain/alertGroups.js";
import type { Finding } from "../domain/findings.js";
import { severityEmoji } from "../domain/findings.js";
import { log } from "../logger.js";
import { onboardingChannel, settingValue } from "../settings.js";
import {
  inviteAddressLine,
  isOnboardingKind,
  ONBOARDING_CLOSES_WHEN,
} from "../domain/lifecycle/onboardingFindings.js";
import {
  OFFBOARDING_ACCOUNTS,
  offersSuspend,
} from "../domain/lifecycle/offboardingFindings.js";
import { botClient } from "./tokens.js";

/**
 * Where findings go, or `null` if nobody has said.
 *
 * Unset is not a quiet state. A finding with nowhere to be announced is
 * recorded and invisible, which is the exact failure this project defines
 * itself against — so every attempt to use it logs at error level, naming the
 * finding that is going unreported and the command that fixes it. `/hawkmod
 * config` shows it too, and so does startup.
 */
function alertChannel(context: string): string | null {
  const channel = settingValue("alert-channel");
  if (!channel) {
    log.error("no alert channel configured; nobody is being told", {
      context,
      fix: "/hawkmod config set alert-channel #channel",
    });
    return null;
  }
  return channel;
}

/**
 * Where a finding is posted: onboarding requests to `onboarding-channel` (the
 * alert channel while that is unset), everything else to the alert channel.
 */
function postingChannel(f: Pick<Finding, "id" | "kind">): string | null {
  if (!isOnboardingKind(f.kind)) return alertChannel(`finding ${f.id}`);
  const { channel } = onboardingChannel();
  if (!channel) {
    log.error(
      "no onboarding or alert channel configured; nobody is being asked",
      {
        context: `finding ${f.id}`,
        fix: "/hawkmod config set onboarding-channel #channel",
      }
    );
    return null;
  }
  return channel;
}

/** Where a posted finding's message is: where it was posted. */
function postedChannel(f: Finding): string | null {
  return f.alert_channel ?? alertChannel(`finding ${f.id}`);
}

/** Whether a held-member finding's detail lists any group, Google or Slack. */
function inAnyGroup(detail: string | null | undefined): boolean {
  // No detail is an older row, from before step 6: those were always groups.
  if (!detail) return true;
  const d = JSON.parse(detail) as {
    entries?: unknown[];
    slack?: unknown[];
    other?: unknown[];
  };
  return Boolean(d.entries?.length || d.slack?.length || d.other?.length);
}

export const ACK_ACTION = "hawkmod_finding_ack";
export const ONBOARDING_ON_IT_ACTION = "hawkmod_onboarding_on_it";
export const RESOLVE_ACTION = "hawkmod_finding_resolve";
export const END_MONITORING_ACTION = "hawkmod_end_monitoring";
export const MAKE_ADULT_ACTION = "hawkmod_make_adult";
export const APPLY_ANYWAY_ACTION = "hawkmod_groups_apply_anyway";
export const REMOVE_FROM_GROUPS_ACTION = "hawkmod_remove_from_groups";
export const SLACK_APPLY_ACTION = "hawkmod_slack_groups_apply";
export const SLACK_APPLY_ANYWAY_ACTION = "hawkmod_slack_groups_apply_anyway";
export const SUSPEND_GOOGLE_ACTION = "hawkmod_suspend_google_account";
export const RESTORE_GOOGLE_ACTION = "hawkmod_restore_google_account";

/** Whether an onboarding Official Email request is about a suspended account. */
function suspendedRequest(detail: string | null | undefined): boolean {
  if (!detail) return false;
  const d = JSON.parse(detail) as { problem?: { kind?: string } };
  return d.problem?.kind === "suspended";
}

/**
 * The one change a lifecycle finding asks a person to make, if it asks one.
 * End monitoring and Make adult are the only clicks that lower monitoring;
 * Remove from groups the only one that takes someone out of a Google Group
 * they are leaving; Apply anyway the only override of a groups refusal. The user-group
 * sync's old `roster_drift` records a move already made, and offers nothing.
 */
export function lifecycleAction(
  f: Pick<Finding, "kind" | "dedupe_key"> & { detail?: string | null }
): {
  actionId: string;
  label: string;
  /**
   * An everyday change rather than one that takes something away: shown
   * green, with no Acknowledge beside it — acknowledging would hide Apply
   * while what it applies is still true — and its note is optional.
   */
  routine?: true;
  /** What the alert's footer says about the button, when not the default. */
  context?: string;
} | null {
  // Step 7: an Active mentor whose account is suspended — someone who came
  // back — is restored by a click, re-read at the click. Access-giving and
  // routine, like Apply; the note is optional and recorded.
  if (f.kind === "onboarding_rhr_email" && suspendedRequest(f.detail)) {
    return {
      actionId: RESTORE_GOOGLE_ACTION,
      label: "Restore Google account",
      routine: true,
      context:
        "Restore re-reads the lifecycle sheet and Google first, and restores the account as hawk-mod@; it closes by itself if the account is restored some other way",
    };
  }
  // Someone leaving with a Google account still active: Suspend, never
  // delete. With only a Slack account left, or an account holding an admin
  // role, there is nothing hawk-mod can do: Acknowledge and Resolve, and the
  // run closes it once Google and Slack show it done.
  if (f.kind === OFFBOARDING_ACCOUNTS) {
    return offersSuspend(f.detail)
      ? { actionId: SUSPEND_GOOGLE_ACTION, label: "Suspend Google account" }
      : null;
  }
  // An onboarding request is done by doing it, outside hawk-mod; the run
  // closes it when the sheet or Slack shows it. The button only says who
  // has it, so two people do not both create one account.
  if (isOnboardingKind(f.kind)) {
    return {
      actionId: ONBOARDING_ON_IT_ACTION,
      label: "I'm on it",
      routine: true,
      context: ONBOARDING_CLOSES_WHEN[f.kind],
    };
  }
  // Every Slack group change is a click (step 5). Apply is the routine one;
  // Apply anyway, for a refused copy, is the override.
  if (f.kind === "slack_groups_differ") {
    if (f.dedupe_key === "slack_groups_differ") {
      return { actionId: SLACK_APPLY_ACTION, label: "Apply", routine: true };
    }
    if (f.dedupe_key.startsWith("slack_groups_differ:refused:")) {
      return { actionId: SLACK_APPLY_ANYWAY_ACTION, label: "Apply anyway" };
    }
    return null;
  }
  if (f.kind === "sheet_undeclared") {
    return { actionId: END_MONITORING_ACTION, label: "End monitoring" };
  }
  if (
    f.kind === "roster_drift" &&
    f.dedupe_key.startsWith("roster_drift:sheet:")
  ) {
    return { actionId: MAKE_ADULT_ACTION, label: "Make adult" };
  }
  if (f.kind === "group_member_held") {
    return { actionId: REMOVE_FROM_GROUPS_ACTION, label: "Remove from groups" };
  }
  if (f.kind === "cori_lapsed") {
    // A mentor held nowhere but in Slack itself has no group to be removed
    // from, and hawk-mod cannot deactivate a Slack account: that alert asks
    // a person to, and offers Acknowledge and Resolve like any other.
    return inAnyGroup(f.detail)
      ? {
          actionId: REMOVE_FROM_GROUPS_ACTION,
          label: "Remove from mentor groups",
        }
      : null;
  }
  // Only a refused plan: a wrong group or a missing one is fixed in the code
  // or in Google, and nothing should offer to apply past it.
  if (
    f.kind === "google_group_held" &&
    f.dedupe_key.startsWith("google_group_held:refused:")
  ) {
    return { actionId: APPLY_ANYWAY_ACTION, label: "Apply anyway" };
  }
  return null;
}

/**
 * One renderer for both the first post and every later update, so a finding
 * that has been closed never keeps offering buttons that no longer apply.
 *
 * Alerts name participants and conversations. They never carry message text —
 * the alert channel is a place to be told something needs a look, not a feed
 * of students' messages. Content stays in the database, behind the CLI.
 */
export function findingBlocks(f: Finding): {
  text: string;
  blocks: unknown[];
} {
  const headline = `${severityEmoji(f.severity)} *${f.kind}* — ${f.summary}`;
  const blocks: unknown[] = [
    // verbatim: Slack otherwise turns a plain "@students" in a summary into
    // a live mention of the whole group. Findings name groups; they must
    // never ping one.
    {
      type: "section",
      text: { type: "mrkdwn", text: headline, verbatim: true },
    },
  ];
  // Only on the posted request, in the onboarding channel: never in the
  // summary, which `/hawkmod findings` prints wherever it is run. Kept until
  // the request is resolved: "I'm on it" acknowledges it, and whoever
  // clicked is the one who needs the address next (#60).
  const address = f.status !== "resolved" ? inviteAddressLine(f) : null;
  if (address) {
    blocks.push({
      type: "section",
      text: { type: "mrkdwn", text: address, verbatim: true },
    });
  }

  const lifecycle = lifecycleAction(f);
  if (f.status === "open") {
    blocks.push({
      type: "actions",
      elements: [
        // A roster finding is closed by doing what it asks, or by the sheet
        // changing. "Resolve" without either would only reopen on the next run.
        lifecycle
          ? {
              type: "button",
              action_id: lifecycle.actionId,
              style: lifecycle.routine ? "primary" : "danger",
              text: { type: "plain_text", text: lifecycle.label },
              value: String(f.id),
            }
          : {
              type: "button",
              action_id: RESOLVE_ACTION,
              style: "primary",
              text: { type: "plain_text", text: "Resolve" },
              value: String(f.id),
            },
        ...(lifecycle?.routine
          ? []
          : [
              {
                type: "button",
                action_id: ACK_ACTION,
                text: { type: "plain_text", text: "Acknowledge" },
                value: String(f.id),
              },
            ]),
      ],
    });
    blocks.push({
      type: "context",
      elements: [
        {
          type: "mrkdwn",
          text:
            `finding #${f.id}` +
            (f.subject_ref ? ` · \`${f.subject_ref}\`` : "") +
            (lifecycle?.context
              ? ` · ${lifecycle.context}`
              : lifecycle?.routine
                ? ` · ${lifecycle.label} re-reads the lifecycle sheet first and changes Slack as you`
                : lifecycle
                  ? ` · ${lifecycle.label} asks for a reason and re-reads the lifecycle sheet first`
                  : " · both ask for a reason, which the quarterly audit reads"),
        },
      ],
    });
  } else {
    const verb = f.status === "resolved" ? "Resolved" : "Acknowledged";
    blocks.push({
      type: "context",
      elements: [
        {
          type: "mrkdwn",
          text:
            `finding #${f.id} · *${verb}* by ${f.resolved_by ?? "unknown"}` +
            (f.resolved_at ? ` on ${f.resolved_at.slice(0, 10)}` : "") +
            (f.resolution_note ? ` — _${f.resolution_note}_` : ""),
        },
      ],
    });
  }

  return { text: headline, blocks };
}

/**
 * Redraws the message a recurrence has replaced. A finding that has happened
 * again gets a *new* alert rather than an edit — an edit to an old message is
 * not seen, and the point of a recurrence is to be seen — but leaving the old
 * one saying "Resolved by …" above a live recurrence is how a channel stops
 * being believed.
 */
async function supersede(
  previousTs: string,
  previousChannel: string | null,
  finding: Finding
): Promise<void> {
  try {
    const channel = previousChannel ?? alertChannel("supersede");
    if (!channel) return;
    await botClient().chat.update({
      channel,
      ts: previousTs,
      text: `${severityEmoji(finding.severity)} ${finding.kind} — happened again`,
      blocks: [
        {
          type: "section",
          text: {
            type: "mrkdwn",
            text: `${severityEmoji(finding.severity)} *${finding.kind}* — ${finding.summary}`,
          },
        },
        {
          type: "context",
          elements: [
            {
              type: "mrkdwn",
              text:
                `finding #${finding.id} · this was closed and *has happened ` +
                `again* — see the newer alert in this channel`,
            },
          ],
        },
      ] as never,
    });
  } catch (err) {
    log.warn("could not supersede the previous alert", {
      findingId: finding.id,
      error: String(err),
    });
  }
}

/**
 * The old message a re-posted finding leaves behind. A single alert is
 * superseded; a summary is redrawn without it, since the others it lists are
 * still there (#86).
 */
async function replaced(
  previousTs: string,
  previousChannel: string | null,
  finding: Finding
): Promise<void> {
  if (finding.alert_grouped) {
    const channel = previousChannel ?? alertChannel("summary");
    if (channel) await redrawSummary(channel, previousTs);
    return;
  }
  await supersede(previousTs, previousChannel, finding);
}

/** The Slack layout of a grouped summary. No buttons, by design. */
export function summaryBlocks(findings: readonly Finding[]): {
  text: string;
  blocks: unknown[];
} {
  const kind = findings[0]!.kind;
  const { headline, lines, footer } = summaryText(kind, findings);
  return {
    text: headline,
    blocks: [
      // verbatim, as in findingBlocks: a summary must never ping a group.
      {
        type: "section",
        text: { type: "mrkdwn", text: headline, verbatim: true },
      },
      ...chunkLines(lines).map((chunk) => ({
        type: "section",
        text: { type: "mrkdwn", text: chunk, verbatim: true },
      })),
      {
        type: "context",
        elements: [{ type: "mrkdwn", text: footer }],
      },
    ],
  };
}

/** Redraws a summary message from the findings it still stands for. */
async function redrawSummary(channel: string, ts: string): Promise<void> {
  const findings = findingsInSummary(channel, ts);
  // Every one of them has been posted again since: say so, rather than leave
  // a list that no longer matches anything.
  const { text, blocks } = findings.length
    ? summaryBlocks(findings)
    : {
        text: "These findings happened again",
        blocks: [
          {
            type: "context",
            elements: [
              {
                type: "mrkdwn",
                text: "These findings were closed and *have happened again* — see the newer alerts in this channel.",
              },
            ],
          },
        ],
      };
  try {
    await botClient().chat.update({
      channel,
      ts,
      text,
      blocks: blocks as never,
    });
  } catch (err) {
    log.warn("could not update summary message", {
      ts,
      error: String(err),
    });
  }
}

/**
 * Posts one summary for several new findings of one kind, in place of an
 * alert each (#86). Every one of them is then pointed at the message, so
 * closing any of them redraws it. A finding that had an alert before — a
 * condition come back — has that old message dealt with as `postFinding`
 * would.
 */
export async function postFindingGroup(ids: readonly number[]): Promise<void> {
  const findings = ids
    .map((id) => getFinding(id))
    .filter((f): f is Finding => f !== undefined);
  if (!findings.length) return;
  const previous = findings.map((f) => ({
    ts: f.alert_ts,
    channel: f.alert_channel,
    finding: f,
  }));
  const { text, blocks } = summaryBlocks(findings);
  try {
    const channel = alertChannel(`findings ${ids.join(", ")}`);
    if (!channel) return;
    const res = await botClient().chat.postMessage({
      channel,
      text,
      blocks: blocks as never,
    });
    if (!res.ts) return;
    for (const f of findings) setFindingAlertTs(f.id, res.ts, channel, true);
    for (const p of previous) {
      if (p.ts && p.ts !== res.ts) await replaced(p.ts, p.channel, p.finding);
    }
  } catch (err) {
    log.error("could not post summary", {
      findingIds: ids,
      error: String(err),
    });
  }
}

export async function postFinding(findingId: number): Promise<void> {
  const finding = getFinding(findingId);
  if (!finding) return;
  const previousTs = finding.alert_ts;
  const previousChannel = finding.alert_channel;
  const { text, blocks } = findingBlocks(finding);
  try {
    const channel = postingChannel(finding);
    if (!channel) return;
    const res = await botClient().chat.postMessage({
      channel,
      text,
      blocks: blocks as never,
    });
    if (!res.ts) return;
    setFindingAlertTs(findingId, res.ts, channel);
    // Only once the replacement is actually in the channel: if the post failed,
    // the old message is the only one there and must keep its buttons.
    if (previousTs && previousTs !== res.ts)
      await replaced(previousTs, previousChannel, finding);
  } catch (err) {
    // A failed alert must not abort the sweep; the finding is already durable.
    log.error("could not post finding", { findingId, error: String(err) });
  }
}

/** Redraws a finding's message in place — used after it is closed. */
export async function refreshFinding(findingId: number): Promise<void> {
  const finding = getFinding(findingId);
  if (!finding?.alert_ts) return;
  if (finding.alert_grouped) {
    const channel = postedChannel(finding);
    if (channel) await redrawSummary(channel, finding.alert_ts);
    return;
  }
  const { text, blocks } = findingBlocks(finding);
  try {
    const channel = postedChannel(finding);
    if (!channel) return;
    await botClient().chat.update({
      channel,
      ts: finding.alert_ts,
      text,
      blocks: blocks as never,
    });
  } catch (err) {
    log.warn("could not update finding message", {
      findingId,
      error: String(err),
    });
  }
}

/** `text` is the notification fallback when `blocks` carry the real layout. */
export async function postToAlertChannel(
  text: string,
  blocks?: unknown[]
): Promise<void> {
  try {
    const channel = alertChannel("digest");
    if (!channel) return;
    await botClient().chat.postMessage({
      channel,
      text,
      ...(blocks ? { blocks: blocks as never } : {}),
    });
  } catch (err) {
    log.error("could not post to alert channel", { error: String(err) });
  }
}

/**
 * A line of information for `onboarding-channel` (the alert channel while
 * that is unset): no buttons, no finding behind it. Used for the join notice
 * (#86). A failure is logged and swallowed — anything that matters is a
 * finding, raised on its own.
 */
export async function postToOnboardingChannel(text: string): Promise<void> {
  const { channel } = onboardingChannel();
  if (!channel) {
    log.error("no onboarding or alert channel configured; nobody is told", {
      context: "join notice",
      fix: "/hawkmod config set onboarding-channel #channel",
    });
    return;
  }
  try {
    await botClient().chat.postMessage({ channel, text });
  } catch (err) {
    log.warn("could not post to the onboarding channel", {
      error: String(err),
    });
  }
}
