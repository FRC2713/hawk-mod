import type { IsoDate } from "../dates.js";
import type { SheetPerson } from "./sheet.js";

/**
 * A student's grade, from the sheet's `Graduation Year` (#90). Used for the
 * grade Slack user groups and nothing else: grade is for mentions and default
 * channels, never a policy input, so nothing about monitoring, the roster or
 * the DM rules may read it.
 *
 * The school year runs **1 July to 30 June** (decided 2026-11-30), the same
 * year the sheet's CORI rule counts in, so everyone moves up a grade on
 * 1 July. A student graduating in the June that ends the current school year
 * is a senior; one graduating three years after that is a freshman. Nobody on
 * the team is younger than 9th grade, so a Graduation Year further out is out
 * of range and places nobody, as is one already past while the sheet still
 * says Active Student.
 */

/** The grade groups, by grade. Each is a Slack copy in `slackGroups.ts`. */
export const GRADE_COPIES = [
  "grade-12",
  "grade-11",
  "grade-10",
  "grade-9",
] as const;

export type GradeCopy = (typeof GRADE_COPIES)[number];

/** The four grades the team has. */
export type Grade = 9 | 10 | 11 | 12;

/**
 * The calendar year in which the school year containing `asOf` ends: 2027
 * from 1 July 2026 through 30 June 2027.
 */
export function schoolYearEnd(asOf: IsoDate): number {
  const year = Number(asOf.slice(0, 4));
  const month = Number(asOf.slice(5, 7));
  return month >= 7 ? year + 1 : year;
}

/** Why an Active student is in no grade group. */
export type Unplaced =
  /** Graduation Year is blank, or was not a year (already a sheet problem). */
  | "blank"
  /** Graduation Year is before this school year ends: they should have graduated. */
  | "past"
  /** Graduation Year is more than four school years out: younger than 9th grade. */
  | "too_far";

export type Placement =
  | { kind: "placed"; grade: Grade; copy: GradeCopy }
  | { kind: "unplaced"; why: Unplaced };

/** A grade from a Graduation Year, on `asOf`. */
export function placement(
  graduationYear: number | null,
  asOf: IsoDate
): Placement {
  if (graduationYear === null) return { kind: "unplaced", why: "blank" };
  const yearsLeft = graduationYear - schoolYearEnd(asOf);
  if (yearsLeft < 0) return { kind: "unplaced", why: "past" };
  if (yearsLeft > 3) return { kind: "unplaced", why: "too_far" };
  const grade = (12 - yearsLeft) as Grade;
  return { kind: "placed", grade, copy: `grade-${grade}` };
}

/** Whether a sheet person is someone the grade groups are about. */
function activeStudent(p: SheetPerson): boolean {
  return p.status === "active" && p.roles.includes("Student");
}

/**
 * The grade group a person belongs in on `asOf`, or null: only an Active
 * student with a Graduation Year in range has one.
 */
export function gradeCopyOf(p: SheetPerson, asOf: IsoDate): GradeCopy | null {
  if (!activeStudent(p)) return null;
  const place = placement(p.student?.graduationYear ?? null, asOf);
  return place.kind === "placed" ? place.copy : null;
}

/**
 * An Active student the sheet does not place in a grade. They join no grade
 * group, and stay in whichever one they are already in: a blank or mistyped
 * cell says nothing about where they belong, so it changes nothing — which is
 * also why a whole column read wrong cannot empty the grade groups. A senior
 * still marked Active after graduation stays in @seniors until the sheet
 * makes them Alumni, and is then held like any graduate.
 */
export type UnplacedStudent = { personId: string; why: Unplaced };

export function unplacedStudents(
  people: readonly SheetPerson[],
  asOf: IsoDate
): UnplacedStudent[] {
  const out: UnplacedStudent[] = [];
  for (const p of people) {
    if (!activeStudent(p)) continue;
    const place = placement(p.student?.graduationYear ?? null, asOf);
    if (place.kind === "unplaced") {
      out.push({ personId: p.personId, why: place.why });
    }
  }
  return out.sort((a, b) => (a.personId < b.personId ? -1 : 1));
}

/** Whether a person is an Active student the sheet places in no grade. */
export function isUnplacedStudent(p: SheetPerson, asOf: IsoDate): boolean {
  return activeStudent(p) && gradeCopyOf(p, asOf) === null;
}

/** What an unplaced reason means, for a report. Never quotes the cell. */
export const UNPLACED_REASON: Record<Unplaced, string> = {
  blank: "no Graduation Year",
  past: "Graduation Year is already past, but still an Active Student",
  too_far: "Graduation Year is more than four years out",
};
