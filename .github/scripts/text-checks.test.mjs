// text-checks のテスト（#61）。判定の本体は brain #110 の写し（Python）で、ここでは
// ①写しが元のコミットから一字もずれていないこと、②写しが本体と同じ結果を返すこと（本体の examples）、
// ③呼び出し側（text-checks-caller.cjs）が規則名だけを返し、当たった文字や追加の語を出さないことを確かめる。
// 秘密の形の例は、検査ツールに本物と間違われないよう文字をつないで作る（どれも作り物）。
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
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
    const body = '## なぜ欲しいか（必須）\n\n### 背景\n書いた。\n\n### どうなったら終わりか（必須）\n- 通る\n';
    expect(caller.runFormatCheck(body, 'issue')).toEqual({ ok: true, problems: [] });
  });

  test('HTMLコメントの中だけにある issue 参照は数えない', () => {
    const pr = '## 概要\n書いた。\n## 変更内容\n直した。\n## 関連Issue\n説明だけ。\n<!-- Refs #123 -->\n';
    const r = caller.runFormatCheck(pr, 'pr', CORE);
    expect(r.ok).toBe(false);
    expect(r.problems).toContain('「関連Issue」に #番号 か issue の URL がありません');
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

  test('知らせる文には規則の名前と行だけを書き、当たった文字は書かない', () => {
    const text = FAKE.メールアドレス;
    const report = caller.formatReport('public', caller.runPublicCheck(text), config);
    expect(report.startsWith(`${config.marker}:public\n`)).toBe(true);
    expect(report).toContain('- メールアドレス: 1件、1行目');
    expect(report).not.toContain('example.com');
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
    expect(caller.hasBodyChange('edited', { title: { from: 'old' } })).toBe(false);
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
    expect(issue).toMatchObject({ kind: 'issue', number: 5, key: 'public-body', checksFormat: true, labels: ['bug'] });

    const pr = caller.describeEvent('pull_request_target', {
      action: 'edited',
      pull_request: { number: 6, body: 'b', user, draft: true },
    });
    expect(pr).toMatchObject({ kind: 'pull_request', number: 6, key: 'public-body', checksFormat: true, draft: true });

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
});

describe('GitHub noreply メールの扱い', () => {
  test('noreply は個人のメールではないので通し、通常のアドレスは止める', () => {
    expect(caller.runPublicCheck('12345+user@users.noreply.github.com').ok).toBe(true);
    expect(caller.runPublicCheck('user@noreply.github.com').ok).toBe(true);
    expect(caller.runPublicCheck('user@noreply.github.com.evil.jp').ok).toBe(false);
    expect(caller.runPublicCheck('someone@company.co.jp').ok).toBe(false);
  });

  test('許可したアドレスを外しても行番号がずれない', () => {
    const r = caller.runPublicCheck('a@noreply.github.com\nx@company.co.jp');
    expect(r.hits.map((h) => h.line)).toEqual([2]);
  });

  test('noreply の例外はメール規則だけで、禁止語や鍵の形は残る', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'text-checks-'));
    const file = caller.writeExtraFile('Acme', dir);
    const r = caller.runPublicCheck('Acme@noreply.github.com', { extraFile: file });
    expect(r.ok).toBe(false);
    expect(r.hits.map((h) => h.rule)).toContain('追加の禁止語 1 番目');
    rmSync(dir, { recursive: true, force: true });
    expect(caller.runPublicCheck(`${join('gh', 'p_', 'abcdefghijkl')}@noreply.github.com`).ok).toBe(false);
  });
});

describe('workflow の配線', () => {
  const workflow = readFileSync(path.join(ROOT, '.github/workflows/text-checks.yml'), 'utf8');

  test('本文だけでなくコメント・レビュー・レビューコメントでも起動する', () => {
    for (const trigger of ['issues:', 'pull_request_target:', 'issue_comment:', 'pull_request_review:', 'pull_request_review_comment:']) {
      expect(workflow).toContain(`  ${trigger}`);
    }
  });

  test('ラベル変更とドラフト変更で古い結果を再検査できる', () => {
    expect(workflow).toContain('types: [opened, edited, reopened, labeled, unlabeled]');
    expect(workflow).toContain('types: [opened, edited, reopened, ready_for_review, converted_to_draft]');
    expect(workflow.match(/types: \[created, edited, deleted\]/g)).toHaveLength(2);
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
