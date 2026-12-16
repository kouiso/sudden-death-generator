// PR を作った人を担当者へ付ける（#61）。bot の PR は対象外。
// 付け外しに失敗しても workflow を赤くせず、後続の自動化を止めない。
function isBotPullRequest(user) {
  const login = user?.login || '';
  return user?.type === 'Bot' || login.endsWith('[bot]');
}

async function authorWasUnassignedAfterLatestReopen({ github, owner, repo, issueNumber, author }) {
  const events = await github.paginate(github.rest.issues.listEventsForTimeline, {
    owner,
    repo,
    issue_number: issueNumber,
    per_page: 100,
  });
  let latestUnassigned = -1;
  let latestReopened = -1;
  events.forEach((event, index) => {
    if (event.event === 'unassigned' && event.assignee?.login === author) latestUnassigned = index;
    if (event.event === 'reopened') latestReopened = index;
  });
  return latestUnassigned > latestReopened;
}

async function assignPullRequestAuthor({ github, core, context }) {
  const pr = context.payload.pull_request;
  if (!pr) return { skipped: 'pull_requestではありません' };
  // fork の pull_request は token が読み取り専用なので、担当者 API へ進むと必ず失敗の警告になる。
  if (pr.head?.repo?.fork) return { skipped: 'forkのPRです' };
  const author = pr.user?.login;
  if (!author || isBotPullRequest(pr.user)) return { skipped: 'botのPRです' };
  const owner = context.repo.owner;
  const repo = context.repo.repo;
  const issue_number = pr.number;
  let current;
  try {
    current = await github.rest.issues.get({ owner, repo, issue_number });
  } catch (error) {
    core.warning(`PR作成者の担当者確認に失敗しました: ${error.message}`);
    return { changed: false, assignee: author, failed: true };
  }
  if ((current.data.assignees || []).some((user) => user.login === author)) {
    return { changed: false, assignee: author };
  }
  if (context.payload.action === 'synchronize') {
    let unassigned;
    try {
      unassigned = await authorWasUnassignedAfterLatestReopen({ github, owner, repo, issueNumber: issue_number, author });
    } catch (error) {
      // 履歴を読めないまま付け直すと、人が外した担当を自動化が元へ戻すことがある。
      core.warning(`担当者履歴の確認に失敗しました: ${error.message}`);
      return { skipped: '担当者履歴を確認できません', failed: true };
    }
    // synchronize は競合解消後の初回だけでなく通常の push でも来る。人が外した担当を自動化で戻さない。
    if (unassigned) return { skipped: '作成者は手で担当から外されています' };
  }
  try {
    await github.rest.issues.addAssignees({ owner, repo, issue_number, assignees: [author] });
    return { changed: true, assignee: author };
  } catch (error) {
    core.warning(`PR作成者の担当者設定に失敗しました: ${error.message}`);
    return { changed: false, assignee: author, failed: true };
  }
}

module.exports = { assignPullRequestAuthor, isBotPullRequest };
