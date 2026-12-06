# Bug: the admin ticket and help article routes did not validate what they were sent

## Symptom

- A help article edit (`PATCH /api/admin/support/help/[id]`) copied the allowed keys without checking them, so `isPublished: "true"`, `title: ""` and `body: null` reached the database. No field had a length limit.
- The admin ticket routes called `req.json()` with no guard, so a body that was not valid JSON gave a 500. A reply with a numeric `body` threw on `.trim()`. `isInternalNote` took any value. Assigning a ticket (`PATCH .../assign`) accepted any string as `adminId`, even one that was not an admin.
- A help article whose title had no ASCII letters or digits got an empty slug, and a duplicate slug surfaced as a database error.

## Where

`app/api/admin/support/help/route.ts`, `app/api/admin/support/help/[id]/route.ts`, and `app/api/admin/tickets/[id]/messages`, `status` and `assign` routes.

## Root cause

Each route validated a little in its own way, and the edit route not at all. The only filter on the PATCH was a list of key names. Request bodies were read as `any`, so the type of a value was never checked before use.
