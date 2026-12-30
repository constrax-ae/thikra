# How to take the family agent: five steps, nothing is overwritten

The branch `family-agent-nightly` (https://github.com/naser-blip/thikra) is built on your main (it shares the history up to `6a6eec1`),
so Git can bring it in without conflicts as long as your main has not moved. It contains everything: the earlier ten fixes, the
family agent, and the nightly review. Nothing in it needs to be copied by hand.

Do it on a new branch, so your main stays exactly as it is until you are happy.

```bash
# 1. A new branch from your main. Stop here if Git says the tree is not clean.
git status --short
git checkout main && git pull
git checkout -b family-agent

# 2. Bring the branch in. --ff-only refuses instead of guessing: if it refuses, your main has moved; see "If step 2 refuses".
git fetch https://github.com/naser-blip/thikra.git family-agent-nightly
git merge --ff-only FETCH_HEAD

# 3. Check it, in this order. Each must pass before the next.
pnpm install --frozen-lockfile
pnpm typecheck
env -u THIKRA_ADMIN_PHONES -u THIKRA_FRAME_ANCESTORS -u THIKRA_TRUST_PROXY pnpm test      # expect 0 fail; 4 todo are normal
pnpm build
```

4. **Back up the database before the first start.** The new version adds columns and tables by itself on start (on main: migrations 0053 to 0055; they only add, they never delete). Take a backup first (the app's own daily backup is enough: check that a fresh one exists).
5. **Switch on, one circle at a time.** Nothing changes for any circle until a manager sets it. Every circle stays in the old way of
   working (`agentMode: "live"`). To try the nightly way on one test circle, send `PATCH /api/circles/:id` with
   `{"agentMode":"nightly","timezone":"Asia/Dubai"}` as that circle's manager.

## Switching the language model on (only when you decide to)

Nothing here sends any chat to a model by itself. A model reads a night's chat only when **both** are set on the server:
`THIKRA_AI_PROVIDER` with its key and `THIKRA_AI_MODEL` (as for the story book), **and** `THIKRA_AI_REVIEW=on`.
Before turning it on for a real family, run `pnpm tsx scripts/review-gold.ts` and read the result (nine cases, nine model calls).
`THIKRA_REVIEW_MONTH_TOKENS` limits each circle's month (default 400000).

## If step 2 refuses

Your main has moved since `6a6eec1`. Do not force anything. Use a normal merge on the same new branch, and read the conflicts one by one:

```bash
git merge FETCH_HEAD
```

If it goes wrong, undo everything and nothing is lost:

```bash
git merge --abort
```

## To go back

```bash
git checkout main
git branch -D family-agent
```

The database additions are harmless to leave in place; the old code ignores them.

## Your own agent on the Family circle

Take your own agent code out only after step 3 passes, in a separate commit, so it is easy to put back.
