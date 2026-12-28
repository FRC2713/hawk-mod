import type { NewFinding } from "../findings.js";
import { addressKey } from "./address.js";
import { maskAddress } from "./heldMembers.js";
import type { OnboardingSlackAccount } from "./onboarding.js";
import type { SheetPerson } from "./sheet.js";

/**
 * A mentor who uses Slack under an address that is not their Official Email
 * (#100). A mentor's team address is the only one they are added or invited
 * by, but a Slack User ID typed on the sheet is trusted whatever address its
 * account has, so this passed quietly. Decided with Rachel 2026-12-27: warn,
 * never remove. Nothing here changes who is monitored: the roster joins on
 * the Slack User ID, which is right either way.
 *
 * Only a typed ID is looked at. A Slack account the sheet has no ID for is
 * already `unknown_account`, and guessing whose it is by Personal Email would
 * be matching by the very address that is not to be used.
 */

export const MENTOR_SLACK_ADDRESS = "mentor_slack_address" as const;

export type MentorOnAnotherAddress = {
  personId: string;
  name: string;
  /** The address their Slack account has. Theirs, so only shown masked. */
  slackAddress: string;
};

/**
 * Active mentors whose live Slack account has another address, by Person ID.
 * Someone who is also a Student is left out, as everywhere: they are in Slack
 * as a student. A blank Official Email is its own sheet problem, and an
 * account whose address Slack does not give says nothing either way.
 */
export function mentorsOnAnotherAddress(
  people: readonly SheetPerson[],
  accounts: readonly OnboardingSlackAccount[]
): MentorOnAnotherAddress[] {
  const live = new Map(
    accounts.filter((a) => !a.deactivated).map((a) => [a.id, a])
  );
  return people
    .flatMap((p) => {
      if (p.status !== "active" || !p.roles.includes("Mentor")) return [];
      if (p.roles.includes("Student")) return [];
      if (!p.officialEmail || !p.slackUserId) return [];
      const email = live.get(p.slackUserId)?.email;
      if (!email || addressKey(email) === addressKey(p.officialEmail))
        return [];
      return [{ personId: p.personId, name: p.name, slackAddress: email }];
    })
    .sort((a, b) => a.personId.localeCompare(b.personId));
}

/** One warning per mentor, in the alert channel. */
export function mentorSlackAddressFinding(
  m: MentorOnAnotherAddress
): NewFinding {
  return {
    kind: MENTOR_SLACK_ADDRESS,
    dedupeKey: `${MENTOR_SLACK_ADDRESS}:${m.personId}`,
    severity: "warn",
    subjectRef: m.personId,
    summary:
      `${m.personId} ${m.name}, a mentor, uses Slack under an address that is ` +
      `not their Official Email: ${maskAddress(m.slackAddress.toLowerCase())}. ` +
      `Mentors use their team address in Slack. They can change it in Slack, ` +
      `in their account settings, and then this closes on its own. Nothing ` +
      `was changed, and hawk-mod monitors them as before.`,
    detail: { personId: m.personId },
  };
}
