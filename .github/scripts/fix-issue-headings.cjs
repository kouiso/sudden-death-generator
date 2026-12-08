// issue フォームの本文は見出しが1段深くなるため、作成直後に ###→##・####→### へ戻す（#61）。
// fenced code の中は表示される写しではなく入力例なので、見出しとして書き換えない。
function parseFenceLine(line) {
  const match = line.match(/^([ ]{0,3})(`{3,}|~{3,})(.*)$/);
  if (!match) return null;
  return { marker: match[2], rest: match[3] };
}

function fixHeadingLine(line) {
  return line.replace(/^([ ]{0,3})(#{3,4})([ \t]+)/, (_match, indent, hashes, space) => `${indent}${hashes.slice(1)}${space}`);
}

function fixIssueHeadingLines(lines, editable) {
  let fence = null;
  return lines
    .map((line, index) => {
      const fenceLine = parseFenceLine(line);
      if (fence) {
        // 閉じフェンスに説明文字は付かない。付いた行はコード例の中身。
        const closesFence = fenceLine && fenceLine.marker[0] === fence.marker && fenceLine.marker.length >= fence.length && !fenceLine.rest.trim();
        if (closesFence) {
          fence = null;
        }
        return line;
      }
      if (fenceLine) {
        // バッククォートの開きフェンスの info string に ` は入らない。
        if (fenceLine.marker[0] !== '`' || !fenceLine.rest.includes('`')) {
          fence = { marker: fenceLine.marker[0], length: fenceLine.marker.length };
        }
        return line;
      }
      return editable[index] ? fixHeadingLine(line) : line;
    })
    .join('\n');
}

function fixIssueHeadings(body) {
  if (!body) return body || '';
  const lines = body.split('\n');
  return fixIssueHeadingLines(lines, lines.map(() => true));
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
