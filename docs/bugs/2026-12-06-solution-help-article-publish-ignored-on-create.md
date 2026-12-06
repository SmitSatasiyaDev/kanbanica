# Solution: the create route reads `isPublished`

## What changed

- `POST /api/admin/support/help` reads `isPublished`. A missing value makes a draft, a boolean is passed on, and anything else (a string, a number, `null`, an object) is refused with 400 `{ error: "isPublished must be true or false" }`.
- `createHelpArticle` takes `isPublished` (default `false`) and stores `publishedAt` as the creation time when the article is published, `null` otherwise. That matches what `updateHelpArticle` does when it publishes.
- The Orbit help center (`components/orbit/support/orbit-help-center.tsx`) sends one request for a new article and no follow-up publish call.

The create and edit routes now share one validator (see the admin support routes pair), which is where `isPublished` is checked.

## Files touched

- `app/api/admin/support/help/route.ts`
- `app/api/admin/support/help/route.test.ts`: a non-admin gets 403, `isPublished: true` is passed through, a missing or `false` value gives a draft, non-booleans give 400
- `lib/support/help-articles.ts`
- `lib/support/help-article-input.ts` and `lib/support/read-json-object.ts`: the shared validator and body reader that now guard the create route (with `lib/support/help-article-input.test.ts`)
- `lib/support/help-articles.test.ts`: a published article gets a publish time, a draft does not
- `components/orbit/support/orbit-help-center.tsx`

## Why it works

The route and the helper now honor the field the page already sent, so the result matches what the switch shows. The strict type check means a malformed request fails loudly instead of quietly creating a draft.
