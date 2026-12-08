// issue フォームの本文は見出しが1段深くなるため、作成直後に ###→##・####→### へ戻す（#61）。
// fenced code の中は表示される写しではなく入力例なので、見出しとして書き換えない。
function fixIssueHeadings(body) {
  if (!body) return body || '';
  let fence = null;
  return body
    .split('\n')
    .map((line) => {
      const fenceMatch = line.match(/^\s*(`{3,}|~{3,})/);
      if (fence) {
        // 閉じフェンスに説明文字は付かない。付いた行はコード例の中身。
        const closesFence = fenceMatch && fenceMatch[1][0] === fence.marker && fenceMatch[1].length >= fence.length && !line.slice(fenceMatch[1].length).trim();
        if (closesFence) {
          fence = null;
        }
        return line;
      }
      if (fenceMatch) {
        fence = { marker: fenceMatch[1][0], length: fenceMatch[1].length };
        return line;
      }
      return line.replace(/^([ \t]{0,3})(#{3,4})([ \t]+)/, (_match, indent, hashes, space) => `${indent}${hashes.slice(1)}${space}`);
    })
    .join('\n');
}

async function run({ github, core, context }) {
  const issue = context.payload.issue;
  if (!issue) {
    core.info('issues イベントではないため何もしません');
    return { changed: false };
  }
  // opened の payload は作成時の写しなので、書き込む直前に今の本文を取り直す。
  // 利用者の追記を作成時の本文で上書きしないため。
  const current = await github.rest.issues.get({
    owner: context.repo.owner,
    repo: context.repo.repo,
    issue_number: issue.number,
  });
  const before = current.data.body || '';
  const after = fixIssueHeadings(before);
  if (after === before) {
    core.info('見出しの段に変更はありません');
    return { changed: false };
  }
  await github.rest.issues.update({
    owner: context.repo.owner,
    repo: context.repo.repo,
    issue_number: issue.number,
    body: after,
  });
  core.info(`issue #${issue.number} の見出しを1段戻しました`);
  return { changed: true };
}

module.exports = { fixIssueHeadings, run };
