import type { WebClient } from "@slack/web-api";
import { log } from "../logger.js";

export type ResolvedGroup = {
  id: string;
  handle: string;
  name: string;
  members: Set<string>;
};

/**
 * Whether a group is the one being asked for, by handle or by id.
 *
 * Matches on *either*, deliberately, rather than deciding up front which kind
 * of reference it was handed. A previous version guessed with a pattern for
 * Slack ids — `S` followed by alphanumerics — and `students` matches it:
 * uppercased it is `STUDENTS`, which is an `S` and seven more characters. So
 * the most important handle in this entire project was read as an opaque id,
 * matched against nothing, and reported as a group that does not exist. The
 * role sync said the same thing, which meant no student was being rostered at
 * all.
 *
 * Handles and ids cannot realistically collide — a handle would have to be
 * spelled exactly like some other group's id — so there is nothing to gain by
 * telling them apart, and this cannot be wrong in the way guessing was.
 */
export function matchesGroup(
  group: { id?: string; handle?: string },
  ref: string
): boolean {
  const raw = ref.trim().replace(/^@/, "");
  if (!raw) return false;
  return (
    (group.handle ?? "").toLowerCase() === raw.toLowerCase() ||
    (group.id ?? "") === raw.toUpperCase()
  );
}

/**
 * Resolves a user group by its @handle or its id. Handles are what people
 * actually type and see, so they are what the settings name; ids are opaque —
 * but an id is what Slack sends when a slash command has link escaping on and
 * somebody types `@students`, which arrives as `<!subteam^S123|students>`.
 *
 * Requires the `usergroups:read` bot scope, and User Groups themselves require
 * a Standard/Business+ plan — they do not exist on the free tier.
 */
export async function resolveGroup(
  client: WebClient,
  ref: string
): Promise<ResolvedGroup | null> {
  const wanted = ref.trim().replace(/^@/, "");
  const list = await client.usergroups.list({ include_disabled: false });
  const group = (list.usergroups ?? []).find((g) => matchesGroup(g, wanted));
  if (!group?.id) {
    // Naming what does exist turns "it says my group is missing" into a
    // one-glance answer, which is how this bug should have been found.
    log.warn("user group not found", {
      ref,
      available: (list.usergroups ?? []).map((g) => g.handle).filter(Boolean),
    });
    return null;
  }

  const members = await client.usergroups.users.list({ usergroup: group.id });
  return {
    id: group.id,
    handle: group.handle ?? wanted,
    name: group.name ?? wanted,
    members: new Set(members.users ?? []),
  };
}

export type SlackProfile = {
  slackUserId: string;
  email: string | null;
  fullName: string;
};

/** Profile fields needed to create a roster row for a group member. */
export async function fetchProfiles(
  client: WebClient,
  slackIds: string[]
): Promise<Map<string, SlackProfile>> {
  const out = new Map<string, SlackProfile>();
  for (const id of slackIds) {
    try {
      const res = await client.users.info({ user: id });
      const u = res.user;
      if (!u) continue;
      out.set(id, {
        slackUserId: id,
        email: u.profile?.email ?? null,
        fullName: u.profile?.real_name ?? u.real_name ?? u.name ?? id,
      });
    } catch (err) {
      log.warn("could not read profile", { user: id, error: String(err) });
    }
  }
  return out;
}

/**
 * Replaces a user group's membership.
 *
 * `usergroups.users.update` takes the *complete* new member list — Slack sells
 * no add-one or remove-one endpoint — which is why every caller goes through a
 * plan rather than mutating a set in place.
 *
 * This must be called with an administrator's user token, not the bot token.
 * Slack accepts a bot token here only when the workspace lets *everyone* edit
 * user groups, and §6 requires that be restricted to Owners and Admins. The
 * restriction is the point, so the token is what changes.
 */
export async function setGroupMembership(
  client: WebClient,
  usergroupId: string,
  userIds: readonly string[]
): Promise<void> {
  if (userIds.length === 0) {
    throw new Error(
      "Refusing to send an empty membership; Slack rejects it and a plan " +
        "should have caught this."
    );
  }
  await client.usergroups.users.update({
    usergroup: usergroupId,
    users: userIds.join(","),
  });
}

/**
 * Disables a user group, which is how a grade group is "emptied": Slack
 * refuses an empty membership, and a disabled group mentions nobody. Its
 * members are kept by Slack, so turning it back on is always followed by
 * `setGroupMembership`. An administrator's user token, like the update.
 */
export async function disableGroup(
  client: WebClient,
  usergroupId: string
): Promise<void> {
  await client.usergroups.disable({ usergroup: usergroupId });
}

/** Turns a disabled user group back on. Set its membership straight after. */
export async function enableGroup(
  client: WebClient,
  usergroupId: string
): Promise<void> {
  await client.usergroups.enable({ usergroup: usergroupId });
}

/** Every user group handle in the workspace, for "did you mean" messages. */
export async function listGroupHandles(client: WebClient): Promise<string[]> {
  const list = await client.usergroups.list({ include_disabled: false });
  return (list.usergroups ?? [])
    .map((g) => g.handle)
    .filter((h): h is string => Boolean(h))
    .sort();
}

/** A user group as `usergroups.list` describes it, before reading members. */
export type WorkspaceGroup = {
  id: string;
  handle: string;
  name: string;
  disabled: boolean;
  /** Default channels: someone added to the group is added to these. */
  channels: string[];
};

/**
 * Every user group in the workspace, disabled ones too, so a copy whose group
 * was disabled is reported as that rather than as missing.
 */
export async function listUserGroups(
  client: WebClient
): Promise<WorkspaceGroup[]> {
  const list = await client.usergroups.list({ include_disabled: true });
  return (list.usergroups ?? [])
    .filter((g): g is typeof g & { id: string } => Boolean(g.id))
    .map((g) => ({
      id: g.id,
      handle: g.handle ?? "",
      name: g.name ?? "",
      disabled: Boolean(g.date_delete),
      channels: g.prefs?.channels ?? [],
    }));
}

/** A group's current members, by Slack user ID. */
export async function groupMembers(
  client: WebClient,
  usergroupId: string
): Promise<string[]> {
  const res = await client.usergroups.users.list({ usergroup: usergroupId });
  return res.users ?? [];
}

/**
 * `#name (C0123ABC)` for a channel, the way every channel ID is shown
 * (CLAUDE.md). Falls back to the bare ID when the bot cannot see the channel
 * — a private one it is not in — rather than failing the whole report.
 */
export async function channelLabel(
  client: WebClient,
  channelId: string
): Promise<string> {
  try {
    const info = await client.conversations.info({ channel: channelId });
    return info.channel?.name
      ? `#${info.channel.name} (${channelId})`
      : channelId;
  } catch {
    return `${channelId} (private, or the bot cannot see it)`;
  }
}
