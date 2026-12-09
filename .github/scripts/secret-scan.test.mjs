// secret-scan workflow の静的試験（#61）。公開リポなので、権限と pull_request_target を使わない形を固定する。
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';

const workflow = readFileSync(new URL('../workflows/secret-scan.yml', import.meta.url), 'utf8');

describe('コードの秘密検査 workflow', () => {
  test('PR と main への push だけで動く', () => {
    expect(workflow).toMatch(/on:\n  push:\n    branches: \[main\]\n  pull_request:/);
    expect(workflow).not.toContain('pull_request_target');
    expect(workflow).not.toContain('issue_comment');
    expect(workflow).not.toContain('pull_request_review_comment');
  });

  test('コードを読むだけの最小権限にする', () => {
    const permissions = workflow.match(/permissions:\n((?: {2}[^\n]+\n)+)/);
    expect(permissions).not.toBeNull();
    expect(permissions[1]).toContain('contents: read');
    expect(permissions[1]).toContain('pull-requests: read');
    expect(permissions[1]).not.toContain('write');
  });

  test('使う action を固定し、差分判定に必要な履歴を取る', () => {
    expect(workflow).toMatch(/actions\/checkout@[0-9a-f]{40} # v/);
    expect(workflow).toContain('fetch-depth: 0');
    expect(workflow).toContain('persist-credentials: false');
    expect(workflow).toMatch(/gitleaks\/gitleaks-action@[0-9a-f]{40} # v/);
  });
});
