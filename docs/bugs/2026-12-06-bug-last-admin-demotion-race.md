# Bug: two admins acting on each other at the same moment could leave the instance with no admin

## Symptom

With exactly two live admins, A and B, A demoted (or banned, or deleted) B while B did the same to A. Both requests passed their admin check and both writes ran. The instance was left with no admin. Orbit was then unreachable, and the only way back was `pnpm create:admin` or `pnpm make:admin` on the server.

An action on a user id that does not exist also wrote an audit entry for a change that never happened.

## Where

`setUserRoleAction`, `toggleUserBanAction` and `deleteUserAction` in `app/actions/orbit-users.ts`.

## Root cause

The only protection was that an admin cannot demote, ban or delete themselves. That keeps one admin alive only while nobody else acts at the same time. `requireAdmin()` runs before the write and takes no lock, so two requests each saw a live admin at the start and neither saw the other's change. The actions also never checked that the target exists, and a role change was a bare `UPDATE` outside any transaction.
