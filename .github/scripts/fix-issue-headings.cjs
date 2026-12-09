// issue フォームの本文は見出しが1段深くなるため、作成直後に ###→##・####→### へ戻す（#61）。
// fenced code の中は表示される写しではなく入力例なので、見出しとして書き換えない。
function parseFenceLine(line) {
  // CRLF の行末を除いて読む。字下げの深いフェンスもコード例として残す方が、
  // 利用者が書いた例を壊すより安全なので、ここでは空白の数を上限なく見る。
  const logical = line.endsWith('\r') ? line.slice(0, -1) : line;
  const match = logical.match(/^([ ]*)(`{3,}|~{3,})(.*)$/);
  if (!match) return null;
  return { indent: match[1].length, marker: match[2], rest: match[3] };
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
        const closesFence = fenceLine && Math.abs(fenceLine.indent - fence.indent) <= 3 && fenceLine.marker[0] === fence.marker && fenceLine.marker.length >= fence.length && !fenceLine.rest.trim();
        if (closesFence) {
          fence = null;
        }
        return line;
      }
      if (fenceLine) {
        // バッククォートの開きフェンスの info string に ` は入らない。
        if (fenceLine.marker[0] !== '`' || !fenceLine.rest.includes('`')) {
          fence = { indent: fenceLine.indent, marker: fenceLine.marker[0], length: fenceLine.marker.length };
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

// opened の本文と今の本文を行ごとに突き合わせ、作成時から変わっていない行だけを直す。
// 利用者が足した行や書き換えた行は、フォームが出した見出しと区別できないので触らない。
function mergeFixedHeadings(baseBody, currentBody) {
  const base = baseBody || '';
  const current = currentBody || '';
  if (base === current) return fixIssueHeadings(current);
  const baseLines = base.split('\n');
  const currentLines = current.split('\n');
  if (baseLines.length * currentLines.length > 250000) return current;
  const widths = currentLines.length + 1;
  const dp = Array.from({ length: baseLines.length + 1 }, () => new Uint32Array(widths));
  for (let i = baseLines.length - 1; i >= 0; i -= 1) {
    for (let j = currentLines.length - 1; j >= 0; j -= 1) {
      dp[i][j] = baseLines[i] === currentLines[j]
        ? dp[i + 1][j + 1] + 1
        : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const out = [];
  const editable = [];
  let i = 0;
  let j = 0;
  while (i < baseLines.length && j < currentLines.length) {
    if (baseLines[i] === currentLines[j]) {
      out.push(currentLines[j]);
      editable.push(true);
      i += 1;
      j += 1;
    } else if (dp[i][j + 1] >= dp[i + 1][j]) {
      out.push(currentLines[j]);
      editable.push(false);
      j += 1;
    } else {
      i += 1;
    }
  }
  for (; j < currentLines.length; j += 1) {
    out.push(currentLines[j]);
    editable.push(false);
  }
  return fixIssueHeadingLines(out, editable);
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
  const after = mergeFixedHeadings(issue.body || '', before);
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

module.exports = { fixIssueHeadings, mergeFixedHeadings, run };
