# Bug: `/dashboard` showed every signed-in user the subjects of the instance's newest emails

## Symptom

Any signed-in user who opened `/dashboard` saw a "Recent Email Outbox" card. It listed the subject, status and time of the five newest rows of the instance-wide email outbox, whoever the email was for. Subjects such as "Your ticket TKT-0007 has been received" or "Your workspace has been deleted" showed that other people on the instance had received them.

## Where

`app/dashboard/page.tsx`. The page is a leftover template page. It calls `requireSession()` only, so it is open to every signed-in user, and its query was `db.select().from(emailOutbox).orderBy(desc(emailOutbox.createdAt)).limit(5)` with no filter on the recipient.

## Root cause

The page is a leftover from the starter template, which assumes one signed-in person. It requires a session and nothing more, and the outbox query has no recipient filter. The card beside it, the viewer's own audit entries, filters by `actorId`; the outbox card had no such filter.
