# Bug: a GitHub webhook moves and notifies cards in an archived list or project

## Symptom

A pull request that named a card key moved the card, wrote the status activity row and sent the status notification even when the card sat in an archived list or in an archived project. A person editing the same card on the web is refused there, so the webhook was the one writer that changed archived work.

## Where

`findCards` and `moveCard` in `lib/services/git-effects-service.ts`.

## Root cause

`findCards` read the card's own `isArchived` flag but not the archive flags of its list or its project, and `moveCard` only refused a card whose own flag was set. Archiving a list or a project does not set the flag on each card in it, so the cards in an archived container passed the check and moved.
