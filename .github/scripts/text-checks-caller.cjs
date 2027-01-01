// issue・PR の本文と、コメント・レビューの公開内容チェックの呼び出し側（#61）。
// 判定は brain #110 の本体の写し（.github/scripts/text-checks/ の Python）に任せ、
// ここでは「対象外の判定」「本体の CLI を --json で呼ぶ」「知らせる文を作る」だけをする。
// 当たった文字そのものや追加の禁止語は、知らせる文にもログにも出さない（本体も規則名だけを返す）。
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const CHECKS_DIR = path.join(__dirname, 'text-checks');
// 組織の既定フォーム・PRテンプレートの見出しを、本体の見出しの別名として渡す設定（brain #135・#139）。
const HEADINGS_CONFIG = path.join(__dirname, '..', 'text-checks.headings.json');
const BOT_LOGIN = 'github-actions[bot]';
const DEFAULT_CONFIG = require('../text-checks.config.json');

function isBotActor(login, config) {
  if (!login) return false;
  return login.endsWith('[bot]') || (config.skipActors || []).includes(login);
}

// 定型文に鍵や攻撃の語が混ざる既知のボット（Dependabot の npm_and_yarn、CodeRabbit の bypassed など）。
// 公開内容チェックの誤検知で普通の投稿が赤になるのを防ぐ。許可した名前だけで、未知のボットや利用者は検査する。
function skipsPublicCheck(login, config) {
  if (!login) return false;
  return (config.skipPublicActors || []).includes(login);
}

function shouldSkipFormat({ kind, author, labels = [], draft = false, title = '' }, config) {
  if (isBotActor(author, config)) return true;
  if (kind === 'pull_request' && draft) return true;
  if (kind === 'issue') {
    if (labels.some((l) => (config.skipIssueLabels || []).includes(l))) return true;
    // 組織の SBI フォームは本文を空にする決まりなので、[SBI] 付きの件名は書き方チェックを飛ばす。
    if ((config.skipIssueTitlePrefixes || []).some((p) => title.startsWith(p))) return true;
  }
  return false;
}

// edited では件名だけの変更でもイベントが来る。件名は [SBI] の書き方チェック対象を左右するため、
// 件名の変更でも本文は同じでも判定をやり直す。base だけの変更でも現在の本文を検査し直し、
// 直前の本文検査が取り消された時に古い通知を残さない。
function hasBodyChange(action, changes) {
  return action !== 'edited' || Boolean(changes && (changes.body || changes.title || changes.base));
}

// 検査した物（本文・コメント・レビュー）ごとに目印の鍵を分ける。
// 同じ鍵にすると、あとから来た無害なコメントの結果が、前のコメントへの指摘を上書きする。
function describeEvent(eventName, p) {
  const base = { action: p.action, labels: [], draft: false, title: '' };
  switch (eventName) {
    case 'issues':
      return {
        ...base,
        kind: 'issue',
        number: p.issue.number,
        body: p.issue.body,
        author: p.issue.user?.login ?? null,
        key: 'public-body',
        checksFormat: true,
        labels: (p.issue.labels || []).map((l) => l.name),
        title: p.issue.title || '',
      };
    case 'pull_request':
    case 'pull_request_target':
      return {
        ...base,
        kind: 'pull_request',
        number: p.pull_request.number,
        body: p.pull_request.body,
        author: p.pull_request.user?.login ?? null,
        key: 'public-body',
        checksFormat: true,
        draft: Boolean(p.pull_request.draft),
      };
    case 'issue_comment':
      return {
        ...base,
        kind: 'comment',
        number: p.issue.number,
        body: p.comment.body,
        author: p.comment.user?.login ?? null,
        key: `public-comment-${p.comment.id}`,
        checksFormat: false,
      };
    case 'pull_request_review':
      return {
        ...base,
        kind: 'review',
        number: p.pull_request.number,
        body: p.review.body,
        author: p.review.user?.login ?? null,
        key: `public-review-${p.review.id}`,
        checksFormat: false,
      };
    case 'pull_request_review_comment':
      return {
        ...base,
        kind: 'review_comment',
        number: p.pull_request.number,
        body: p.comment.body,
        author: p.comment.user?.login ?? null,
        key: `public-review-comment-${p.comment.id}`,
        checksFormat: false,
      };
    default:
      throw new Error(`未対応のイベントです: ${eventName}`);
  }
}

// fork の PR 系イベントでは token が読み取り専用で secret も届かない。
// 通知を書けないことを本文の問題と混ぜないよう、この判定でコメントの読み書きを止める。
function isForkPullRequestEvent(eventName, p) {
  return ['pull_request', 'pull_request_target', 'pull_request_review', 'pull_request_review_comment'].includes(eventName) &&
    Boolean(p.pull_request?.head?.repo?.fork);
}

// 自分（Actions）の目印つき通知だけは検査しない。通知が別の通知を呼ぶのを防ぐため。
// 目印を写した利用者のコメントは検査する（目印が検査回避の抜け道にならないように）。
function isOwnNotification(target, config) {
  if (!['comment', 'review', 'review_comment'].includes(target.kind)) return false;
  return target.author === BOT_LOGIN && (target.body || '').startsWith(`${config.marker}:`);
}

// 依頼元から受け取る追加の正規表現は、公開リポに置けないので secret PUBLIC_TEXT_RULES に JSON で置く。
// 形: [{"id":"customer","pattern":"...","flags":"i"}]。無ければ "none"（組み込みの規則だけで判定する）。
// 読めない時は "unreadable" にして検査を赤にする。理由はログに出さない（規則の中身が漏れないように）。
function loadOwnerRules(raw) {
  if (raw === undefined || raw === null || raw === '') return { status: 'none', rules: [] };
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return { status: 'unreadable', rules: [] };
    const rules = parsed.map((r) => {
      if (typeof r?.id !== 'string' || !r.id || typeof r.pattern !== 'string') throw new Error('shape');
      const flags = [...new Set(`${typeof r.flags === 'string' ? r.flags : ''}g`)].join('');
      return { id: r.id, regex: new RegExp(r.pattern, flags) };
    });
    return { status: 'ok', rules };
  } catch {
    return { status: 'unreadable', rules: [] };
  }
}

// 当たった文字は返さない。公開リポのログと通知に、規則が守ろうとした語そのものが載るため。
function runOwnerRules(text, owner) {
  if (owner.status === 'unreadable') return [{ rule: '持ち主の規則を読めません', line: null, count: 1 }];
  const hits = [];
  // Python の splitlines と同じ区切りにそろえる。ずれると組み込み規則と持ち主の規則で行番号が違う。
  (text || '').split(/\r\n|\r|\n|\v|\f|\x1c|\x1d|\x1e|\x85|\u2028|\u2029/).forEach((line, i) => {
    owner.rules.forEach(({ regex }, ruleIndex) => {
      regex.lastIndex = 0;
      const count = [...line.matchAll(regex)].filter((m) => m[0] !== '').length;
      // id 自体に顧客名や秘密の名前が入っていても公開コメントへ出ないよう、通知は番号だけにする。
      if (count) hits.push({ rule: `持ち主の規則 ${ruleIndex + 1} 番目`, line: i + 1, count });
    });
  });
  return hits;
}

// 目印を真似た利用者のコメントを公式の結果と取り違えないよう、更新できるのは Actions のコメントだけにする。
function isOwnComment(comment) {
  return comment && comment.user && comment.user.login === BOT_LOGIN;
}

function findMarkedComment(comments, marker) {
  return comments.find((c) => isOwnComment(c) && (c.body || '').startsWith(`${marker}\n`));
}

// 同じ目印のコメントがあれば内容が違う時だけ更新し、無ければ「要確認」の時だけ新規に作る。
async function upsertComment({ github, owner, repo, number, existing, marker, text, ok }) {
  const found = findMarkedComment(existing, marker);
  if (found) {
    if (found.body === text) return 'none';
    await github.rest.issues.updateComment({ owner, repo, comment_id: found.id, body: text });
    return 'updated';
  }
  if (ok) return 'none';
  await github.rest.issues.createComment({ owner, repo, issue_number: number, body: text });
  return 'created';
}

// 消えたコメントへの指摘は残す意味がない。消せるのは Actions 自身の目印つきコメントだけ。
async function deleteMarkedComment({ github, owner, repo, existing, marker }) {
  const found = findMarkedComment(existing, marker);
  if (!found) return false;
  await github.rest.issues.deleteComment({ owner, repo, comment_id: found.id });
  return true;
}

// 対象外に切り替わった後も、対象だった頃の指摘コメントが残り続けると誤解を招くので、この文で書き換える。
function skippedFormatText(config) {
  return `${config.marker}:format\n書き方チェック: 対象外（ボット・下書き・対象外ラベル・対象外の件名のため検査していません）`;
}

// 許可したボットの投稿は公開内容チェックの対象外。前の版で付いた指摘が残っていたら、この文に書き換える。
function skippedPublicText(config, key) {
  return `${config.marker}:${key}\n公開内容チェック: 対象外（定型文を書く既知のボットの投稿のため検査していません）`;
}

// secret の中身（1行1語、# で始まる行は注釈）を runner の一時ファイルに書き、そのパスを返す。未設定なら null。
function writeExtraFile(raw, dir) {
  if (!raw?.trim()) return null;
  const file = path.join(dir, `public-text-extra-${process.pid}.txt`);
  fs.writeFileSync(file, raw.endsWith('\n') ? raw : `${raw}\n`, { mode: 0o600 });
  return file;
}

function runCli(script, args, text, extraFile) {
  const env = { ...process.env };
  // 生の secret は本体の子プロセスへ渡さない。禁止語は一時ファイルのパスだけ、持ち主の規則は JS 側で評価する。
  delete env.PUBLIC_TEXT_EXTRA;
  delete env.PUBLIC_TEXT_RULES;
  delete env.PUBLIC_TEXT_EXTRA_FILE;
  delete env.TEXT_CHECKS_CONFIG;
  if (extraFile) env.PUBLIC_TEXT_EXTRA_FILE = extraFile;
  return spawnSync('python3', [path.join(CHECKS_DIR, script), ...args, '--json'], {
    input: text || '',
    encoding: 'utf8',
    env,
  });
}

// 公開内容チェック。本文が空（終了コード 2）は書いてはいけないものが無いので OK とする。
// ownerRules は loadOwnerRules の結果。省くと組み込みの規則と追加の禁止語だけで判定する。
function runPublicCheck(text, { extraFile = null, ownerRules = { status: 'none', rules: [] } } = {}) {
  const r = runCli('public_text_check.py', [], text, extraFile);
  if (r.status !== 0 && r.status !== 1 && r.status !== 2) {
    throw new Error(`public_text_check.py が終了コード ${r.status} で止まりました`);
  }
  const base = r.status === 2 ? { hits: [], notices: [] } : JSON.parse(r.stdout);
  // 本文が空でも、持ち主の規則が読めない時は赤にする（黙って素通りさせない）。
  const ownerHits = r.status === 2 && ownerRules.status !== 'unreadable' ? [] : runOwnerRules(text, ownerRules);
  const hits = [...base.hits, ...ownerHits];
  return { ok: hits.length === 0, hits, notices: base.notices };
}

// 書き方チェック。kind は issue か pr。既定ではこのリポの見出しの設定を渡す。configFile: null で本体の既定だけで判定する。
function runFormatCheck(text, kind, { configFile = HEADINGS_CONFIG } = {}) {
  const args = ['--kind', kind, ...(configFile ? ['--config', configFile] : [])];
  const r = runCli('format_check.py', args, text || '', null);
  if (r.status !== 0 && r.status !== 1) throw new Error(`format_check.py が終了コード ${r.status} で止まりました`);
  const data = JSON.parse(r.stdout);
  return { ok: data.ok, problems: data.problems };
}

// 規則ごとにまとめる（同じ規則が何行にも当たったら1行にする）。
function groupHits(hits) {
  const byRule = new Map();
  for (const h of hits) {
    const g = byRule.get(h.rule) || { rule: h.rule, count: 0, lines: [] };
    g.count += h.count;
    if (h.line !== null) g.lines.push(h.line);
    byRule.set(h.rule, g);
  }
  return [...byRule.values()];
}

const GITHUB_COMMENT_LIMIT = 65536;

function capComment(text) {
  if (text.length <= GITHUB_COMMENT_LIMIT) return text;
  const note = '\n…（GitHub のコメント上限を超えるため後ろを省略）';
  return `${text.slice(0, GITHUB_COMMENT_LIMIT - note.length)}${note}`;
}

function formatReport(kind, result, config, key = kind) {
  const marker = `${config.marker}:${key}`;
  if (kind === 'public') {
    const notices = (result.notices || []).map(
      (n) => `- ${n.rule}: ${n.count}件、${n.line}行目（止めない。書いてよいか確かめる）`,
    );
    if (result.ok) {
      return capComment([
        `${marker}\n公開内容チェック: OK（当たった規則はありません）`,
        ...(notices.length ? ['注意だけで通す形が見つかりました。', ...notices] : []),
      ].join('\n'));
    }
    const groups = groupHits(result.hits);
    const build = (rows) => [
      marker,
      '公開内容チェック: 要確認',
      '公開リポに書いてはいけない形の文字が見つかりました。当たった文字はここには書きません。本文を直してください。',
      ...rows,
      ...(notices.length ? ['注意だけで通す形も見つかりました。', ...notices] : []),
    ].join('\n');
    const rows = groups.map((g) =>
      g.lines.length ? `- ${g.rule}: ${g.count}件、${g.lines.join('・')}行目` : `- ${g.rule}`,
    );
    const full = build(rows);
    if (full.length <= GITHUB_COMMENT_LIMIT) return full;
    // 行番号を全部並べると 65,536 文字の上限を超えることがある。規則名と件数は残し、
    // 行番号だけを省略して通知自体は必ず作れる形にする。
    const compactRows = groups.map((g) => `- ${g.rule}: ${g.count}件、行番号は通知の上限を超えるため省略`);
    return capComment(build(compactRows));
  }
  if (result.ok) return `${marker}\n書き方チェック: OK`;
  return capComment([marker, '書き方チェック: 足りない項目があります', ...result.problems.map((p) => `- ${p}`)].join('\n'));
}

// 通知を書けない時（fork のレビュー系イベントや Dependabot は GITHUB_TOKEN が読み取り専用）に、
// 例外で止めず規則名と行番号だけを警告に残す。検査の結果（赤）は呼び出し側が必ず setFailed にする。
async function writeNotification({ core, upsert, key, text, ok }) {
  try {
    await upsert(key, text, ok);
    return true;
  } catch (error) {
    const lines = text.split('\n').slice(1).join(' ');
    core.warning(`通知コメントを書けませんでした（${error?.status ?? 'error'}）。${lines}`);
    return false;
  }
}

// workflow から呼ぶ入口。イベントの対象を決め、検査して、通知を作る・更新する・消す。
async function runTextChecks({ github, core, context, env = process.env, config = DEFAULT_CONFIG }) {
  const { owner, repo } = context.repo;
  const p = context.payload;

  const target = describeEvent(context.eventName, p);
  if (isOwnNotification(target, config)) {
    core.info('Skip: notification comment written by this workflow.');
    return;
  }
  if (!hasBodyChange(target.action, p.changes)) {
    core.info('本文・件名・base の変更が無い編集なので、本文の検査はしません。');
    return;
  }

  const suppressCommentWrites = isForkPullRequestEvent(context.eventName, p);
  const existing = suppressCommentWrites ? [] : await github.paginate(github.rest.issues.listComments, {
    owner, repo, issue_number: target.number, per_page: 100,
  });

  // 消えたコメントを検査しても直しようがない。残っている指摘は自分の通知だけなので消す。
  if (target.action === 'deleted') {
    let removed = false;
    try {
      removed = await deleteMarkedComment({
        github, owner, repo, existing, marker: `${config.marker}:${target.key}`,
      });
    } catch (error) {
      // 消えた本人の投稿はもう公開されていない。fork などで通知だけ消せない時に
      // 検査を赤くすると、直せない利用者側の操作を何度も赤くするだけなので警告に留める。
      core.warning(`通知コメントを消せませんでした（${error?.status ?? 'error'}）。`);
    }
    core.info(removed ? 'Deleted the notification for the removed comment.' : 'The comment was removed; no notification existed.');
    return;
  }

  const upsert = async (key, text, ok) => {
    if (suppressCommentWrites) {
      // fork では通知を書こうとしても必ず権限不足になる。規則名と行番号だけ警告へ出し、
      // 権限不足そのものを本文の問題と誤解させない。
      if (!ok) core.warning(`fork PR: 通知コメントは書けません。${text.split('\n').slice(1).join(' ')}`);
      return 'fork-skipped';
    }
    return upsertComment({
      github, owner, repo, number: target.number, existing,
      marker: `${config.marker}:${key}`, text, ok,
    });
  };

  const failures = [];
  const notify = async ({ key, text, ok }) => {
    const written = await writeNotification({ core, upsert, key, text, ok });
    // OK への更新に失敗したまま緑にすると、公開の古い『要確認』が残る。
    // fork では create/update が権限で落ちることがあるが、その場合も静かに通さない。
    if (!written) failures.push('通知コメントを書けません');
  };

  if (skipsPublicCheck(target.author, config)) {
    core.info('公開内容チェックは対象外のボットの投稿です。');
    await notify({ key: target.key, text: skippedPublicText(config, target.key), ok: true });
  } else {
    const extraFile = writeExtraFile(env.PUBLIC_TEXT_EXTRA, env.RUNNER_TEMP);
    const ownerRules = loadOwnerRules(env.PUBLIC_TEXT_RULES);
    if (ownerRules.status === 'none') core.info('owner rules not supplied');
    // fork の PR のレビュー系イベントは secret が空で届くので、追加の禁止語と持ち主の規則が効いていないことをログに残す。
    if (p.pull_request?.head?.repo?.fork && !env.PUBLIC_TEXT_EXTRA && ownerRules.status === 'none') {
      core.warning('fork PR: secrets are not supplied, so extra forbidden words and owner rules were not applied.');
    }
    if (ownerRules.status === 'unreadable') core.warning('owner rules unreadable');

    const pub = runPublicCheck(target.body, { extraFile, ownerRules });
    await notify({ key: target.key, text: formatReport('public', pub, config, target.key), ok: pub.ok });
    if (!pub.ok) failures.push(`公開内容チェック: ${groupHits(pub.hits).map((g) => g.rule).join(', ')}`);
  }

  if (target.checksFormat) {
    if (!shouldSkipFormat(target, config)) {
      const fmt = runFormatCheck(target.body, target.kind === 'issue' ? 'issue' : 'pr');
      await notify({ key: 'format', text: formatReport('format', fmt, config), ok: fmt.ok });
      if (!fmt.ok) failures.push(`書き方チェック: ${fmt.problems.length}件不足`);
    } else {
      await notify({ key: 'format', text: skippedFormatText(config), ok: true });
    }
  }

  if (failures.length > 0) core.setFailed(failures.join(' / '));
  else core.info('All text checks passed.');
}

module.exports = {
  CHECKS_DIR,
  HEADINGS_CONFIG,
  BOT_LOGIN,
  isBotActor,
  skipsPublicCheck,
  shouldSkipFormat,
  hasBodyChange,
  describeEvent,
  isForkPullRequestEvent,
  isOwnNotification,
  loadOwnerRules,
  runOwnerRules,
  isOwnComment,
  findMarkedComment,
  upsertComment,
  deleteMarkedComment,
  skippedFormatText,
  skippedPublicText,
  writeNotification,
  runTextChecks,
  writeExtraFile,
  runPublicCheck,
  runFormatCheck,
  groupHits,
  formatReport,
  supportsPullRequestTrigger: true,
};
