// issue・PRテンプレートの静的試験（#61）。GitHub へは書かず、必須欄と見出しの有無だけを確かめる。
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';

const template = (name) => readFileSync(new URL(`../ISSUE_TEMPLATE/${name}`, import.meta.url), 'utf8');

describe('issue・PRテンプレート', () => {
  test('依頼フォームは5つの必須欄を持つ', () => {
    const request = template('request.yml');
    for (const label of ['背景', '今どこまで', '次にやること', '誰の判断待ち', '完了条件']) {
      expect(request.includes(`label: ${label}`) || request.includes(`label: "${label}"`)).toBe(true);
    }
    expect(request.match(/required: true/g)).toHaveLength(5);
    expect(/^type:/m.test(request)).toBe(false);
  });

  test('組織の既定フォームを消さないよう、既存の4種とconfigも置く', () => {
    for (const name of ['bug.yml', 'feature.yml', 'sbi.yml', 'todo.yml', 'config.yml']) {
      expect(template(name).length).toBeGreaterThan(0);
    }
  });

  test('PRテンプレートは要求された見出しを順に持つ', () => {
    const body = readFileSync(new URL('../pull_request_template.md', import.meta.url), 'utf8');
    const headings = ['## 概要', '## 変更内容', '## 関連Issue', '## スクリーンショット', '## チェックリスト'];
    const positions = headings.map((heading) => body.indexOf(heading));
    expect(positions.every((position) => position >= 0)).toBe(true);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
  });
});
