# @geld/action

GitHub Action that maintains **one** Geld review-summary comment on a pull request.

It reads review threads, issue comments, reviews and checks through the GitHub API, clusters them with `@geld/review`, and upserts a markdown comment. The structured payload the extension reads rides in the `title` of an empty `<span title='geld:…'>` in the comment's footer: GitHub strips HTML comments from the rendered page but keeps that attribute, and an empty span shows nothing, so readers without the extension see only the summary. (Older summaries carried a fenced `geld` code block. The extension still reads those, and the Action no longer writes them.)

## Safety

- Pull request changes reach the summary through a relay: [`examples/geld-events.yml`](examples/geld-events.yml) runs on `pull_request` with no secrets and a read-only token, and its completion starts the summary job (`workflow_run`) from the default branch with the base repository's token, so fork pull requests update too, with nothing to set up. GitHub blocks `pull_request_target` in public repositories by default since December 2, 2026, so the summary no longer uses it.
- For a fork's pull request GitHub's `workflow_run` names no pull request; the example's `pull` job finds it from GitHub's own record of the run (its head repository, branch and commit), never from anything the relay workflow writes, since a pull request can change that workflow in its branch. Every summary run for one pull request then shares one concurrency group, so a slower run never overwrites a newer one. Without `pull-number` the action finds it the same way.
- **Never check out the pull request head.** This action only calls the API.
- Editing its own comment fires `issue_comment.edited`; that loop is skipped. A human ticking a task-list checkbox is a different actor and is applied as `done-manual`.

## Install

Copy [`examples/geld.yml`](examples/geld.yml) to `.github/workflows/geld.yml` and [`examples/geld-events.yml`](examples/geld-events.yml) to `.github/workflows/geld-events.yml` in the repository that should get summaries. Nothing else to set up: no Actions policy, no settings.

### Upgrading an existing setup

Since December 2, 2026 GitHub blocks `pull_request_target` in public repositories, so an older `geld.yml` stopped updating its summary when a pull request was opened or pushed to. Three changes bring it up to date, and your own values (the `env:` block's secret names and permission, the `with:` inputs) stay as they are:

1. In `geld.yml`, replace the `on:` block with the example's: `workflow_run` on `Geld events`, then `issue_comment` and `check_run` as before.
2. In `geld.yml`, add the example's `pull` job above `summary`, and in `summary` replace its `if:` and `concurrency:` with the example's, add `needs: pull`, and add `pull-number: ${{ needs.pull.outputs.number }}` to its `with:`.
3. Add [`examples/geld-events.yml`](examples/geld-events.yml) as `.github/workflows/geld-events.yml`, unchanged. It has no settings of its own.

```yaml
- uses: brandonmcconnell/geld/apps/action@main
  with:
    github-token: ${{ secrets.GITHUB_TOKEN }}
    # optional:
    # ai-key: ${{ secrets.GELD_AI_KEY }}
    # model: gpt-4.1-mini
```

`@main` runs whatever is on `main` at the time. To change versions only when you choose, pin the `uses:` line to a commit SHA (`brandonmcconnell/geld/apps/action@<sha>`).

## Optional AI (bring your own key)

No request is made unless `ai-key` and `model` are both set. `ai-base-url` defaults to the Vercel AI Gateway (`https://ai-gateway.vercel.sh`; model ids look like `openai/gpt-4.1-mini`); any OpenAI-compatible origin works.

With AI on, the Action consolidates **bot-only** findings (people's comments keep their words): one title per concern, merged context when several bots report the same thing, an optional fix (`suggested-fixes`: `all`, `bots` — the default, only a bot's own ```suggestion block —, `ai`, `off`), and a TL;DR at the top of the comment. Work is incremental: items whose sources did not change since the last comment keep their wording, an item that gained a source is re-asked with the previous wording as baseline, and the TL;DR is rewritten only when the set of open items changed.

## Start review bots by API

The example workflow has a second job, `trigger`, that starts review bots through their own APIs when someone with write access comments `/geld run greptile` (or `bugbot`, `devin`, several separated by spaces). It helps when a bot is not picking up its own tag comment, since the bot never has to read the comment.

No bot is started by API until you set it up: until then it keeps its usual tag comment. Store the bot's key as a repository secret (Settings > Secrets and variables > Actions), then put that secret's **name** in the workflow's `env` block:

| Bot | Workflow setting | Where the key comes from |
|---|---|---|
| `greptile` | `GELD_GREPTILE_SECRET_NAME` | Greptile, Settings > Organization > API Keys. Finds the repository with `GET /v1/repositories` and starts a posted review with `POST /v1/code-reviews` on `api.greptile.com`. |
| `bugbot` | `GELD_BUGBOT_SECRET_NAME` | Cursor Dashboard > API Keys, admin scope (Cursor Enterprise). Calls `POST api.cursor.com/bugbot/review`. |
| `devin` | `GELD_DEVIN_SECRET_NAME` (and `GELD_DEVIN_ORG_ID` for an enterprise-wide key) | A Devin service user with `UseReviewManual`. Its organization is read from the key (`GET /v3/self`); an enterprise-wide key spans several, so name the organization id (not a secret). Calls `POST api.devin.ai/v3/organizations/{org}/pr-reviews`. |

```yaml
env:
  GELD_GREPTILE_SECRET_NAME: GREPTILE_API_KEY # the name of your secret, never the key
```

- **Names only:** a value that isn't shaped like a secret's name as GitHub lists it (capital letters, digits, underscores) is refused with a 👎, without being repeated anywhere: it is most likely a key pasted into a committed file. Remove it from the workflow and rotate that key.

- **Who can trigger:** secrets are available to every comment's run, so the job checks the commenter's permission first and refuses anyone without write access, and comments from bot accounts. Set `GELD_TRIGGER_PERMISSION: admin` to allow only repository admins: on a personal repository that is its owner alone, since collaborators there get write access at most. Anything other than `write` or `admin` refuses every request. A writer who clicks Rerun in the extension on such a repository gets a 👎 and the bot shows "no response".
- **Whose key it is:** every bot acts for the organization or team the key belongs to, not for the person who commented: none of the three APIs takes a requester. Who asked is on GitHub, in the comment and in the run's log (`review queued for <login>`). Use an organization's key, not a personal one: a Devin personal access token acts as the person who made it, and a Cursor API key belongs to the team.
- **GitHub Enterprise Server:** Greptile is sent the server's address (`remoteUrl`) so it finds the repository there. Bugbot and Devin take the pull request's own link.
- **Parallel:** the `trigger` job has no concurrency group, so every command runs, alongside the others and the summary. The `summary` job keeps its own group, which cancels older summary runs so only the newest rewrites the comment.
- **Result:** a 🚀 reaction on the comment when every bot was queued, 👎 otherwise, with the reason in the run's log. A queued review still runs on the bot's side and posts as usual.
- **Status reply:** one reaction cannot say which of several bots started, so the job also posts one reply with a row per bot (🚀 Started, or 🚫 Not started and why). The `summary` job then keeps that reply's rows up to date as each bot reports (⏳ Running, ✅ Clean, ⚠️ Findings, ✅ Resolved, ❌ Failed, ⏭️ Skipped, ❔ No word), editing the same comment, and a row stays as it is once it says how the run went or the bot is asked again. The extension reads which bots started from the reply and folds it out of the digest, since the bots' pills say the same.

  | Bot | Status |
  | --- | --- |
  | Greptile | ⚠️ Findings · 2 findings |
  | Bugbot | 🚫 Not started · set GELD_BUGBOT_SECRET_NAME in the workflow to the name of the secret holding its key |
- **From the extension:** on a repository whose Geld workflow names a secret for a bot, Rerun and Request a review post `/geld run <bot>` for that bot instead of its tag comment, with no setting to turn on: the workflow file is the switch, per repository. Bots with no secret named keep their usual tag comment. The extension reads the workflow file for the names, never the keys. The digest reads the workflow's 🚀 as the bot taking the run and its 👎 as no run.

Repositories that copied an earlier version of `examples/geld.yml` need to copy it again to get this job: `uses: …@main` updates the Action's code, not the workflow file.

`dist/index.js` is a committed esbuild bundle (GitHub Actions require built JavaScript). Rebuild with `pnpm --filter @geld/action build`.
