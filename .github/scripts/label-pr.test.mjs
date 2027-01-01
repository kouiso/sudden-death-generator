// label-pr.cjs の単体試験（#61）。GitHub へは書かず、ラベル選択と失敗時の継続だけを確かめる。
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, test } from 'vitest';

const require = createRequire(import.meta.url);
const { branchLabels, fileLabels, labelPullRequest } = require('./label-pr.cjs');

describe('PRラベル選択', () => {
  test('ブランチ名からラベルを選ぶ', () => {
    expect(branchLabels('feature/x')).toEqual(['feature']);
    expect(branchLabels('feat/x')).toEqual(['feature']);
    expect(branchLabels('fix/x')).toEqual(['bugfix']);
    expect(branchLabels('bugfix/x')).toEqual(['bugfix']);
    expect(branchLabels('hotfix/x')).toEqual(['hotfix']);
    expect(branchLabels('chore/x')).toEqual(['chore']);
    expect(branchLabels('refactor/x')).toEqual(['chore']);
    expect(branchLabels('docs/x')).toEqual(['documentation']);
    expect(branchLabels('release/x')).toEqual(['release']);
    expect(branchLabels('devin/61-x')).toEqual([]);
  });

  test('ファイルの場所からラベルを選ぶ', () => {
    expect(fileLabels(['doc/text-checks.md'])).toEqual(['documentation']);
    expect(fileLabels(['README.md'])).toEqual(['documentation']);
    expect(fileLabels(['package.json'])).toEqual(['dependencies']);
    expect(fileLabels(['package-lock.json'])).toEqual(['dependencies']);
    expect(fileLabels(['.github/workflows/ci.yml'])).toEqual(['configuration']);
    expect(fileLabels(['vercel.json'])).toEqual(['configuration']);
    expect(fileLabels(['vite.config.ts'])).toEqual(['configuration']);
    expect(fileLabels(['src/app.tsx'])).toEqual([]);
  });
});

describe('PRラベル付け', () => {
  function harness({ labels = [], failLabel = null, action = 'opened', fork = false, timeline = [], failTimeline = false } = {}) {
    const added = [];
    const created = [];
    const warnings = [];
    const paginateCalls = [];
    let github;
    github = {
      paginate: async (fn, input) => {
        paginateCalls.push(input);
        if (fn === github.rest.issues.listEventsForTimeline) {
          if (failTimeline) throw new Error('timeline forbidden');
          return timeline;
        }
        return [{ filename: 'package.json' }];
      },
      rest: {
        pulls: { listFiles: () => {} },
        issues: {
          get: async () => ({ data: { labels: labels.map((name) => ({ name })) } }),
          getLabel: async ({ name }) => {
            if (name === 'dependencies') return { data: { name } };
            throw Object.assign(new Error('not found'), { status: 404 });
          },
          createLabel: async (input) => {
            created.push(input.name);
            if (input.name === failLabel) throw new Error('forbidden');
            return { data: {} };
          },
          addLabels: async ({ labels: input }) => {
            added.push(...input);
            return { data: {} };
          },
          listEventsForTimeline: () => {},
        },
      },
    };
    const context = {
      repo: { owner: 'kouiso', repo: 'sudden-death-generator' },
      payload: { action, pull_request: { number: 12, head: { ref: 'feat/x', repo: { fork } } } },
    };
    const core = { warning: (message) => warnings.push(message) };
    return { added, created, warnings, paginateCalls, github, context, core };
  }

  test('ブランチと依存ファイルのラベルを足し、既存ラベルは消さない', async () => {
    const h = harness({ labels: ['keep-me'] });
    const result = await labelPullRequest(h);
    expect(result.added).toEqual(['feature', 'dependencies']);
    expect(h.created).toEqual(['feature']);
    expect(h.added).toEqual(['feature', 'dependencies']);
  });

  test('すでに付いているラベルは足し直さない', async () => {
    const h = harness({ labels: ['feature', 'dependencies'] });
    const result = await labelPullRequest(h);
    expect(result).toEqual({ changed: false, labels: ['feature', 'dependencies'] });
    expect(h.added).toEqual([]);
  });


  test('fork pull requests stop before file and label writes', async () => {
    const h = harness({ fork: true });
    const result = await labelPullRequest(h);
    expect(result).toEqual({ skipped: 'forkのPRです' });
    expect(h.paginateCalls).toEqual([]);
    expect(h.added).toEqual([]);
  });

  test('synchronize does not re-add a label removed after the latest reopen', async () => {
    const h = harness({
      action: 'synchronize',
      timeline: [
        { event: 'labeled', label: { name: 'feature' } },
        { event: 'reopened' },
        { event: 'unlabeled', label: { name: 'feature' } },
      ],
    });
    const result = await labelPullRequest(h);
    expect(result.added).toEqual(['dependencies']);
    expect(h.added).toEqual(['dependencies']);
  });

  test('synchronize re-adds a label whose removal predates the latest reopen', async () => {
    const h = harness({
      action: 'synchronize',
      timeline: [
        { event: 'unlabeled', label: { name: 'feature' } },
        { event: 'closed' },
        { event: 'reopened' },
      ],
    });
    const result = await labelPullRequest(h);
    expect(result.added).toEqual(['feature', 'dependencies']);
    expect(h.added).toEqual(['feature', 'dependencies']);
  });

  test('synchronize does not add labels when the label timeline cannot be read', async () => {
    const h = harness({ action: 'synchronize', failTimeline: true });
    const result = await labelPullRequest(h);
    expect(result.added).toEqual([]);
    expect(result.failed).toEqual(['feature', 'dependencies']);
    expect(h.added).toEqual([]);
    expect(h.warnings).toEqual(['ラベル履歴の確認に失敗しました: timeline forbidden']);
  });

  test('1つのラベルが失敗しても後ろのラベルを続ける', async () => {
    const h = harness({ failLabel: 'feature' });
    const result = await labelPullRequest(h);
    expect(result.added).toEqual(['dependencies']);
    expect(result.failed).toEqual(['feature']);
    expect(h.added).toEqual(['dependencies']);
    expect(h.warnings).toEqual(['ラベル feature の付与に失敗しました: forbidden']);
  });
});

describe('PRラベル workflow の権限', () => {
  test('ラベル付けに要る最小権限だけを持つ', async () => {
    const workflow = readFileSync(new URL('../workflows/label-pr.yml', import.meta.url), 'utf8');
    expect(workflow).not.toMatch(/^\s+issues: write$/m);
    expect(workflow).toContain('pull-requests: write');
    expect(workflow).toContain('  pull_request:');
    expect(workflow).not.toMatch(/^\s+pull_request_target:/m);
    expect(workflow).toMatch(/actions\/checkout@[0-9a-f]{40} # v/);
    expect(workflow).toContain('ref: ${{ github.event.repository.default_branch }}');
    expect(workflow).toContain('persist-credentials: false');
    expect(workflow).toContain('sparse-checkout: |');
    expect(workflow).toContain('.github/scripts/label-pr.cjs');
    expect(workflow).not.toContain('github.event.pull_request.head.sha');
    expect(workflow).not.toContain('github.event.pull_request.head.ref');
  });
});
