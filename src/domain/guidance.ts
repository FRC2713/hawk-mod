import { APP_NAME } from "../brand.js";
import type { DmVerdict } from "./rules/dmPolicy.js";

/**
 * What hawk-mod says to an adult whose conversation has just raised a finding.
 *
 * The audience is someone who almost certainly did not know the rule, so the
 * tone is a colleague's, not a compliance system's: name the rule, give the
 * concrete fix, say plainly that a coach can see it, and do not imply
 * anyone is in trouble. An adult who feels accused moves the conversation
 * somewhere nobody can see it, which is the opposite of what this is for.
 *
 * Pure, and content-blind like everything else: the guidance is composed from
 * the verdict alone and never quotes a word anyone said.
 *
 * This text goes to the *adults* in a conversation and never to the student.
 * Youth protection governs adult conduct toward youth; the student has done
 * nothing wrong, and putting a policy notice in front of a minor is the one
 * message here guaranteed to frighten somebody.
 */

const OPENING = ":wave: Hi — a quick heads-up, not a telling-off.";

const CLOSING =
  "Conversations that include a student are recorded for youth-protection " +
  "audit, and a coach has been notified as usual. Nothing here is an " +
  "accusation — if you are not sure what to do, just ask a coach.";

function mentions(ids: string[]): string {
  return ids.map((id) => `<@${id}>`).join(", ");
}

/**
 * How to bring a second adult in without losing the thread: Slack's Add people
 * can carry the history along. Slack moves it into a new group message rather
 * than changing the existing one, so the note says that is expected — a
 * conversation that seems to jump somewhere else otherwise looks like
 * something went wrong.
 */
const ADD_PEOPLE_STEPS =
  "tap or click the names at the top of the conversation, choose " +
  "*Add people*, and include the conversation history";

const MOVES_NOTE =
  "(Slack moves the conversation into a new group message; that's expected.)";

export function guidanceFor(verdict: DmVerdict): string | null {
  const body = (() => {
    switch (verdict.violation) {
      case "one_to_one_adult_student":
        return [
          "Team policy asks that adults do not message students one to one. " +
            "It protects you as much as them, and it is the rule in the " +
            "conduct agreement with no exceptions.",
          `*To put it right:* add a second screened adult to your ` +
            `conversation with ${mentions(verdict.studentIds)} — ` +
            `${ADD_PEOPLE_STEPS} — or move the conversation to a channel. ` +
            MOVES_NOTE,
        ];

      case "group_without_second_adult":
        return [
          `This group message includes a student but only ` +
            `${verdict.screenedAdultIds.length} screened adult. Team policy ` +
            `asks for two, so that no adult is ever alone in a conversation ` +
            `with a student.`,
          `*To put it right:* add another screened adult — ` +
            `${ADD_PEOPLE_STEPS} — or move the conversation to a channel. ` +
            MOVES_NOTE,
        ];

      case "unknown_participant_with_student":
        return [
          `This conversation includes a student and ` +
            `${verdict.unknownIds.length} account(s) that are not on the team ` +
            `roster, so ${APP_NAME} cannot tell whether they are a screened adult.`,
          "*To put it right:* ask a coach to add them to the team's " +
            "lifecycle sheet. Until then the conversation counts as an " +
            "exception.",
        ];

      case null:
        return null;
    }
  })();

  if (!body) return null;
  return [OPENING, ...body, CLOSING].join("\n\n");
}
