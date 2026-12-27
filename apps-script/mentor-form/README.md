# Mentor form script: how to test, install, run and undo it

This script copies answers from the "2026-2027 Mentor Info" form onto the
lifecycle sheet. It runs inside Google, from a menu in the responses
spreadsheet. It writes nothing until you tick it. The rules it follows are in
[`docs/mentor-form-script.md`](../../docs/mentor-form-script.md).

| File              | What it is                                       | Goes in the real spreadsheet? |
| ----------------- | ------------------------------------------------ | ----------------------------- |
| `appsscript.json` | Settings: two permissions, and error logging off | Yes                           |
| `Rules.js`        | Who matches, what to propose, what to refuse     | Yes                           |
| `Sheets.js`       | The menu, the review tab and the writing         | Yes                           |
| `TestData.js`     | Invented people, for test copies                 | **Never**                     |

**Do Part A first, all the way through, before Part B.** Never paste an answer,
a name or a screenshot of the review tab into an issue, a chat or an AI tool.

---

## Part A: try it with invented people

### A1. Make a test form and a test responses spreadsheet

Copying the _form_ copies its questions and none of its answers. Don't copy the
real responses spreadsheet: that would copy everyone's answers.

1. Open the mentor form for editing.
2. Click the three dots at the top right, then **Make a copy**.
3. Put `TEST` at the start of the name, choose a folder only you can see, and
   click **Make a copy**. The copy opens.
4. In the **copy**, click the **Responses** tab. It should say 0 responses.
5. Click **Link to Sheets**, then **Create a new spreadsheet**. Make sure its
   name has `TEST` in capitals, and click **Create**.

The new spreadsheet opens, with the form's questions across row 1.

### A2. Paste the script in

1. In the test spreadsheet, click **Extensions → Apps Script**. A new tab opens
   with a file called `Code.gs`.
2. Click the gear on the left (**Project Settings**) and tick **Show
   "appsscript.json" manifest file in editor**. Then click **Editor** (`< >`).
3. Click `appsscript.json`. Select everything in it, delete it, and paste in the
   whole of this repository's `appsscript.json`.
4. Click `Code.gs`. Delete what is there and paste in the whole of `Rules.js`.
   Then click the three dots beside `Code.gs`, choose **Rename**, and type
   `Rules`.
5. Click **+** beside **Files**, choose **Script**, and type `Sheets`. Delete
   what is there and paste in the whole of `Sheets.js`.
6. Do the same again with the name `TestData` and the whole of `TestData.js`.
7. Press **Cmd+S** to save. Close the Apps Script tab.
8. Go back to the test spreadsheet and reload the page. After a few seconds,
   two new menus appear: **Mentor form** and **TEST ONLY**.

Google adds `.gs` to the names. That is expected.

### A3. Make the test lifecycle sheet

1. Click **TEST ONLY → 1. Make test lifecycle sheet**.
2. The first time, Google asks for permission. Click **OK**, choose your
   account, and check that it asks for only two things: your spreadsheets, and
   showing content inside Google apps. If it says the app isn't verified, that
   is because it is your own script: click **Advanced**, then **Go to …**, then
   **Allow**.
3. If nothing happens after that, click **1. Make test lifecycle sheet** again.
4. When it says it is done, open Google Drive and check for a new spreadsheet
   called `TEST lifecycle sheet`.

### A4. Check setup

Click **Mentor form → Check setup**. It tries every season, some dates, and
text that Google Sheets likes to change.

- **Everything checks out:** carry on.
- **Anything else:** stop, and pass on the message. It contains no answers.

### A5. Send one real test answer

Some things only show up when a real form is sent.

1. Open the **TEST** form, click the eye (**Preview**), and fill it in with an
   invented person.
2. Use these: legal first name `Ada`, legal last name `Example`, personal email
   `ada@rhr-test.example`, rookie year `2000-01`, joined `2011-12`, and a cell
   phone starting with `+1`. Give the first emergency contact a phone number
   with no spaces or dashes, because Google stores that one as a number.
3. For pronouns, choose **Other** and type something that is not on the list.
   Choose **Yes** for a second emergency contact and invent both contacts.
4. Send it.
5. In the test spreadsheet, choose **Mentor form → Build review**.
6. On the **Review** tab, check that `P0004` has `2000-01` and `2011-12` as
   seasons, the phone number as you typed it, and the right birthday. The pronouns should
   be exactly what you typed, flagged and unticked.
7. Choose **Mentor form → Write ticked rows**, then **OK**.
8. Open `TEST lifecycle sheet` and check Ada's row on **People** and her
   contacts on **Emergency_Contacts**.
9. Choose **Build review** again. Only the pronouns should be proposed for
   `P0004`.

### A6. Try the invented responses

1. Choose **TEST ONLY → 1. Make test lifecycle sheet** again. This starts from a
   clean sheet. (Delete the older one in Drive so there is only one.)
2. In the responses tab, right-click the row number of the answer you sent, and
   choose **Delete row**.
3. Choose **TEST ONLY → 2. Add invented responses**.
4. Choose **Mentor form → Build review**. Expect: 3 mentors matched, 70 changes
   proposed, 41 ticked, 4 responses not matched.
5. Look at the **Unmatched** tab. Each of the 4 should have a reason.
6. Choose **Write ticked rows**. Expect: 41 written, 0 skipped, 0 failed.
7. Choose **Build review** again. Expect 17 proposed and 0 ticked. Those are the
   ones that need a person to decide.
8. Now test the safety check. Tick one row for `P0005`. In
   `TEST lifecycle sheet`, change that same cell to something else. Then choose
   **Write ticked rows**. It should be **Skipped**, and your change should stay.
9. On **Emergency_Contacts**, check that Ivy Sample's Rank is still `99`. On
   **Mentor_Details**, check that `P0005` still says
   `No recognizable image of me`.
10. Choose **Clear review**. The Review and Unmatched tabs should be empty.

When you are happy, put the TEST form and both TEST spreadsheets in the bin.

---

## Part B: install it in the real responses spreadsheet

1. Open the real mentor form, click **Responses**, then **View in Sheets**.
   Getting there from the form makes sure it is the real one and not a copy.
2. Check who can open it (**Share**). The review tab will show lifecycle data
   there, so it should be shared with the same people as the lifecycle sheet and
   nobody else.
3. Follow **A2**, but **leave out step 6**. Don't paste in `TestData.js`.
4. Reload the spreadsheet. Only the **Mentor form** menu should appear.
5. Choose **Mentor form → Set lifecycle sheet**. Allow the permissions as in A3,
   and choose it again if nothing happens.
6. Copy the lifecycle sheet's address from your browser, paste it in, and click
   **OK**. It answers with the sheet's name. Check it is the right one.
7. Choose **Mentor form → Check setup**. It only reads the lifecycle sheet.

If it names a missing column, stop there. A question or a column has been
renamed, and the script needs changing to match.

---

## Part C: the first real run

Do this just after 20 past the hour. hawk-mod reads the sheet at about :20, so
that leaves most of an hour to check.

1. In the lifecycle sheet, click **File → Version history → Name current
   version**. Call it `Before mentor form`.
2. In Slack, run this and keep the reply to compare with:

   ```text
   /hawkmod lifecycle plan
   ```

3. In the responses spreadsheet, choose **Mentor form → Build review**.
4. Pick **one** mentor. Untick every row that is not theirs. (Click the first
   box, Shift-click the last, and press the space bar to change them together.)
5. Read that mentor's rows. Yellow rows have a flag saying what to look at. You
   can edit **New value** before writing.
6. Choose **Write ticked rows** and check the name of the sheet in the message.
   Click **OK** and wait for the counts.
7. Look at that mentor's row on the lifecycle sheet.
8. Run the plan again. Nothing should have changed that you did not expect:

   ```text
   /hawkmod lifecycle plan
   ```

9. Choose **Build review** again to get the other mentors' ticks back, and do
   the rest the same way.
10. When you are finished, choose **Clear review**. It holds a second copy of
    private answers.

### Reading the review tab

- **Mentors are found by email**: `Official Email` or `Personal Email`, both on
  **People**. The script never changes `Official Email` or `Slack User ID`.
- **Ticked** means the cell is blank and the answer is clean. Replacing
  something, or anything flagged, is always left for you.
- **Read by hawk-mod: Yes** means Slack and Google Groups may follow it within
  the hour.
- **Note only** rows have no box. They are there to be read.
- **A new emergency contact** takes up seven rows with one box on the first. The
  seven are written together or not at all. If the Rank is blank, fill it in.
- **Skipped** rows stay ticked. Status says why. Fix it and write again.
- If you change an answer before writing it, the next **Build review** shows the
  original answer again, unticked. Leave it.
- **Writing takes one or two seconds a change**, so about 20 to 30 seconds for
  each mentor. It stops itself after 4 minutes, before Google would cut it off.
- If it says **Stopped partway**, choose **Write ticked rows** again.
- Don't sort or edit either spreadsheet while it is writing.

---

## Part D: undo

**One cell:** right-click it on the lifecycle sheet, choose **Show edit
history**, and type the old value back in. The **Log** tab in the responses
spreadsheet lists every Person ID and column the script wrote.

**One new contact:** delete that row on **Emergency_Contacts**.

**Everything:** open **File → Version history → See version history** on the
lifecycle sheet, choose `Before mentor form`, and click **Restore this
version**. This also undoes everything anyone else, and hawk-mod, changed since
then, so use it soon after or not at all.

**Remove the script:** open **Extensions → Apps Script**, click **Overview** (the
`i` on the left), then the bin.

Clearing the review does not remove it from the responses spreadsheet's own
version history. Anyone who can edit that spreadsheet can still see it there.

---

## For whoever changes the code

Apps Script has no modules, so these files share one global scope and must have
no `import` or `export`. `test/mentorForm.test.ts` loads them as text and runs
them against `test/fakes/googleSheets.ts`. Question titles are in `QUESTIONS` at
the top of `Rules.js`, and lifecycle headers just below. After a change, paste
the changed files in again.
