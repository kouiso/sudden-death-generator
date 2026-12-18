// assign-pr-author.cjs の単体試験（#61）。GitHub へは書かず、分岐だけを確かめる。
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, test } from 'vitest';

const require = createRequire(import.meta.url);
const { assignPullRequestAuthor } = require('./assign-pr-author.cjs');

function contextFor(pr, action = 'opened') {
  return {
    repo: { owner: 'kouiso', repo: 'sudden-death-generator' },
    payload: { action, pull_request: { number: 12, ...pr } },
  };
}

function githubFor(assignees = [], { timeline = [], failTimeline = false } = {}) {
  const calls = [];
  const github = {
    paginate: async () => {
      if (failTimeline) throw new Error('timeline forbidden');
      return timeline;
    },
    rest: {
      issues: {
        get: async () => ({ data: { assignees: assignees.map((login) => ({ login })) } }),
        addAssignees: (input) => calls.push(input),
        listEventsForTimeline: () => {},
      },
    },
  };
  return { calls, github };
}

describe('PR作成者の担当者設定', () => {
  test('PRを作った人を担当者にする', async () => {
    const { calls, github } = githubFor();
    const result = await assignPullRequestAuthor({
      github,
      core: { warning: () => {} },
      context: contextFor({ user: { login: 'kouiso', type: 'User' } }),
    });
    expect(result).toEqual({ changed: true, assignee: 'kouiso' });
    expect(calls).toEqual([
      { owner: 'kouiso', repo: 'sudden-death-generator', issue_number: 12, assignees: ['kouiso'] },
    ]);
  });

  test('すでに担当者なら何もしない', async () => {
    const { calls, github } = githubFor(['kouiso']);
    const result = await assignPullRequestAuthor({
      github,
      core: { warning: () => {} },
      context: contextFor({ user: { login: 'kouiso', type: 'User' } }),
    });
    expect(result).toEqual({ changed: false, assignee: 'kouiso' });
    expect(calls).toEqual([]);
  });

  test('botのPRは対象にしない', async () => {
    const { calls, github } = githubFor();
    const result = await assignPullRequestAuthor({
      github,
      core: { warning: () => {} },
      context: contextFor({ user: { login: 'devin-ai-integration[bot]', type: 'Bot' } }),
    });
    expect(result).toEqual({ skipped: 'botのPRです' });
    expect(calls).toEqual([]);
  });

  test('担当者の事前確認に失敗しても例外で止めない', async () => {
    const warnings = [];
    const github = {
      rest: {
        issues: {
          get: async () => {
            throw new Error('rate limited');
          },
          addAssignees: async () => {
            throw new Error('呼ばれないこと');
          },
        },
      },
    };
    const result = await assignPullRequestAuthor({
      github,
      core: { warning: (message) => warnings.push(message) },
      context: contextFor({ user: { login: 'kouiso', type: 'User' } }),
    });
    expect(result).toEqual({ changed: false, assignee: 'kouiso', failed: true });
    expect(warnings).toEqual(['PR作成者の担当者確認に失敗しました: rate limited']);
  });


  test('fork pull requests stop before the assignee APIs', async () => {
    const { calls, github } = githubFor();
    const result = await assignPullRequestAuthor({
      github,
      core: { warning: () => {} },
      context: contextFor({ user: { login: 'kouiso', type: 'User' }, head: { repo: { fork: true } } }),
    });
    expect(result).toEqual({ skipped: 'forkのPRです' });
    expect(calls).toEqual([]);
  });

  test('synchronize does not reassign after a manual unassignment', async () => {
    const { calls, github } = githubFor([], {
      timeline: [
        { event: 'assigned', assignee: { login: 'kouiso' } },
        { event: 'unassigned', assignee: { login: 'kouiso' } },
      ],
    });
    const result = await assignPullRequestAuthor({
      github,
      core: { warning: () => {} },
      context: contextFor({ user: { login: 'kouiso', type: 'User' }, head: { repo: { fork: false } } }, 'synchronize'),
    });
    expect(result).toEqual({ skipped: '作成者は手で担当から外されています' });
    expect(calls).toEqual([]);
  });

  test('synchronize reassigns when the unassignment predates the latest reopen', async () => {
    const { calls, github } = githubFor([], {
      timeline: [
        { event: 'unassigned', assignee: { login: 'kouiso' } },
        { event: 'closed' },
        { event: 'reopened' },
      ],
    });
    const result = await assignPullRequestAuthor({
      github,
      core: { warning: () => {} },
      context: contextFor({ user: { login: 'kouiso', type: 'User' }, head: { repo: { fork: false } } }, 'synchronize'),
    });
    expect(result).toEqual({ changed: true, assignee: 'kouiso' });
    expect(calls).toHaveLength(1);
  });

  test('synchronize does not reassign when the assignment timeline cannot be read', async () => {
    const warnings = [];
    const { calls, github } = githubFor([], { failTimeline: true });
    const result = await assignPullRequestAuthor({
      github,
      core: { warning: (message) => warnings.push(message) },
      context: contextFor({ user: { login: 'kouiso', type: 'User' }, head: { repo: { fork: false } } }, 'synchronize'),
    });
    expect(result).toEqual({ skipped: '担当者履歴を確認できません', failed: true });
    expect(calls).toEqual([]);
    expect(warnings).toEqual(['担当者履歴の確認に失敗しました: timeline forbidden']);
  });

  test('担当者設定に失敗しても例外で止めない', async () => {
    const warnings = [];
    const github = {
      rest: {
        issues: {
          get: async () => ({ data: { assignees: [] } }),
          addAssignees: async () => {
            throw new Error('forbidden');
          },
        },
      },
    };
    const result = await assignPullRequestAuthor({
      github,
      core: { warning: (message) => warnings.push(message) },
      context: contextFor({ user: { login: 'kouiso', type: 'User' } }),
    });
    expect(result).toEqual({ changed: false, assignee: 'kouiso', failed: true });
    expect(warnings).toEqual(['PR作成者の担当者設定に失敗しました: forbidden']);
  });
});

describe('担当者設定 workflow の権限', () => {
  test('pull_request で起動し、PR 担当者に要る最小権限を持つ', () => {
    const workflow = readFileSync(new URL('../workflows/assign-pr-author.yml', import.meta.url), 'utf8');
    expect(workflow).toContain('  pull_request:');
    expect(workflow).not.toMatch(/^\s+pull_request_target:/m);
    expect(workflow).toContain('types: [opened, reopened, synchronize]');
    expect(workflow).toContain('pull-requests: write');
    expect(workflow).not.toMatch(/^\s+issues: write$/m);
  });
});
