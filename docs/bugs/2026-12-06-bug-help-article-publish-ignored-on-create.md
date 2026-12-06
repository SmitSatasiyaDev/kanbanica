# Bug: the Publish switch did nothing when an admin created a help article

## Symptom

In the admin help center, turning on "Published (visible to all users)" in the New article dialog and saving created an article marked Draft. The admin had to publish it again from the list.

## Where

- `POST /api/admin/support/help` (`app/api/admin/support/help/route.ts`).
- `createHelpArticle` in `lib/support/help-articles.ts`.

## Root cause

The page sent `isPublished` in the create request, as it did for an edit. The POST handler never read it, and `createHelpArticle` stored `isPublished: false` and no publish time for every new article. The edit route (`PATCH`) did read the field, so the switch worked when editing and was ignored when creating.
