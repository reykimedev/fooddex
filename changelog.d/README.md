# Changelog fragments

Every pull request that changes what users see adds **one new file** here, instead of editing a
shared changelog. Two pull requests then never touch the same lines. `mason bump` collects the
fragments into the release notes and deletes them.

- Name: `<short-name>.<type>.md`, for example `list-amounts.added.md`. Pick a name no other open
  pull request uses (the branch topic works).
- Type: `added`, `changed`, `fixed`, `removed`, `deprecated` or `security`.
- Text: one or two sentences for a user, in English, about what they can do now. No issue or PR
  numbers, no file names.
- Never edit or delete another pull request's fragment. To correct one, add your own.

CI (`changelog` job, `scripts/check-changelog.sh`) fails when a pull request changes `mobile/`,
`packages/core/src/` or `backend/fooddex/` without adding a fragment. Pull requests titled `chore`,
`ci`, `docs`, `test`, `refactor`, `build`, `style` or `revert` are exempt.
