# Solution: validate the normalized output of `parseSafePath`

## What changed

`parseSafePath` in `lib/return-path.ts` still checks the raw input, and now checks the value it is about to return with the same rules. The output must be at most 2048 characters, must start with `/`, and its second character must be neither `/` nor `\`. Otherwise the function returns `null`.

## Files touched

- `lib/return-path.ts`
- `lib/return-path.test.ts`: the five payloads above give `null` from both `parseSafePath` and `safeReturnPath`, `"a ".repeat(600)` is refused because it grows past the limit when its spaces become `%20`, and `"a ".repeat(300)` is kept
- `lib/profile-name.test.ts`: the same payloads through `safeNextPath` give `/post-auth`
- `app/post-auth/post-auth-next.test.ts`: `next=/..//evil.com` and `next=/%2e%2e//evil.com` end on the workspace landing, not on a redirect to `//evil.com`

## Why it works

The dangerous string only exists after parsing, so that is where it is checked. A value that stays a single-slash path after normalization is the only kind that is returned, and a path such as `/%2F%2Fevil.com`, which the parser does not decode, correctly stays a path on this site.
