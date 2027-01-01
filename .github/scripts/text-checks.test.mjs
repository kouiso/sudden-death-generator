// text-checks のテスト（#61）。判定の本体は brain #110 の写し（Python）で、ここでは
// ①写しが元のコミットから一字もずれていないこと、②写しが本体と同じ結果を返すこと（本体の examples）、
// ③呼び出し側（text-checks-caller.cjs）が規則名だけを返し、当たった文字や追加の語を出さないことを確かめる。
// 秘密の形の例は、検査ツールに本物と間違われないよう文字をつないで作る（どれも作り物）。
import { createHash } from 'node:crypto';
import { chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';

const require = createRequire(import.meta.url);
const caller = require('./text-checks-caller.cjs');
const config = require('../text-checks.config.json');
const source = require('../text-checks.source.json');

const ROOT = path.resolve(import.meta.dirname, '../..');
const EXAMPLES = path.join(caller.CHECKS_DIR, 'examples');
const example = (name) => readFileSync(path.join(EXAMPLES, name), 'utf8');
const join = (...parts) => parts.join('');

function listFiles(dir) {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? listFiles(full) : [full];
  });
}

describe('写しのずれ検査（brain #110 の本体）', () => {
  test('元のリポと固定したコミットが書いてある', () => {
    expect(source.status).toBe('vendored');
    expect(source.repo).toBe('kouiso/brain');
    expect(source.issue).toBe(110);
    expect(source.commit).toMatch(/^[0-9a-f]{40}$/);
  });

  test.each(source.files.map((f) => [f.path, f]))('%s が写したときの中身と一致する', (_p, f) => {
    const actual = createHash('sha256')
      .update(readFileSync(path.join(ROOT, f.path)))
      .digest('hex');
    expect(actual).toBe(f.sha256);
  });

  test('写しの置き場所には、記録にないファイルが無い', () => {
    const listed = source.files.map((f) => f.path).sort();
    const present = listFiles(caller.CHECKS_DIR)
      .map((p) => path.relative(ROOT, p))
      .filter((p) => !p.includes('__pycache__'))
      .sort();
    expect(present).toEqual(listed);
  });
});

const CORE = { configFile: null };

describe('写しが本体と同じ結果を返す（本体の examples）', () => {
  test('issue_ok は緑、issue_ng は本体と同じ3件で赤', () => {
    expect(caller.runFormatCheck(example('issue_ok.md'), 'issue', CORE)).toEqual({ ok: true, problems: [] });
    expect(caller.runFormatCheck(example('issue_ng.md'), 'issue', CORE)).toEqual({
      ok: false,
      problems: ['「今どこまで」が未記入です', '「次にやること」が未記入です', '見出し「誰の判断待ち」がありません'],
    });
  });

  test('pr_ok は緑、pr_ng は本体と同じ2件で赤', () => {
    expect(caller.runFormatCheck(example('pr_ok.md'), 'pr', CORE)).toEqual({ ok: true, problems: [] });
    expect(caller.runFormatCheck(example('pr_ng.md'), 'pr', CORE)).toEqual({
      ok: false,
      problems: ['見出し「変更内容」がありません', '「関連Issue」に #番号 か issue の URL がありません'],
    });
  });

  test('public_ok は緑（コミット番号は注意だけで止めない）', () => {
    const r = caller.runPublicCheck(example('public_ok.md'));
    expect(r.ok).toBe(true);
    expect(r.hits).toEqual([]);
  });

  test('直すと赤から緑に変わる', () => {
    const fixed = example('issue_ng.md')
      .replace('### 今どこまで\n-', '### 今どこまで\n- 作った')
      .replace('<!-- ここに書く -->', '- 呼ぶ側を作る\n\n## 誰の判断待ち\n- 副長');
    expect(caller.runFormatCheck(fixed, 'issue', CORE).ok).toBe(true);
  });
});

describe('このリポの見出しの設定（組織の既定フォーム・PRテンプレート）', () => {
  test('組織のフォームの形の本文は、設定ありでは緑、設定なしでは赤', () => {
    const issues = [
      // feature.yml（新規開発・機能改修）
      '### なぜ欲しいか（必須）\n共有カードに画像を入れたい。\n\n### どうなったら終わりか（必須）\n- カードが出る\n',
      // bug.yml（バグ修正・機能改修）
      '### なぜ直したいか（必須）\n表示が崩れる。\n\n### 何が起きたか（必須）\n枠が二重になる。\n\n### どうなったら終わりか（必須）\n- 崩れない\n',
      // todo.yml（作業の依頼）
      '### 何をしてほしいか（必須）\n期限を調べてほしい。\n\n### どうなったら終わりか（必須）\n- 日付が書いてある\n',
    ];
    for (const body of issues) {
      expect(caller.runFormatCheck(body, 'issue').ok).toBe(true);
      expect(caller.runFormatCheck(body, 'issue', CORE).ok).toBe(false);
    }
  });

  test('組織の PR テンプレートの形の本文は、設定ありでは緑、設定なしでは赤', () => {
    const pr =
      '## 関連 Issue\n\n- Closes #61\n\n## 概要・背景・妥協点\n検査を入れる。\n\n## やったこと\n- 呼び出し側を足した\n\n## やっていないこと\n- なし\n';
    expect(caller.runFormatCheck(pr, 'pr').ok).toBe(true);
    expect(caller.runFormatCheck(pr, 'pr', CORE).ok).toBe(false);
  });

  test('設定ありでも、別名の見出しが空なら赤', () => {
    const body = '### なぜ欲しいか（必須）\n\n### どうなったら終わりか（必須）\n- 通る\n';
    const r = caller.runFormatCheck(body, 'issue');
    expect(r.ok).toBe(false);
    expect(r.problems).toContain('「背景」が未記入です');
  });

  test('関連 Issue の行が空なら赤（#番号が無い）', () => {
    const pr = '## 関連 Issue\n\n- Closes #\n\n## 概要・背景・妥協点\n直す。\n\n## やったこと\n- 呼び出し側\n';
    const r = caller.runFormatCheck(pr, 'pr');
    expect(r.ok).toBe(false);
    expect(r.problems).toContain('「関連Issue」に #番号 か issue の URL がありません');
  });
});


describe('書き方チェックの見出し解析（brain #327 の修正を含む写し）', () => {
  const issueBody = (background) =>
    `## 背景\n${background}\n## 今どこまで\n調べた。\n## 次にやること\n直す。\n## 誰の判断待ち\n本人。\n## 完了条件\n直る。\n`;

  test('フェンス内の # 始まりはコードなので見出しにしない', () => {
    expect(caller.runFormatCheck(issueBody('```sh\n# setup\necho ok\n```\n実際の背景。'), 'issue', CORE)).toEqual({
      ok: true,
      problems: [],
    });
  });

  test('フェンスの中だけの必須見出しは数えず赤にする', () => {
    const body = '```\n## 誰の判断待ち\n```\n## 背景\n書いた。\n## 今どこまで\n書いた。\n## 次にやること\n書いた。\n## 完了条件\n書いた。\n';
    const r = caller.runFormatCheck(body, 'issue', CORE);
    expect(r.ok).toBe(false);
    expect(r.problems).toContain('見出し「誰の判断待ち」がありません');
  });

  test('文書の題名があっても必須見出しを隠さない', () => {
    const pr = '# 作業メモ\n## 概要\n変えた。\n## 変更内容\n直した。\n## 関連Issue\nRefs #61\n';
    expect(caller.runFormatCheck(pr, 'pr', CORE)).toEqual({ ok: true, problems: [] });
  });

  test('子見出しの中身は親の欄の記入として数えるが、見出しだけなら未記入', () => {
    expect(caller.runFormatCheck(issueBody('### 詳しい原因\n実際の背景はここ。'), 'issue', CORE).ok).toBe(true);
    const r = caller.runFormatCheck(issueBody('### 詳しい原因'), 'issue', CORE);
    expect(r.ok).toBe(false);
    expect(r.problems).toContain('「背景」が未記入です');
  });

  test('空の別名が、記入済みの正式な見出しを隠さない', () => {
    const body = '## なぜ欲しいか\n\n## 背景\n書いた。\n## どうなったら終わりか\n- 通る\n';
    expect(caller.runFormatCheck(body, 'issue')).toEqual({ ok: true, problems: [] });
  });

  test('HTMLコメントの中だけにある issue 参照は数えない', () => {
    const pr = '## 概要\n書いた。\n## 変更内容\n直した。\n## 関連Issue\n説明だけ。\n<!-- Refs #123 -->\n';
    const r = caller.runFormatCheck(pr, 'pr', CORE);
    expect(r.ok).toBe(false);
    expect(r.problems).toContain('「関連Issue」に #番号 か issue の URL がありません');
  });

  test('4個のフェンスの内側にある3個の行はフェンスを閉じない', () => {
    const body = '````\n## 誰の判断待ち\n```\n````\n## 背景\n書いた。\n## 今どこまで\n書いた。\n## 次にやること\n書いた。\n## 完了条件\n書いた。\n';
    const r = caller.runFormatCheck(body, 'issue', CORE);
    expect(r.ok).toBe(false);
    expect(r.problems).toContain('見出し「誰の判断待ち」がありません');
  });

  test('本文全体を HTML コメントで囲んでも見出しを数えず赤にする', () => {
    const inner = '## 背景\n書いた。\n## 今どこまで\n書いた。\n## 次にやること\n書いた。\n## 誰の判断待ち\n書いた。\n## 完了条件\n書いた。\n';
    const r = caller.runFormatCheck(`<!--\n${inner}-->`, 'issue', CORE);
    expect(r.ok).toBe(false);
    expect(r.problems).toContain('見出し「背景」がありません');
  });

  test('インラインコードのコメント開始記号は後続の見出しを消さない', () => {
    const pr = '## 概要\n開始記号 `<!--` の説明を更新した\n## 変更内容\n直した。\n## 関連Issue\nRefs #61\n<!-- テンプレートのメモ -->\n';
    expect(caller.runFormatCheck(pr, 'pr', CORE)).toEqual({ ok: true, problems: [] });
  });

  test('フェンス内のコメント開始記号は後続の見出しを消さない', () => {
    const pr = '## 概要\n```md\n<!-- 例 -->\n```\n## 変更内容\n直した。\n## 関連Issue\nRefs #61\n<!-- テンプレートのメモ -->\n';
    expect(caller.runFormatCheck(pr, 'pr', CORE)).toEqual({ ok: true, problems: [] });
  });

  test('閉じていないコメント記号は本文として残し後続の見出しを欠落扱いしない', () => {
    const pr = '## 概要\n例: <!--\n## 変更内容\n直した。\n## 関連Issue\nRefs #61\n';
    expect(caller.runFormatCheck(pr, 'pr', CORE)).toEqual({ ok: true, problems: [] });
  });

  test('全角スペースだけの行はインラインコードの空行にしない', () => {
    const pr = '## 概要\n`だけ\n　\n<!--\n## 変更内容\n直した。\n## 関連Issue\nRefs #61\n`\n';
    expect(caller.runFormatCheck(pr, 'pr', CORE)).toEqual({ ok: true, problems: [] });
  });

  test('偶数個のバックスラッシュの後のコメント記号は見出しをまたがない', () => {
    const pr = '## 概要\n例: \\\\<!--\n## 変更内容\n直した。\n## 関連Issue\nRefs #61\n-->\n';
    expect(caller.runFormatCheck(pr, 'pr', CORE)).toEqual({ ok: true, problems: [] });
  });

  test('空白だけの行でもバッククォートの対を切る', () => {
    const pr = '## 概要\n`だけ\n   \n<!--\n## 変更内容\n直した。\n-->\n## 関連Issue\nRefs #61\n`\n';
    const r = caller.runFormatCheck(pr, 'pr', CORE);
    expect(r.ok).toBe(false);
    expect(r.problems).toContain('見出し「変更内容」がありません');
  });

  test('関連Issueの正式な見出しは補足の子見出しより先に使う', () => {
    const pr = '## 概要\n書いた。\n## 変更内容\n直した。\n## 関連Issue\nRefs #61\n### 関連 Issue の補足\n補足だけ。\n';
    expect(caller.runFormatCheck(pr, 'pr', CORE)).toEqual({ ok: true, problems: [] });
  });

  test('エスケープしたコメント開始記号は後続の見出しを消さない', () => {
    const pr = '## 概要\n例: \\<!--\n## 変更内容\n直した。\n## 関連Issue\nRefs #61\n';
    expect(caller.runFormatCheck(pr, 'pr', CORE)).toEqual({ ok: true, problems: [] });
  });

  test('空行をまたぐバッククォートで実コメントを隠せない', () => {
    const pr = '## 概要\n`だけ\n\n<!--\n## 変更内容\n直した。\n-->\n## 関連Issue\nRefs #61\n`\n';
    const r = caller.runFormatCheck(pr, 'pr', CORE);
    expect(r.ok).toBe(false);
    expect(r.problems).toContain('見出し「変更内容」がありません');
  });
});

describe('公開内容チェック（呼び出し側）', () => {
  const FAKE = {
    '秘密の値(よくある鍵の形)': join('これを使う: ', 'gh', 'p_', 'EXAMPLEONLY0000'),
    'DBの名前・接続先': join('接続先は ', 'postgres', '://example/test'),
    メールアドレス: join('連絡先は someone', '@', 'example.com'),
    金額: join('見積もりは 120,000', '円'),
  };

  test.each(Object.entries(FAKE))('作り物の例で赤になる: %s', (rule, text) => {
    const r = caller.runPublicCheck(`ふつうの1行目\n${text}`);
    expect(r.ok).toBe(false);
    expect(r.hits).toContainEqual({ rule, line: 2, count: 1 });
  });

  test('文末の句点が付いたメールアドレスも赤になる', () => {
    const r = caller.runPublicCheck('連絡先は someone@example.com。');
    expect(r.ok).toBe(false);
    expect(r.hits).toContainEqual({ rule: 'メールアドレス', line: 1, count: 1 });
  });

  test('全角の円記号で書いた金額も赤になる', () => {
    const r = caller.runPublicCheck('見積もりは￥120,000です');
    expect(r.ok).toBe(false);
    expect(r.hits).toContainEqual({ rule: '金額', line: 1, count: 1 });
  });

  test('知らせる文には規則の名前と行だけを書き、当たった文字は書かない', () => {
    const text = FAKE.メールアドレス;
    const report = caller.formatReport('public', caller.runPublicCheck(text), config);
    expect(report.startsWith(`${config.marker}:public\n`)).toBe(true);
    expect(report).toContain('- メールアドレス: 1件、1行目');
    expect(report).not.toContain('example.com');
  });

  test('行番号が多すぎる時も規則名と件数を残して通知の上限に収める', () => {
    const hits = Array.from({ length: 14000 }, (_, i) => ({ rule: '持ち主の規則 1 番目', line: i + 1, count: 1 }));
    const report = caller.formatReport('public', { ok: false, hits, notices: [] }, config);
    expect(report.length).toBeLessThanOrEqual(65536);
    expect(report).toContain('- 持ち主の規則 1 番目: 14000件、行番号は通知の上限を超えるため省略');
  });

  test('注意だけで通す形は結果の文に規則名と行番号だけで出る', () => {
    const r = caller.runPublicCheck('作業場は /Users/example/work にある');
    expect(r.ok).toBe(true);
    expect(r.notices).toContainEqual({ rule: '注意: パス', line: 1, count: 1 });
    const report = caller.formatReport('public', r, config, 'public-body');
    expect(report).toContain('- 注意: パス: 1件、1行目');
    expect(report).not.toContain('/Users/example/work');
  });

  test('本文が空なら公開内容は OK（本体の終了コード 2）', () => {
    expect(caller.runPublicCheck('').ok).toBe(true);
    expect(caller.runPublicCheck('  \n').ok).toBe(true);
  });

  const withFakePython = (script, fn) => {
    const dir = mkdtempSync(path.join(tmpdir(), 'fake-python-'));
    const bin = path.join(dir, 'python3');
    writeFileSync(bin, script);
    chmodSync(bin, 0o755);
    const oldPath = process.env.PATH;
    process.env.PATH = dir;
    try {
      return fn(dir);
    } finally {
      process.env.PATH = oldPath;
      rmSync(dir, { recursive: true, force: true });
    }
  };

  test('python3 が無い時は公開内容チェックを素通りさせず失敗にする', () => {
    const oldPath = process.env.PATH;
    process.env.PATH = mkdtempSync(path.join(tmpdir(), 'no-python-'));
    try {
      expect(() => caller.runPublicCheck('x')).toThrow();
    } finally {
      process.env.PATH = oldPath;
    }
  });

  test('公開内容チェックの出力が JSON でない時は素通りさせず失敗にする', () => {
    withFakePython('#!/bin/sh\necho not-json\n', () => {
      expect(() => caller.runPublicCheck('x')).toThrow();
    });
  });

  test('書き方チェックの終了コード 2（設定の誤り）も素通りさせない', () => {
    expect(() => caller.runFormatCheck('x', 'issue', { configFile: '/no/such/config.json' })).toThrow();
  });

  test('子プロセスへ生の secret を渡さない', () => {
    withFakePython('#!/bin/sh\nprintf "%s|%s|%s|%s" "${PUBLIC_TEXT_EXTRA-unset}" "${PUBLIC_TEXT_RULES-unset}" "${PUBLIC_TEXT_EXTRA_FILE-unset}" "${TEXT_CHECKS_CONFIG-unset}" > "$FAKE_ENV_OUT"\necho \'{"hits":[],"notices":[]}\'\n', (dir) => {
      const out = path.join(dir, 'env.txt');
      const old = { ...process.env };
      process.env.FAKE_ENV_OUT = out;
      process.env.PUBLIC_TEXT_EXTRA = 'raw-extra';
      process.env.PUBLIC_TEXT_RULES = 'raw-rules';
      try {
        expect(caller.runPublicCheck('ふつうの文').ok).toBe(true);
        expect(readFileSync(out, 'utf8')).toBe('unset|unset|unset|unset');
      } finally {
        process.env = old;
      }
    });
  });
});

describe('追加の禁止語（secret から一時ファイルで渡す）', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'text-checks-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  test('未設定なら一時ファイルを作らず、一般の規則だけで判定する', () => {
    expect(caller.writeExtraFile(undefined, dir)).toBeNull();
    expect(caller.writeExtraFile('  \n', dir)).toBeNull();
    expect(caller.runPublicCheck('サンプル商事さんの件', { extraFile: null }).ok).toBe(true);
  });

  test('語が当たると赤、知らせる文に語は出ない（規則名は番号だけ）', () => {
    const file = caller.writeExtraFile('# 注釈\nサンプル商事', dir);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    const r = caller.runPublicCheck('サンプル商事さんの件', { extraFile: file });
    expect(r.hits).toEqual([{ rule: '追加の禁止語 1 番目', line: 1, count: 1 }]);
    const report = caller.formatReport('public', r, config, 'public-body');
    expect(report.startsWith(`${config.marker}:public-body\n`)).toBe(true);
    expect(report).not.toContain('サンプル商事');
  });
});

describe('イベントと公式コメントの判定', () => {
  test('edited で本文の変更が無ければ飛ばし、作成・再オープンと本文編集は検査する', () => {
    expect(caller.hasBodyChange('opened', undefined)).toBe(true);
    expect(caller.hasBodyChange('reopened', undefined)).toBe(true);
    expect(caller.hasBodyChange('edited', { body: { from: 'old' } })).toBe(true);
    expect(caller.hasBodyChange('edited', { title: { from: 'old' } })).toBe(true);
    expect(caller.hasBodyChange('edited', undefined)).toBe(false);
  });

  test('目印を真似した利用者のコメントは更新対象にしない', () => {
    const marker = `${config.marker}:public-body`;
    const userCopy = { id: 1, user: { login: 'someone' }, body: `${marker}\n利用者が写した文` };
    const own = { id: 2, user: { login: 'github-actions[bot]' }, body: `${marker}\n公式の文` };
    expect(caller.findMarkedComment([userCopy], marker)).toBeUndefined();
    expect(caller.findMarkedComment([userCopy, own], marker)).toBe(own);
  });
});

describe('対象外と知らせる文', () => {
  test('ボット・下書き PR・アラート系ラベル・[SBI] の件名は書き方チェックを飛ばす', () => {
    expect(caller.shouldSkipFormat({ kind: 'issue', author: 'github-actions[bot]' }, config)).toBe(true);
    expect(caller.shouldSkipFormat({ kind: 'pull_request', author: 'someone', draft: true }, config)).toBe(true);
    expect(caller.shouldSkipFormat({ kind: 'issue', author: 'someone', labels: ['ci-failure'] }, config)).toBe(true);
    // 組織の SBI フォームは本文を空にする決まりなので、件名の [SBI] で飛ばす。
    expect(
      caller.shouldSkipFormat({ kind: 'issue', author: 'someone', title: '[SBI][ux] ボタンを並べる' }, config),
    ).toBe(true);
    expect(caller.shouldSkipFormat({ kind: 'issue', author: 'someone', labels: ['bug'] }, config)).toBe(false);
    expect(caller.shouldSkipFormat({ kind: 'issue', author: 'someone', title: 'バグ報告' }, config)).toBe(false);
    expect(caller.shouldSkipFormat({ kind: 'pull_request', author: 'someone', draft: false }, config)).toBe(false);
  });

  test('書き方の結果の文は目印で始まり、足りないものを本体の文のまま並べる', () => {
    const r = caller.runFormatCheck(example('pr_ng.md'), 'pr');
    const report = caller.formatReport('format', r, config);
    expect(report.split('\n')[0]).toBe(`${config.marker}:format`);
    expect(report).toContain('- 見出し「変更内容」がありません');
    expect(caller.formatReport('format', { ok: true, problems: [] }, config)).toBe(
      `${config.marker}:format\n書き方チェック: OK`,
    );
  });
});

describe('コメントとレビューの検査対象（#61 の公開内容チェック）', () => {
  const user = { login: 'someone' };

  test('本文・コメント・レビュー・レビューコメントをそれぞれ別の目印の鍵に分ける', () => {
    const issue = caller.describeEvent('issues', {
      action: 'opened',
      issue: { number: 5, body: 'b', user, title: 't', labels: [{ name: 'bug' }] },
    });
    expect(issue).toMatchObject({ kind: 'issue', number: 5, key: 'public-body', checksFormat: true, labels: ['bug'], title: 't' });

    // 件名を渡さないと、既存の [SBI] の issue すべてに書き方チェックの「要確認」が付く。
    const sbi = caller.describeEvent('issues', { action: 'opened', issue: { number: 9, body: '', user, title: '[SBI] 作業' } });
    expect(sbi.title).toBe('[SBI] 作業');
    expect(caller.shouldSkipFormat(sbi, config)).toBe(true);

    const pr = caller.describeEvent('pull_request_target', {
      action: 'edited',
      pull_request: { number: 6, body: 'b', user, draft: true },
    });
    expect(pr).toMatchObject({ kind: 'pull_request', number: 6, key: 'public-body', checksFormat: true, draft: true });

    const movedPr = caller.describeEvent('pull_request', {
      action: 'edited',
      pull_request: { number: 6, body: 'b', user, draft: true },
    });
    expect(movedPr).toMatchObject({ kind: 'pull_request', number: 6, key: 'public-body', checksFormat: true, draft: true });

    const comment = caller.describeEvent('issue_comment', {
      action: 'created',
      issue: { number: 7 },
      comment: { id: 101, body: 'c', user },
    });
    expect(comment).toMatchObject({ kind: 'comment', number: 7, body: 'c', key: 'public-comment-101', checksFormat: false });

    const review = caller.describeEvent('pull_request_review', {
      action: 'submitted',
      pull_request: { number: 8 },
      review: { id: 202, body: 'r', user },
    });
    expect(review).toMatchObject({ kind: 'review', number: 8, key: 'public-review-202', checksFormat: false });

    const reviewComment = caller.describeEvent('pull_request_review_comment', {
      action: 'created',
      pull_request: { number: 8 },
      comment: { id: 303, body: 'rc', user },
    });
    expect(reviewComment).toMatchObject({ kind: 'review_comment', key: 'public-review-comment-303', checksFormat: false });
  });

  test('コメントごとに鍵が違うので、無害なコメントが別のコメントへの指摘を上書きしない', () => {
    const a = caller.describeEvent('issue_comment', { issue: { number: 1 }, comment: { id: 1, body: 'x', user } });
    const b = caller.describeEvent('issue_comment', { issue: { number: 1 }, comment: { id: 2, body: 'y', user } });
    expect(a.key).not.toBe(b.key);
  });

  test('レビュー本文が null でも公開内容チェックは空として通る', () => {
    const t = caller.describeEvent('pull_request_review', {
      pull_request: { number: 8 },
      review: { id: 1, body: null, user },
    });
    expect(caller.runPublicCheck(t.body).ok).toBe(true);
  });

  test('未対応のイベントは黙って通さず例外にする', () => {
    expect(() => caller.describeEvent('push', {})).toThrow();
  });

  test('Actions の目印つき通知だけを飛ばし、目印を写した利用者のコメントは検査する', () => {
    const own = caller.describeEvent('issue_comment', {
      issue: { number: 1 },
      comment: { id: 1, body: `${config.marker}:public-comment-1\nOK`, user: { login: 'github-actions[bot]' } },
    });
    expect(caller.isOwnNotification(own, config)).toBe(true);
    const copied = caller.describeEvent('issue_comment', {
      issue: { number: 1 },
      comment: { id: 2, body: `${config.marker}:public-comment-1\nOK`, user },
    });
    expect(caller.isOwnNotification(copied, config)).toBe(false);
    const otherBotComment = caller.describeEvent('issue_comment', {
      issue: { number: 1 },
      comment: { id: 3, body: 'ふつうの通知', user: { login: 'github-actions[bot]' } },
    });
    expect(caller.isOwnNotification(otherBotComment, config)).toBe(false);
  });
});

describe('公式コメントの upsert', () => {
  const marker = `${config.marker}:public-comment-1`;
  const botComment = (body, id = 1) => ({ id, body, user: { login: 'github-actions[bot]' } });
  const makeClient = () => {
    const calls = [];
    return {
      calls,
      rest: {
        issues: {
          updateComment: async (a) => calls.push(['update', a]),
          createComment: async (a) => calls.push(['create', a]),
        },
      },
    };
  };
  const run = (existing, text, ok, markerOverride = marker) => {
    const github = makeClient();
    return caller
      .upsertComment({ github, owner: 'o', repo: 'r', number: 5, existing, marker: markerOverride, text, ok })
      .then((result) => ({ result, calls: github.calls }));
  };

  test('要確認で既存が無ければ作り、OKで既存が無ければ作らない', async () => {
    expect((await run([], `${marker}\nNG`, false)).calls.map((c) => c[0])).toEqual(['create']);
    expect(await run([], `${marker}\nOK`, true)).toEqual({ result: 'none', calls: [] });
  });

  test('既存があれば文が変わった時だけ更新する', async () => {
    const changed = await run([botComment(`${marker}\nNG`, 7)], `${marker}\nOK`, true);
    expect(changed.result).toBe('updated');
    expect(changed.calls).toEqual([['update', { owner: 'o', repo: 'r', comment_id: 7, body: `${marker}\nOK` }]]);
    expect(await run([botComment(`${marker}\nNG`)], `${marker}\nNG`, false)).toEqual({ result: 'none', calls: [] });
  });

  test('通知の鍵は 1 と 11 を取り違えない', async () => {
    const eleven = botComment(`${marker}-11\nNG`, 11);
    const one = botComment(`${marker}-1\nNG`, 1);
    const found = caller.findMarkedComment([eleven, one], `${marker}-1`);
    expect(found).toBe(one);
  });

  test('対象外になった時は既存の指摘を対象外の文へ書き換えられる', async () => {
    const text = caller.skippedFormatText(config);
    const changed = await run([botComment(`${config.marker}:format\nNG`, 9)], text, true, `${config.marker}:format`);
    expect(changed.result).toBe('updated');
    expect(text.startsWith(`${config.marker}:format\n`)).toBe(true);
  });

  test('消えたコメントの指摘は Actions 自身の物だけ消す', async () => {
    const calls = [];
    const github = {
      rest: { issues: { deleteComment: async (a) => calls.push(['delete', a]) } },
    };
    const existing = [
      { id: 8, body: `${marker}\nNG`, user: { login: 'someone' } },
      botComment(`${marker}\nNG`, 7),
    ];
    await expect(
      caller.deleteMarkedComment({ github, owner: 'o', repo: 'r', existing, marker }),
    ).resolves.toBe(true);
    expect(calls).toEqual([['delete', { owner: 'o', repo: 'r', comment_id: 7 }]]);
    await expect(
      caller.deleteMarkedComment({ github, owner: 'o', repo: 'r', existing: [existing[0]], marker }),
    ).resolves.toBe(false);
  });
});

describe('持ち主の規則（secret PUBLIC_TEXT_RULES）', () => {
  const rulesJson = JSON.stringify([
    { id: 'customer', pattern: 'サンプル商事', flags: 'i' },
    { id: 'weak', pattern: 'weakpoint-[0-9]+' },
  ]);

  test('未設定なら none で組み込みの規則だけで判定する', () => {
    expect(caller.loadOwnerRules(undefined)).toEqual({ status: 'none', rules: [] });
    expect(caller.runPublicCheck('サンプル商事の件', { ownerRules: caller.loadOwnerRules('') }).ok).toBe(true);
  });

  test('空白だけの規則設定は未設定扱いにせず赤にする', () => {
    const owner = caller.loadOwnerRules('  \n  ');
    expect(owner.status).toBe('unreadable');
    expect(caller.runPublicCheck('ふつうの文', { ownerRules: owner }).ok).toBe(false);
  });

  test('規則に当たると番号と行だけを出し、当たった文字や pattern・id は出さない', () => {
    const owner = caller.loadOwnerRules(rulesJson);
    expect(owner.status).toBe('ok');
    const r = caller.runPublicCheck('1行目\nサンプル商事さんと weakpoint-42 と weakpoint-7', { ownerRules: owner });
    expect(r.ok).toBe(false);
    expect(r.hits).toEqual([
      { rule: '持ち主の規則 1 番目', line: 2, count: 1 },
      { rule: '持ち主の規則 2 番目', line: 2, count: 2 },
    ]);
    const report = caller.formatReport('public', r, config, 'public-comment-1');
    for (const leaked of ['サンプル商事', 'weakpoint', '42', 'customer']) expect(report).not.toContain(leaked);
  });

  test.each([
    ['broken JSON', '{not json'],
    ['not an array', '{"id":"a","pattern":"b"}'],
    ['rule without id', '[{"pattern":"x"}]'],
    ['rule without pattern', '[{"id":"a"}]'],
    ['invalid regex', '[{"id":"a","pattern":"("}]'],
    ['invalid flags', '[{"id":"a","pattern":"x","flags":"zz"}]'],
  ])('読めない規則は黙って通さず赤にする: %s', (_name, raw) => {
    const owner = caller.loadOwnerRules(raw);
    expect(owner.status).toBe('unreadable');
    expect(caller.runPublicCheck('ふつうの文', { ownerRules: owner }).ok).toBe(false);
    expect(caller.runPublicCheck('', { ownerRules: owner }).ok).toBe(false);
  });

  test('空にマッチする規則でも止まらず誤報を出さない', () => {
    const owner = caller.loadOwnerRules('[{"id":"empty","pattern":"x*"}]');
    expect(caller.runPublicCheck('abc', { ownerRules: owner }).ok).toBe(true);
  });

  test('単独の CR があっても Python 側と同じ行番号で数える', () => {
    const owner = caller.loadOwnerRules('[{"id":"customer","pattern":"Zetacorp"}]');
    const r = caller.runPublicCheck('1行目\rZetacorp', { ownerRules: owner });
    expect(r.hits).toEqual([{ rule: '持ち主の規則 1 番目', line: 2, count: 1 }]);
  });
});

describe('メールアドレスの扱い', () => {
  test('GitHub の noreply は止めず、それ以外のメールアドレスは止める', () => {
    expect(caller.runPublicCheck('12345+user@users.noreply.github.com').ok).toBe(true);
    expect(caller.runPublicCheck('user@noreply.github.com').ok).toBe(true);
    expect(caller.runPublicCheck('private@noreply.example.com').ok).toBe(false);
    expect(caller.runPublicCheck('someone@company.co.jp').ok).toBe(false);
  });

  test('メールの中に禁止語や鍵の形があっても規則ごとに赤になる', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'text-checks-'));
    const file = caller.writeExtraFile('Acme', dir);
    const r = caller.runPublicCheck('Acme@example.com', { extraFile: file });
    expect(r.ok).toBe(false);
    expect(r.hits.map((h) => h.rule)).toEqual(expect.arrayContaining(['追加の禁止語 1 番目', 'メールアドレス']));
    rmSync(dir, { recursive: true, force: true });
    expect(caller.runPublicCheck(`${join('gh', 'p_', 'abcdefghijkl')}@example.com`).ok).toBe(false);
  });
});

describe('workflow の本体（runTextChecks）を偽の github と core で動かす', () => {
  const tmp = mkdtempSync(path.join(tmpdir(), 'text-checks-run-'));
  afterAll(() => rmSync(tmp, { recursive: true, force: true }));

  const BOT = 'github-actions[bot]';

  function fakeGithub(existing = [], { createError = null, updateError = null, deleteError = null } = {}) {
    const calls = { paginate: 0, create: [], update: [], del: [] };
    return {
      calls,
      paginate: async () => {
        calls.paginate += 1;
        return existing;
      },
      rest: {
        issues: {
          listComments: () => {},
          createComment: async (a) => {
            if (createError) throw createError;
            calls.create.push(a);
          },
          updateComment: async (a) => {
            if (updateError) throw updateError;
            calls.update.push(a);
          },
          deleteComment: async (a) => {
            if (deleteError) throw deleteError;
            calls.del.push(a);
          },
        },
      },
    };
  }

  function fakeCore() {
    const log = { info: [], warning: [], failed: [] };
    return {
      log,
      info: (m) => log.info.push(m),
      warning: (m) => log.warning.push(m),
      setFailed: (m) => log.failed.push(m),
    };
  }

  const context = (eventName, payload) => ({ eventName, payload, repo: { owner: 'o', repo: 'r' } });
  const commentEvent = (login, body, id = 11) =>
    context('issue_comment', { action: 'created', issue: { number: 5 }, comment: { id, body, user: { login } } });

  async function run(ctx, { github = fakeGithub(), env = {} } = {}) {
    const core = fakeCore();
    await caller.runTextChecks({ github, core, context: ctx, env: { RUNNER_TEMP: tmp, ...env } });
    return { github, core };
  }

  // 実際の Dependabot・CodeRabbit・Vercel の投稿を模した本文（どれも作り物）。
  const DEPENDABOT_PR = [
    '## 概要',
    'Bumps the npm_and_yarn group with 1 update: [vite](https://github.com/vitejs/vite).',
    '',
    'Updates `vite` from 8.3.0 to 8.4.0',
    '',
    '## 関連 Issue',
    'Refs #1',
  ].join('\n');
  const CODERABBIT_SUMMARY = '## Walkthrough\nThe change keeps a bypassed cache path out of the build.';
  const CODERABBIT_REVIEW_COMMENT = 'Set the CODERABBIT_TOKEN variable only in the workflow file.';
  const VERCEL_COMMENT = '[vc]: #abc\nThe latest updates on your projects. Learn more about Vercel for GitHub.';

  test('ボットの定型文は、そのままでは公開内容チェックの誤検知になる（許可の理由）', () => {
    expect(caller.runPublicCheck(DEPENDABOT_PR).ok).toBe(false);
    expect(caller.runPublicCheck(CODERABBIT_SUMMARY).ok).toBe(false);
    expect(caller.runPublicCheck(CODERABBIT_REVIEW_COMMENT).ok).toBe(false);
  });

  test('Dependabot の PR 本文は赤にも通知にもならない', async () => {
    const ctx = context('pull_request_target', {
      action: 'opened',
      pull_request: { number: 7, body: DEPENDABOT_PR, user: { login: 'dependabot[bot]' }, draft: false },
    });
    const { github, core } = await run(ctx);
    expect(github.calls.create).toEqual([]);
    expect(core.log.failed).toEqual([]);
  });

  test('CodeRabbit のまとめとレビューコメントは赤にも通知にもならない', async () => {
    for (const [login, body] of [
      ['coderabbitai[bot]', CODERABBIT_SUMMARY],
      ['coderabbitai[bot]', CODERABBIT_REVIEW_COMMENT],
    ]) {
      const { github, core } = await run(commentEvent(login, body));
      expect(github.calls.create).toEqual([]);
      expect(core.log.failed).toEqual([]);
    }
  });

  test('許可していない投稿者が同じ文を書けば検査して赤にする（ボットでも未知なら対象）', async () => {
    for (const login of ['someone', 'unknown-app[bot]', 'devin-ai-integration[bot]', 'chatgpt-codex-connector[bot]', 'vercel[bot]']) {
      const { github, core } = await run(commentEvent(login, DEPENDABOT_PR));
      expect(github.calls.create).toHaveLength(1);
      expect(core.log.failed).toHaveLength(1);
    }
  });

  test('許可したボットになった後は、前の版で付いた指摘を「対象外」に書き換える', async () => {
    const marker = `${config.marker}:public-comment-11`;
    const old = { id: 900, body: `${marker}\n公開内容チェック: 要確認`, user: { login: BOT } };
    const { github, core } = await run(commentEvent('coderabbitai[bot]', CODERABBIT_SUMMARY), { github: fakeGithub([old]) });
    expect(github.calls.update).toHaveLength(1);
    expect(github.calls.update[0]).toMatchObject({ comment_id: 900 });
    expect(github.calls.update[0].body).toContain('対象外');
    expect(core.log.failed).toEqual([]);
  });

  test('自分の通知は検査せず、API も呼ばない', async () => {
    const own = commentEvent(BOT, `${config.marker}:public-comment-1\n公開内容チェック: 要確認`);
    const { github, core } = await run(own);
    expect(github.calls.paginate).toBe(0);
    expect(core.log.failed).toEqual([]);
  });

  test('件名だけの編集でも、[SBI] の扱いを決め直す', async () => {
    const body = '### メモ（任意）';
    const mk = (title) => context('issues', {
      action: 'edited',
      changes: { title: { from: '旧' } },
      issue: { number: 3, body, user: { login: 'someone' }, title, labels: [] },
    });
    const sbi = await run(mk('[SBI] 作業'));
    expect(sbi.core.log.failed).toEqual([]);
    const normal = await run(mk('ふつうの作業'));
    expect(normal.core.log.failed.some((m) => m.includes('書き方チェック'))).toBe(true);
  });

  test('本文の編集なら検査する', async () => {
    const ctx = context('issues', {
      action: 'edited',
      changes: { body: { from: '旧' } },
      issue: { number: 3, body: join('gh', 'p_', 'abcdefghijkl'), user: { login: 'someone' }, title: '[SBI] 作業', labels: [] },
    });
    const { core } = await run(ctx);
    expect(core.log.failed).toHaveLength(1);
  });

  test('base だけの編集でも現在の本文を検査し直す', async () => {
    const ctx = context('pull_request_target', {
      action: 'edited',
      changes: { base: { ref: { from: 'old' } } },
      pull_request: { number: 3, body: join('gh', 'p_', 'abcdefghijkl'), user: { login: 'someone' }, draft: false },
    });
    const { core } = await run(ctx);
    expect(core.log.failed.some((m) => m.includes('公開内容チェック'))).toBe(true);
  });

  test('本文・件名・base が変わらない編集は検査しない', async () => {
    expect(caller.hasBodyChange('edited', { milestone: { from: 1 } })).toBe(false);
    expect(caller.hasBodyChange('edited', { base: { ref: { from: 'old' } } })).toBe(true);
  });

  test('[SBI] の判定は先頭だけで、名前の一部を含む件名は対象にする', async () => {
    for (const title of ['X[SBI] 作業', '[SB] 作業']) {
      const ctx = context('issues', {
        action: 'opened',
        issue: { number: 4, body: '### メモ（任意）', user: { login: 'someone' }, title, labels: [] },
      });
      const { core } = await run(ctx);
      expect(core.log.failed.some((m) => m.includes('書き方チェック'))).toBe(true);
    }
  });

  test('消えたコメントは、自分の通知だけを消す', async () => {
    const marker = `${config.marker}:public-comment-11`;
    const mine = { id: 901, body: `${marker}\n要確認`, user: { login: BOT } };
    const copied = { id: 902, body: `${marker}\n要確認`, user: { login: 'someone' } };
    const ctx = context('issue_comment', {
      action: 'deleted',
      issue: { number: 5 },
      comment: { id: 11, body: join('gh', 'p_', 'abcdefghijkl'), user: { login: 'someone' } },
    });
    const { github, core } = await run(ctx, { github: fakeGithub([copied, mine]) });
    expect(github.calls.del).toEqual([expect.objectContaining({ comment_id: 901 })]);
    expect(github.calls.create).toEqual([]);
    expect(core.log.failed).toEqual([]);
  });

  test('消えたコメントの通知を消せなくても警告に留める', async () => {
    const marker = `${config.marker}:public-comment-11`;
    const mine = { id: 901, body: `${marker}
要確認`, user: { login: BOT } };
    const ctx = context('issue_comment', {
      action: 'deleted',
      issue: { number: 5 },
      comment: { id: 11, body: 'x', user: { login: 'someone' } },
    });
    const failing = fakeGithub([mine], { deleteError: Object.assign(new Error('forbidden'), { status: 403 }) });
    const { core } = await run(ctx, { github: failing });
    expect(core.log.warning.some((w) => w.includes('403'))).toBe(true);
    expect(core.log.failed).toEqual([]);
  });

  test('赤の時は規則名と行番号だけの通知を作り、setFailed を呼ぶ', async () => {
    const secret = join('gh', 'p_', 'abcdefghijkl');
    const { github, core } = await run(commentEvent('someone', `ふつうの行\n${secret}`));
    expect(github.calls.create).toHaveLength(1);
    expect(github.calls.create[0].body).toContain('2行目');
    expect(github.calls.create[0].body).not.toContain(secret);
    expect(core.log.failed).toHaveLength(1);
    expect(core.log.failed[0]).toContain('公開内容チェック');
    expect(core.log.failed[0]).not.toContain(secret);
  });

  test('緑で、前の指摘が残っていれば OK に更新し、setFailed は呼ばない', async () => {
    const marker = `${config.marker}:public-comment-11`;
    const old = { id: 903, body: `${marker}\n公開内容チェック: 要確認`, user: { login: BOT } };
    const { github, core } = await run(commentEvent('someone', 'ふつうの文'), { github: fakeGithub([old]) });
    expect(github.calls.update).toHaveLength(1);
    expect(github.calls.update[0].body).toContain('OK');
    expect(github.calls.create).toEqual([]);
    expect(core.log.failed).toEqual([]);
  });

  test('持ち主の規則は判定に効き、無ければ通る', async () => {
    const rules = JSON.stringify([{ id: 'customer', pattern: 'Zetacorp', flags: 'i' }]);
    const withRules = await run(commentEvent('someone', 'Zetacorp の話'), { env: { PUBLIC_TEXT_RULES: rules } });
    expect(withRules.core.log.failed).toHaveLength(1);
    expect(withRules.core.log.failed[0]).toContain('持ち主の規則 1 番目');
    expect(withRules.github.calls.create[0].body).not.toContain('Zetacorp');
    expect(withRules.github.calls.create[0].body).not.toContain('customer');
    const without = await run(commentEvent('someone', 'Zetacorp の話'));
    expect(without.core.log.failed).toEqual([]);
  });

  test('追加の禁止語（secret）も判定に効く', async () => {
    const { core } = await run(commentEvent('someone', 'Acmeword の話'), { env: { PUBLIC_TEXT_EXTRA: 'Acmeword' } });
    expect(core.log.failed).toHaveLength(1);
    expect(core.log.failed[0]).toContain('追加の禁止語 1 番目');
    expect(core.log.failed[0]).not.toContain('Acmeword');
  });

  test('通知を書けなくても例外で止めず、規則名と行番号だけを警告に残して setFailed する', async () => {
    const secret = join('gh', 'p_', 'abcdefghijkl');
    const failing = fakeGithub([], { createError: Object.assign(new Error('Resource not accessible by integration'), { status: 403 }) });
    const { core } = await run(commentEvent('someone', `行1\n${secret}`), { github: failing });
    expect(core.log.warning.some((w) => w.includes('403') && w.includes('2行目'))).toBe(true);
    expect(core.log.warning.join('\n')).not.toContain(secret);
    expect(core.log.failed.length).toBeGreaterThanOrEqual(1);
  });

  test('OK への更新に失敗したら静かに通さず setFailed する', async () => {
    const marker = `${config.marker}:public-comment-11`;
    const old = { id: 904, body: `${marker}\n公開内容チェック: 要確認`, user: { login: BOT } };
    const failing = fakeGithub([old], { updateError: Object.assign(new Error('server'), { status: 500 }) });
    const { core } = await run(commentEvent('someone', 'ふつうの文'), { github: failing });
    expect(core.log.failed.some((m) => m.includes('通知コメントを書けません'))).toBe(true);
  });

  test('fork の PR で secret が空なら、効いていないことを警告に残す', async () => {
    const ctx = context('pull_request_review', {
      action: 'submitted',
      pull_request: { number: 8, head: { repo: { fork: true } } },
      review: { id: 202, body: 'ふつうの文', user: { login: 'someone' } },
    });
    const { core } = await run(ctx);
    expect(core.log.warning.some((w) => w.startsWith('fork PR'))).toBe(true);
    expect(core.log.failed).toEqual([]);
  });

  test('PR 本文は書き方チェックでも赤にする', async () => {
    const ctx = context('pull_request_target', {
      action: 'opened',
      pull_request: { number: 9, body: 'ただの一行', user: { login: 'someone' }, draft: false },
    });
    const { github, core } = await run(ctx);
    expect(github.calls.create.some((c) => c.body.includes('書き方チェック'))).toBe(true);
    expect(core.log.failed.some((m) => m.includes('書き方チェック'))).toBe(true);
  });

  test('[SBI] の件名の issue は書き方チェックを飛ばして通る', async () => {
    const ctx = context('issues', {
      action: 'opened',
      issue: { number: 4, body: '### メモ（任意）', user: { login: 'someone' }, title: '[SBI] 作業', labels: [] },
    });
    const { github, core } = await run(ctx);
    expect(github.calls.create).toEqual([]);
    expect(core.log.failed).toEqual([]);
  });

  test('[SBI] へ切り替わった時は、古い書き方の指摘を対象外へ更新する', async () => {
    const marker = `${config.marker}:format`;
    const old = { id: 905, body: `${marker}
書き方チェック: 足りない項目があります`, user: { login: BOT } };
    const ctx = context('issues', {
      action: 'edited',
      changes: { title: { from: 'ふつう' } },
      issue: { number: 4, body: '### メモ（任意）', user: { login: 'someone' }, title: '[SBI] 作業', labels: [] },
    });
    const { github, core } = await run(ctx, { github: fakeGithub([old]) });
    expect(github.calls.update).toHaveLength(1);
    expect(github.calls.update[0].body).toContain('対象外');
    expect(core.log.failed).toEqual([]);
  });
describe('fork pull_request の権限境界', () => {
  function forkContext(body) {
    return context('pull_request', {
      action: 'opened',
      pull_request: {
        number: 31,
        body,
        user: { login: 'someone' },
        draft: false,
        head: { repo: { fork: true } },
      },
    });
  }

  test('fork PR の通知は読み書きせず、本文の公開内容の失敗だけを赤にする', async () => {
    const { github, core } = await run(forkContext(join('gh', 'p_', 'abcdefghijkl')));
    expect(github.calls.paginate).toBe(0);
    expect(github.calls.create).toEqual([]);
    expect(github.calls.update).toEqual([]);
    expect(core.log.failed).toHaveLength(1);
    expect(core.log.failed[0]).toContain('公開内容チェック');
    expect(core.log.failed[0]).not.toContain('通知コメントを書けません');
    expect(core.log.warning.some((m) => m.includes('fork PR: 通知コメントは書けません'))).toBe(true);
  });

  test('fork PR の本文が緑なら、通知を書けないことだけでは赤にしない', async () => {
    const body = '## 関連 Issue\n\n- Refs #61\n\n## 概要・背景・妥協点\n直す。\n\n## やったこと\n- 直した\n';
    const { github, core } = await run(forkContext(body));
    expect(github.calls.paginate).toBe(0);
    expect(github.calls.create).toEqual([]);
    expect(core.log.failed).toEqual([]);
  });
});

});

test('pre の内側の details は pre と一緒に閉じる', () => {
  const body =
    '## 概要\n書いた\n\n## 変更内容\n直した\n\n## 関連Issue\n' +
    '- 例\n  <pre>\n  abc\n\n  ```html\n  a ``` b\n  <details>\n  ```\n  </pre>\n\n  Refs #61\n';
  expect(caller.runFormatCheck(body, 'pr')).toEqual({ ok: true, problems: [] });
});


describe('workflow の配線', () => {
  const workflow = readFileSync(path.join(ROOT, '.github/workflows/text-checks.yml'), 'utf8');

  test('本文だけでなくコメント・レビュー・レビューコメントでも起動する', () => {
    for (const trigger of ['issues:', 'pull_request:', 'issue_comment:', 'pull_request_review:', 'pull_request_review_comment:']) {
      expect(workflow).toContain(`  ${trigger}`);
    }
  });

  test('ラベル変更とドラフト変更で古い結果を再検査できる', () => {
    expect(workflow).toContain('types: [opened, edited, reopened, labeled, unlabeled]');
    expect(workflow).toContain('types: [opened, edited, reopened, synchronize, ready_for_review, converted_to_draft]');
    expect(workflow).not.toMatch(/^\s+pull_request_target:/m);
    expect(workflow.match(/types: \[created, edited, deleted\]/g)).toHaveLength(2);
  });

  test('処理の本体は yml に書かず caller の runTextChecks を呼ぶだけにする（テストで動かせるように）', () => {
    expect(workflow).toContain('checks.runTextChecks({ github, core, context: eventContext, env: process.env })');
    expect(workflow).not.toContain('github.rest.issues');
    expect(workflow).not.toContain('core.setFailed');
  });


  test('移行中は既定ブランチの caller が pull_request を理解しなくても検査できる', () => {
    expect(caller.supportsPullRequestTrigger).toBe(true);
    expect(workflow).toContain('supportsPullRequestTrigger');
    expect(workflow).toContain("eventName: 'pull_request_target'");
    expect(workflow).toContain('context: eventContext');
  });

  test('件名・本文は同じ concurrency の鍵にし、base だけの編集は別鍵で検査し直す', () => {
    expect(workflow).toContain("!github.event.changes.body && !github.event.changes.title) && 'meta') || 'body' }}");
    expect(workflow).toContain("github.event.comment.id || github.event.review.id");
    expect(workflow).toContain('issues: write');
    expect(workflow).toContain('pull-requests: write');
  });

  test('PR のコードは取り出さず、secret は2種を環境変数で受けて生の値は子プロセスへ渡さない', () => {
    expect(workflow).toContain('ref: ${{ github.event.repository.default_branch }}');
    expect(workflow).toContain('secrets.PUBLIC_TEXT_EXTRA');
    expect(workflow).toContain('secrets.PUBLIC_TEXT_RULES');
    const callerSource = readFileSync(path.join(ROOT, '.github/scripts/text-checks-caller.cjs'), 'utf8');
    expect(callerSource).toContain('delete env.PUBLIC_TEXT_EXTRA;');
    expect(callerSource).toContain('delete env.PUBLIC_TEXT_RULES;');
  });
});

test('HTML属性値のコメント記号はフェンス例を本文へ戻さない', () => {
  const htmlAttributeComment =
    '## 概要\n書いた\n\n## 変更内容\n直した\n\n## 関連Issue\n' +
    '<div>\n<span title="<!--">HTML の例</span>\n</div>\n\n```md\n## 関連Issue\nRefs #999\n```\n';
  expect(caller.runFormatCheck(htmlAttributeComment, 'pr').problems).toContain(
    '「関連Issue」に #番号 か issue の URL がありません',
  );
});

