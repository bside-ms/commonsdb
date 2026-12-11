# Task drafts

Status: **built** (prototype 2026-10 alignment). Decided 2026-12-11.

Admins can save a task before it's ready. A draft is invisible to
members and guests, and visible to **everyone who may manage tasks**,
whoever started it. Since "Admins see everything" (ROADMAP, slice 2;
`tasks/policy.ts`) that is every admin and superadmin. There are no
private drafts and no per-draft owner rights.

## Data

```
task.published_at timestamptz null default now()   -- null = draft
```

- Migration `0018_task_drafts`: existing tasks get
  `published_at = created_at`.
- The default is `now()`, so every insert that doesn't ask for a draft is
  published: series occurrences, suggestions turned into tasks, seeds,
  tests. Only `createTask(…, { draft: true })`, `duplicateTask` and
  `unpublishTask` produce drafts.
- A timestamp, not a boolean: it says "online since", for later
  notifications ("new task", `notifyNewTasks`).
- `created_by` and `updated_at` already exist: the list shows who started
  a draft and when it was last edited.

## Who sees what

One rule in core, `liveTask` (`packages/core/src/tasks/drafts.ts`): not
deleted **and** published. Every reader that serves members or guests
uses it instead of a bare `deleted_at is null`:

| Reader                               | Draft                          |
| ------------------------------------ | ------------------------------ |
| Member task list, task page          | hidden (`task_not_found`)      |
| Free-place count (start page)        | not counted                    |
| "Weitere Termine" of a series        | hidden                         |
| Own shifts                           | hidden                         |
| Taking a shift                       | refused (`shift_not_open`)     |
| Aktion page (members)                | hidden                         |
| Aktion page (admins)                 | listed with an "Entwurf" badge |
| Recording guest work                 | refused (`task_not_found`)     |
| Task photo at `/media`               | admins only until published    |
| Admin list, edit page, confirmations | visible                        |

Nobody can be on a draft, so task chats (shift holders) and the ledger
never meet one.

**Rule for new code:** a query that members or guests can reach filters
with `liveTask`. Admin readers keep `isNull(task.deletedAt)`.
`drafts.test.ts` checks each reader above.

## What a draft may leave out

The database rules stay as they are: title, date and at least one shift
are required for drafts too (`NOT NULL` columns, `task_shift` rows; the
form starts with a date and a shift anyway). Core relaxes only the
categories: `TaskDraftInput` is `TaskInput` with `categoryIds` allowed
empty.

"Fehlt noch" (`draftGaps`) returns codes:

| Code                       | Label (de)   | Blocks publishing |
| -------------------------- | ------------ | ----------------- |
| `task_category_required`   | Kategorie    | yes               |
| `task_date_past`           | Neues Datum  | yes               |
| `task_place_missing`       | Ort          | no, a hint        |
| `task_description_missing` | Beschreibung | no, a hint        |

The prototype also allows a draft without a title. We don't: it would
need a nullable title and "Ohne Titel" everywhere.

## Actions

All in core, admins only (`assertManagesTask`):

- **Save as draft**: `createTask(db, actor, input, { draft: true })`.
- **Edit**: `updateTask` keeps a draft a draft (draft rules) and a
  published task published (full rules).
- **Publish**: `publishTask`. Blocking gaps come back as field errors
  (`categoryIds`, `startsOn`), so the form shows them. Publishing a
  published task changes nothing.
- **Back to drafts**: `unpublishTask`. Only while every shift is open
  (`task_unpublish_taken`) and not for series occurrences
  (`task_unpublish_series`); shifts are locked while checking.
  `canUnpublish` is the same rule for the UI.
- **Duplicate**: the copy is a draft. Usually its date changes next, and
  nothing goes online twice by accident.
- **Stale drafts**: a draft whose date has passed stays in "Entwürfe"
  (state `draft`, never `expired`) with "Neues Datum" under "Fehlt
  noch". No automatic cleanup.
- **Delete** is the usual soft delete; deleted drafts show in "Gelöscht"
  with their badge.

`adminTaskState` returns `draft` first, before every other state, so
drafts never count as open or expired, and the waiting banner and nav
badges ignore them.

## UI

- **Task form** (new): "Anlegen" (published) and "Als Entwurf speichern".
  Editing a draft: "Veröffentlichen" (saves, then publishes) and
  "Entwurf speichern". Editing a published task: "Speichern". The
  buttons post `intent`; works without JS.
- **Admin list**: tab "Entwürfe" first. Columns as in the prototype:
  draft (with "Angelegt von"), last edited, "Fehlt noch" (blocking gaps
  highlighted), planned date; actions Bearbeiten, Veröffentlichen,
  Löschen. "Veröffentlichen" with a blocking gap opens the draft.
- **"Meine Bereiche"** leaves drafts in: they belong to the whole team.
- **Edit page**: "Entwurf" badge, the "Fehlt noch" box; for published
  one-off tasks nobody is on yet, "Zurück zu den Entwürfen".
- Converting a suggestion has no draft button: it publishes.

## Known limits

- A member taking a shift at the very moment an admin withdraws the task
  is not fully excluded: `takeShift` checks `liveTask` in a subquery,
  which Postgres may evaluate on the old row. Result in that rare case: a
  draft with a taken shift. The admin sees it and can release the shift.
- Series have no drafts. Their occurrences are always published.
