// assign-pr-author.cjs の単体試験（#61）。GitHub へは書かず、分岐だけを確かめる。
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, test } from 'vitest';

const require = createRequire(import.meta.url);
const { assignPullRequestAuthor } = require('./assign-pr-author.cjs');

function contextFor(pr) {
  return {
    repo: { owner: 'kouiso', repo: 'sudden-death-generator' },
    payload: { pull_request: { number: 12, ...pr } },
  };
}

function githubFor(assignees = []) {
  const calls = [];
  return {
    calls,
    github: {
      rest: {
        issues: {
          get: async () => ({ data: { assignees: assignees.map((login) => ({ login })) } }),
          addAssignees: (input) => calls.push(input),
        },
      },
    },
  };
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
  test('issue 担当者の REST API に要る issues: write だけを持つ', () => {
    const workflow = readFileSync(new URL('../workflows/assign-pr-author.yml', import.meta.url), 'utf8');
    expect(workflow).toContain('issues: write');
    expect(workflow).not.toContain('pull-requests: write');
  });
});
