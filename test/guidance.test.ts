import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { guidanceFor } from "../src/domain/guidance.js";
import type { Person, Role } from "../src/domain/people.js";
import { classifyConversation } from "../src/domain/rules/dmPolicy.js";

const ASOF = "2026-08-12";

// There is no "never quotes message content" test here, on purpose: the only
// input `guidanceFor` takes is a `DmVerdict`, which records who is in a
// conversation and never what anyone said. The type is the guarantee; a test
// could only assert the absence of text it has no way to be given.

let nextId = 1;

function person(role: Role, screened: boolean): Person {
  const id = nextId++;
  // Expiry dates, current on ASOF.
  const training = screened ? "2027-08-01" : null;
  const checks = screened ? "2028-06-01" : null;
  return {
    id,
    person_id: null,
    slack_user_id: `U${String(id).padStart(3, "0")}`,
    email: `p${id}@example.org`,
    full_name: `Person ${id}`,
    role,
    active: 1,
    screening_expires_on: checks,
    training_expires_on: training,
    cori_expires_on: checks,
    consent_release_expires_on: training,
    data_privacy_expires_on: training,
    mentor_ready_completed_on: screened ? "2026-08-01" : null,
    slack_consent_expires_on: null,
    notes: null,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
  };
}

describe("guidance to an adult", () => {
  it("says nothing about a conversation that is allowed", () => {
    // Guidance hangs off a violation. A compliant group DM must never produce a
    // nudge, or hawk-mod becomes something people mute.
    const verdict = classifyConversation(
      "mpim",
      [person("adult", true), person("adult", true), person("student", false)],
      ASOF
    );
    assert.equal(verdict.violation, null);
    assert.equal(guidanceFor(verdict), null);
  });

  it("tells an adult in a 1:1 which student and what to do", () => {
    const student = person("student", false);
    const verdict = classifyConversation(
      "im",
      [person("adult", true), student],
      ASOF
    );
    const text = guidanceFor(verdict);
    assert.ok(text);
    // Named, so the adult knows which conversation is meant — they are already
    // in it, so this discloses nothing.
    assert.match(text, new RegExp(`<@${student.slack_user_id}>`));
    assert.match(text, /To put it right/);
    // The fix is Add people with the history, so the second adult can see
    // what was said and the thread is not lost.
    assert.match(text, /add a second screened adult/);
    assert.match(text, /Add people/);
    assert.match(text, /include the conversation history/);
    assert.match(text, /new group message; that's expected/);
    // Slack can add people to a DM; guidance once said otherwise (#89).
    assert.doesNotMatch(text, /cannot add/i);
  });

  it("asks a lone adult in a group DM to add a second", () => {
    const verdict = classifyConversation(
      "mpim",
      [person("adult", true), person("adult", false), person("student", false)],
      ASOF
    );
    assert.equal(verdict.violation, "group_without_second_adult");
    const text = guidanceFor(verdict);
    assert.ok(text);
    assert.match(text, /add another screened adult/);
    assert.match(text, /Add people/);
    assert.match(text, /include the conversation history/);
    assert.doesNotMatch(text, /cannot add/i);
  });

  it("points an unknown participant at a coach, not at the adult", () => {
    const verdict = classifyConversation(
      "mpim",
      [
        person("adult", true),
        person("adult", true),
        person("student", false),
        { slackUserId: "UNOTONROSTER" },
      ],
      ASOF
    );
    assert.equal(verdict.violation, "unknown_participant_with_student");
    const text = guidanceFor(verdict);
    assert.ok(text);
    assert.match(text, /ask a coach/);
    // Roles come only from the lifecycle sheet; the user groups are copies
    // of it and decide nobody's role.
    assert.match(text, /lifecycle sheet/);
    assert.doesNotMatch(text, /user group/);
  });

  it("never accuses, and always says the finding still stands", () => {
    // The tone is the feature. An adult who feels accused moves the
    // conversation somewhere nobody can see it.
    const verdict = classifyConversation(
      "im",
      [person("adult", true), person("student", false)],
      ASOF
    );
    const text = guidanceFor(verdict);
    assert.ok(text);
    assert.match(text, /not a telling-off/);
    assert.match(text, /Nothing here is an accusation/);
    // Guidance must never read as a substitute for the alert.
    assert.match(text, /coach has been notified/);
  });
});
