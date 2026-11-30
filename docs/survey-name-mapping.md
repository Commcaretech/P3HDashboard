# Survey name mapping

Survey responses identify the caregiver only by the initials they typed
plus a birth date, and members in this system have no names of their own.
So a survey row cannot link itself to a caregiver. Name mapping is how
staff teach the system which spelling belongs to which Member ID, so
future imports link automatically instead of every row waiting in Needs
Review.

## The mapping sheet

Download the template from **Surveys & Outcomes → Name Mapping**. It has
two sheets:

- **Mapping** — one row per spelling:
  - `Survey name / initials (as in survey)` — the name or initials exactly
    as they appear in the survey CSV, e.g. the "Initials of full name"
    column. Different spellings, misspellings and nicknames get their own
    rows, even if they point to the same Member ID.
  - `Member ID` — copied exactly from the Members sheet.
  - `Date of birth (DD/MM/YYYY) - optional` — a cross-check when staff
    have it. Leave it blank when unsure; a missing birth date never
    blocks a mapping.
  - `Notes (optional)` — for staff only; it is not saved.
- **How to use** — the same instructions, kept in the file.

The upload accepts the usual header spellings (for example `Initials`,
`Name`, `MemberID`, `DOB`) and reads the first sheet. Only the survey
name and Member ID columns are required.

## Preview and validation

Uploading a sheet first shows a preview — nothing is saved until staff
confirm. Every row is classified:

- **Ready to save** — a new verified mapping for that member.
- **Already saved** — the same spelling is already a verified mapping for
  the same member, or the row duplicates an earlier row in the sheet.
- **Conflict — not saved** — the same spelling points at two different
  members (in the sheet, or against a mapping already saved), or the
  sheet's birth date differs from the member record. Correct the sheet
  and upload again.
- **Unknown member** — the Member ID is not an active member in the
  chosen centre (including archived members and members in Trash).
- **Invalid** — the survey name or Member ID is missing, or the birth
  date is not a valid date.

Only ready rows are saved, in batches of 25. A failed batch keeps the
batches already saved and reports how far the upload got, so staff can
fix the sheet and re-upload — saved rows then appear as already saved.

## What auto-links, and what still needs manual review

At survey import, a row links automatically (Member ID confirmed,
match status Linked) only when **all** of these hold:

1. Its initials match a verified mapping for exactly one member in the
   import centre.
2. The birth dates agree, or the birth date is missing on either side.

Everything else stays unmatched in Needs Review for staff to link by
hand:

- No mapping for that spelling (misspellings, nicknames, first-time
  spellings).
- The spelling is mapped to two different members — the system never
  guesses between them.
- The birth dates disagree — a mapping never links to the wrong person
  because of a typo. The response carries a warning saying the initials
  matched but the birth date differed.

The import preview shows how many rows will link automatically, and the
import summary records the linked count.

## Manual review still teaches the system

Linking a survey by hand in Needs Review has a "Save these submitted
initials/name as a verified alias" option. Saving it creates the same
verified mapping as the sheet, so the next survey with that spelling
links automatically. Unlinking a survey revokes an alias that was saved
from that survey. Verified mappings are also listed per caregiver under
their survey records, where a manager can revoke one.
