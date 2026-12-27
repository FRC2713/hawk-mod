# Mentor form script: build brief

The brief for the script that moves mentor answers from the
"2026-2027 Mentor Info" Google Form onto the lifecycle sheet ("RHR User
Lifecycle Management DB"). **Status: built and tried on test copies with
invented people; not yet installed.** The script and its guide are in
[`apps-script/mentor-form/`](../apps-script/mentor-form/README.md). Checked
against the live form and both sheets' header rows on 2026-12-27. No response
was read.

Read first: [`lifecycle-sheet.md`](lifecycle-sheet.md) §2, §3, §5 and §6. The
[import skill](../.claude/skills/import-people/SKILL.md) covers student imports
and adding people. This script is separate: it updates mentors who are already
on the sheet, and an operator approves every value.

## What was decided

- **A script moves the answers. A person decides the odd ones.** An agent
  designs, writes and tests the script and never sees a response.
- **It runs inside Google**, as an Apps Script attached to the responses
  spreadsheet, started from a menu.
- **Nothing is written until the operator ticks it** on a review tab.
- **It never adds a person.** Someone it can't match is listed, and stops there.
- **Gender on ID** is stored as `F`, `M` or `X`, which is what booking sites ask
  for.
- **"None" for medical** is written as `None`, so "asked, nothing to report"
  differs from "never asked".
- **"Yes, you can use my name"** is recorded as unrestricted, because the form
  says photos may be shared publicly and asks only about names.
- Medical notes, travel answers and both seasons go in `People`, for students
  and mentors alike. There is no separate travel tab.

## Rules for the agent building it

- **Never open a response.** Reading row 1 of the responses tab is fine.
  Reading below it is not, nor is reading the review tab, a screenshot of
  either, or the form's Responses page. If the operator offers to paste an
  answer, ask for a description with no names or details.
- **Test with invented people only**, in throwaway copies of the two
  spreadsheets' structure. Never run it against the live sheet yourself.
- **This repo is public.** No names, emails, answers, spreadsheet IDs or form
  IDs in code, tests, commits, issues or PRs. Get the IDs from the operator.
- **The operator installs and runs it.** Give click-by-click steps, with each
  thing to paste in its own code block.

## Rules for the script

- **No network calls and no AI.** No `UrlFetchApp`, no email, no triggers. The
  only scopes should be `spreadsheets` (it opens a second file) and
  `script.container.ui`. List them explicitly in `appsscript.json`.
- **Never log a value.** `console.log` and uncaught errors reach Google Cloud's
  logs. Messages name a Person ID, a column and a reason, never an answer.
- **The lifecycle sheet's ID is a script property**, set from the menu.
- **Find every column by its exact header**, never by position. If a tab or
  header is missing or appears twice, stop before doing anything and say which.
  Header order in `lifecycle-sheet.md` can differ from the live sheet.
- **A blank answer never clears a cell.**
- **Never change** `Active/Inactive`, roles, `Official Email`, `Slack User ID`,
  `Mentor Lead`, `RA`, `Gender Identity`, or any expiry or completion date.
  The one date it may copy is a contact's `CORI Expiry`, as described below.

## How it works

1. **Mentor form → Build review.** Reads the responses and the lifecycle sheet,
   matches people, and rebuilds the `Review` tab. It changes nothing on the
   lifecycle sheet. If ticked rows haven't been written yet, it asks first.
2. **The operator reviews.** One row per proposed change: tick box, Person ID,
   name, tab, column, current value, new value (editable), flag, status. Answers
   that already match are left out. Unmatched responses are listed separately.
3. **Mentor form → Write ticked rows.** Shows a count, asks for confirmation,
   writes, reads each cell back, and marks it `Written`, `Skipped` or `Failed`.
4. **Mentor form → Clear review.** Empties the tab, because it holds a second
   copy of private answers.

**What starts ticked:** a blank cell, a clean answer and no flag. Replacing an
existing value, and anything flagged, always starts unticked.

**Just before each write**, under a script lock, look the row up again by
Person ID and check the cell still holds the "current value" shown. If it
doesn't, skip it and say so. Validate edited values again too: the operator can
type anything into the review tab.

**Keep a `Log` tab**: time, Person ID, tab, column, result. No values. Version
history already shows who made each change.

### Matching a response to a person

1. Take the form's `Email Address` and `Personal email`.
2. Compare them with `Official Email` and `Personal Email`, both on `People`,
   using the same rule as `addressKey` in
   [`address.ts`](../src/domain/lifecycle/address.ts). `RHR Email` on
   `Mentor_Details` is not used: `Official Email` replaces it
   ([#100](https://github.com/FRC2713/hawk-mod/issues/100)).
3. It is a match only if every hit leads to **one** Person ID, and that person
   has a `Mentor` row in `People_Roles`.
4. Two different people, no hit, no Mentor role, or `Inactive`: list it as
   unmatched with the reason. Never match on name. A similar name can be shown
   as a hint.
5. If one person has several responses, use the newest `Timestamp` and say so.

## Where each answer goes

"As typed" means trimmed and otherwise unchanged. **Live** columns are ones
hawk-mod reads (`SHEET_TABS` in
[`schema.ts`](../src/domain/lifecycle/schema.ts)).

| Form question                                    | Goes to                                        | How                                                           |
| ------------------------------------------------ | ---------------------------------------------- | ------------------------------------------------------------- |
| Timestamp, Email Address                         | nowhere                                        | Matching only                                                 |
| Legal first name                                 | `People`: Legal First Name (**live**)          | As typed                                                      |
| Middle name(s)                                   | `People`: Legal Middle Name                    | As typed                                                      |
| Legal last name                                  | `People`: Legal Last Name (**live**)           | As typed                                                      |
| Suffix                                           | `People`: Legal Suffix                         | As typed                                                      |
| Preferred first name                             | `People`: Preferred First Name (**live**)      | As typed. Skip if it equals the legal first name              |
| Pronouns                                         | `People`: Pronouns                             | Must be in `Reference_Lists` I. "Other" text is flagged       |
| What was your rookie year in FIRST               | `People`: FIRST Rookie Season                  | Season, see below                                             |
| What year did you join FRC 2713?                 | `People`: Season Joined FRC Team               | Season, see below                                             |
| Employer                                         | `People`: Employer                             | As typed                                                      |
| Cell phone                                       | `People`: Cell Phone                           | As typed. Same digits as the current value is no change       |
| Personal email                                   | `People`: Personal Email (**live**)            | Must look like an address. Flag a team address                |
| Mailing address                                  | `People`: Mailing Address                      | As typed                                                      |
| Shirt size                                       | `People`: Shirt Size                           | Same list as `Reference_Lists` H                              |
| Photos and video: okay with us using your name?  | `Mentor_Details`: Media Release Scope          | See below                                                     |
| Food allergies or requirements                   | `People`: Food Allergies / Requirements        | Comma-separated, as Forms writes it. Flag `None` plus more    |
| Medical concerns                                 | `People`: Medical / Special Needs Notes        | As typed, including `None`. Flag `None` over an existing note |
| Any accommodations                               | `People`: Physical Accommodations Needed       | As typed                                                      |
| Date of birth                                    | `People`: Birthday                             | A date with no time. Flag a future or unlikely one            |
| Gender as shown on your ID                       | `People`: Gender on ID                         | Store `F`, `M` or `X` only. **Never** Gender Identity         |
| Hotel room preference                            | `People`: Room Preference                      | As typed (four fixed choices)                                 |
| Share with a specific person? Other requirements | `People`: Room Notes                           | As typed                                                      |
| Emergency contact, 5 questions                   | `Emergency_Contacts` (Email etc. are **live**) | See below                                                     |
| Do you want to add a second emergency contact?   | nowhere                                        | If `No`, ignore the second contact's answers                  |
| Second contact, 5 questions                      | `Emergency_Contacts`                           | See below                                                     |

"What year did you join FRC 2713?" is the **last** column of the responses
sheet, because it was added after the first responses came in. Early responses
have it blank, and may hold a plain year for the rookie question.

### Seasons

Seasons look like `2026-27`, and must be in `Reference_Lists` J.

**Google Sheets can turn a season into a date.** `2000-01` to `2011-12` all read
as a year and a month, so `2011-12` may arrive as December 2011. Test this with
a real form submission. If the cell holds a date on the first of a month, and
that month equals the last two digits of the following year, turn it back into
the season. Flag anything else, including a plain year: `2026` could be either
of two seasons. Write seasons as plain text, and check that they read back as
text.

### Photos

| Form answer                    | Media Release Scope                      |
| ------------------------------ | ---------------------------------------- |
| `Yes, you can use my name`     | `Any image containing me (unrestricted)` |
| `No, please don't use my name` | `Any image as long as I am not named`    |

**If the sheet says `No recognizable image of me`, never propose a change.** The
form doesn't offer that choice, so neither answer withdraws it. Show it as a
note, with no tick box, and check again at write time. Leave `RHR Media Release
Completed` alone.

### Emergency contacts

- The form's relationships match `Reference_Lists` C. "Other" text isn't on the
  list: propose `Other`, and flag it with the original wording.
- **Match a contact** to that mentor's existing rows by email, or by full name
  plus phone digits. A match gives per-cell changes. No match gives a new row,
  ticked or skipped as a whole.
- **Rank:** if the mentor has no contacts yet, the first is `1` and the second
  is `2`. Otherwise leave Rank for the operator to fill in, and don't write the
  row until they do. Never change an existing Rank: `99` means "do not
  contact".
- **`CORI Expiry` on a new row:** if the same email is already on another row,
  copy that row's date, because rows that disagree become a sheet problem. If
  those rows disagree already, flag it. Otherwise leave it blank.
- Flag a contact with no name, or with neither phone nor email.

## Things that will catch you out

- **Text that looks like a formula.** An answer starting with `=` or `+` (a
  phone number such as `+1 555…`) can be read as a formula. Write answers as
  literal text, in the review tab as well as the lifecycle sheet.
- **Time zones.** The two spreadsheets can differ, which can move a birthday by
  a day. Compare and write calendar dates, not moments.
- **Dropdown rules.** The live columns reject values that aren't listed. Check
  against `Reference_Lists` first, rather than catching the error.
- **Live columns.** hawk-mod reads the sheet at about :20 every hour. A changed
  name or personal email reaches it then. Mark those rows on the review tab, and
  suggest writing them just after a :20 run, so there's time to check with
  `/hawkmod lifecycle plan`.
- **Access.** The review tab shows lifecycle data, and the script runs with the
  access of whoever clicks the menu. Both files were shared with the same
  group (`grp-ra`) on 2026-12-27. If that changes, sort it out before the script
  runs.

## Building and testing it

Suggested layout: `apps-script/mentor-form/`, with the matching, conversion and
planning rules as pure functions, separate from the code that touches Sheets.
That way `npm test` covers the rules with invented people. The repo is
`"type": "module"` and Apps Script has no modules, so settle how one file loads
in both before writing much. CI also runs Prettier over it.

Done when:

- [x] Tests cover every row of the mapping table, each matching outcome, a blank
      answer, a repeat response, and a cell that changed after the review.
- [x] Tests show that `No recognizable image of me` survives both answers, and
      that an existing Rank `99` survives.
- [x] Every season from `1991-92` to `2026-27` survives a round trip in a real
      Google Sheet.
- [x] Running it twice proposes nothing the second time, apart from answers left
      unticked for a person to decide.
- [x] A full run works on throwaway copies filled with invented people.
- [x] The operator has click-by-click steps to install, run and undo it.

**First real run (operator):** name a version of the lifecycle sheet (File →
Version history → Name current version), run `/hawkmod lifecycle plan`, build
the review, write **one** mentor, check that row by eye, run the plan again,
then do the rest. Clear the review tab afterwards.

## Not part of this

- Adding new mentors, or anything to do with student forms.
- The student form still needs both season questions. That is separate work.
