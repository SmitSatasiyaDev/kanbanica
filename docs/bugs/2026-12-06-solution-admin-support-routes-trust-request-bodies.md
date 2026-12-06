# Solution: one validator for help articles and a JSON guard for the ticket routes

## What changed

- `validateHelpArticleInput(input, "create" | "update")` (`lib/support/help-article-input.ts`) is used by both the create and the edit route. `title`, `category` and `slug` must be non-blank strings, `body` must be a non-blank string or a JSON object or array, and `isPublished` must be a boolean. Create requires a title, a category and a body, and a blank slug means "make one". Update takes any subset, refuses an empty change (400 "Nothing to update") and drops unknown keys. Limits: title 200, slug 100, category 100, body 100,000 characters (a JSON body counts by its serialized length). Every failure is 400 `{ error }`.
- `readJsonObject` (`lib/support/read-json-object.ts`) answers 400 "Invalid JSON", or 400 "Body must be a JSON object" for null, a string, a number or an array. The help routes and the admin messages, status and assign routes use it.
- Ticket replies need a non-blank string `body` of at most 10,000 characters, and `isInternalNote` must be a boolean when present. `status` must be one of the three values. `assign` needs a string `adminId` that is an existing, active admin; otherwise 400 "adminId must be an existing admin".
- A title with no ASCII letters or digits gets the slug `article-<id>`. A unique-index violation on create or update (SQLSTATE 23505, also when the driver wraps it in `cause`) returns 409 "Slug already in use".
- The help center dialog sends a text that is valid JSON for an object or array as that value, and everything else as a string (`components/orbit/support/article-body.ts`), so editing an article that has an object body keeps it an object.

## Files touched

- `lib/support/help-article-input.ts`, `lib/support/read-json-object.ts`, `lib/support/help-articles.ts`
- `app/api/admin/support/help/route.ts`, `app/api/admin/support/help/[id]/route.ts`
- `app/api/admin/tickets/[id]/messages/route.ts`, `.../status/route.ts`, `.../assign/route.ts`
- `components/orbit/support/article-body.ts`
- Tests next to each file, including `lib/support/help-article-input.test.ts` and one route test per route above

## Why it works

Create and edit now share one rule set, so they cannot drift apart again, and every route reads its body through one guard. A help article body is stored as given, so a future reader of these articles must render it as text or sanitize it.
