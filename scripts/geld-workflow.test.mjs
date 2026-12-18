// Runs the Geld workflow's `trigger` script, as it stands in each workflow file, against stand-ins for GitHub and the
// bots' APIs: the script lives in YAML, where nothing else would notice a broken request until a reader's command failed.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const WORKFLOWS = ['.github/workflows/geld.yml', 'apps/action/examples/geld.yml'];

/** The trigger job's `script: |` block, dedented. */
function triggerScript(path) {
  const lines = readFileSync(new URL(`../${path}`, import.meta.url), 'utf8').split('\n');
  const start = lines.findIndex((line, index) => /^\s+script: \|\s*$/.test(line) && lines.slice(0, index).some((before) => /^ {2}trigger:/.test(before)));
  assert.ok(start >= 0, `${path} has a trigger script`);
  const body = [];
  let indent = null;
  for (const line of lines.slice(start + 1)) {
    if (line.trim() === '') {
      body.push('');
      continue;
    }
    const own = line.length - line.trimStart().length;
    indent ??= own;
    if (own < indent) break;
    body.push(line.slice(indent));
  }
  return body.join('\n');
}

const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;

/** Runs the script for `/geld run <bots>` with `answer(url, init)` standing in for every API it calls. */
async function run(path, bots, answer) {
  const calls = [];
  const reactions = [];
  const failures = [];
  const replies = [];
  const github = {
    rest: {
      reactions: { createForIssueComment: async ({ content }) => reactions.push(content) },
      repos: { getCollaboratorPermissionLevel: async () => ({ data: { permission: 'admin' } }) },
      issues: { createComment: async ({ issue_number, body }) => replies.push({ issue_number, body }) },
    },
  };
  const context = {
    repo: { owner: 'acme', repo: 'api' },
    serverUrl: 'https://github.com',
    payload: {
      comment: { id: 1, body: `/geld run ${bots}`, user: { login: 'maintainer', type: 'User' } },
      issue: { number: 42, pull_request: { html_url: 'https://github.com/acme/api/pull/42' } },
      repository: { default_branch: 'main' },
    },
  };
  const core = { info() {}, notice() {}, warning() {}, setFailed: (message) => failures.push(message) };
  const env = { GELD_GREPTILE_SECRET_NAME: 'GREPTILE_API_KEY', GREPTILE_KEY: 'greptile-key', GELD_TRIGGER_PERMISSION: 'write' };
  const fetch = async (url, init = {}) => {
    calls.push({ url, method: init.method ?? 'GET', authorization: init.headers?.Authorization, body: init.body === undefined ? undefined : JSON.parse(init.body) });
    const { status = 200, json = {} } = answer(url, init);
    return { ok: status >= 200 && status < 300, status, json: async () => json };
  };
  await new AsyncFunction('github', 'context', 'core', 'process', 'fetch', triggerScript(path))(github, context, core, { env }, fetch);
  return { calls, reactions, failures, replies };
}

for (const path of WORKFLOWS) {
  test(`${path}: Greptile is found by its address and asked for a posted review`, async () => {
    const { calls, reactions, failures, replies } = await run(path, 'greptile', (url) =>
      url.includes('/v1/repositories') ? { json: { items: [{ id: '104829', name: 'acme/api' }], nextCursor: null } } : { status: 201, json: { id: 'review-1', status: 'PENDING' } },
    );
    assert.equal(replies.length, 1);
    assert.equal(replies[0].issue_number, 42);
    assert.match(replies[0].body, /\| Greptile \| 🚀 Started \|/);
    assert.match(replies[0].body, /<span title='geld-run:\{"command":1,"by":"maintainer"/);
    assert.deepEqual(
      calls.map(({ url, method }) => `${method} ${url}`),
      ['GET https://api.greptile.com/v1/repositories?remoteUrl=github.com%2Facme%2Fapi', 'POST https://api.greptile.com/v1/code-reviews'],
    );
    assert.ok(calls.every((call) => call.authorization === 'Bearer greptile-key'));
    assert.deepEqual(calls[1].body, { repositoryId: '104829', changeType: 'MERGE_REQUEST', mergeRequestKey: '42', post: true });
    assert.deepEqual(reactions, ['rocket']);
    assert.deepEqual(failures, []);
  });

  test(`${path}: a repository Greptile does not know asks for nothing and says where to add it`, async () => {
    const { calls, reactions, failures } = await run(path, 'greptile', () => ({ json: { items: [], nextCursor: null } }));
    assert.equal(calls.length, 1);
    assert.deepEqual(reactions, ['-1']);
    assert.match(failures.join('\n'), /^greptile: Greptile has no repository at github\.com\/acme\/api: add it in Greptile first$/);
  });

  test(`${path}: Greptile's refusal is reported in its own words`, async () => {
    const { reactions, failures, replies } = await run(path, 'greptile', (url) =>
      url.includes('/v1/repositories') ? { json: { items: [{ id: '104829' }], nextCursor: null } } : { status: 403, json: { title: 'Reviews not enabled', detail: 'Merge request reviews are not enabled for this repository.' } },
    );
    assert.match(replies[0].body, /\| Greptile \| 🚫 Not started · Greptile answered 403: Merge request reviews are not enabled for this repository\. \|/);
    assert.deepEqual(reactions, ['-1']);
    assert.deepEqual(failures, ['greptile: Greptile answered 403: Merge request reviews are not enabled for this repository.']);
  });
}
