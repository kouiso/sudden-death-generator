// PR を作った人を担当者へ付ける（#61）。bot の PR は対象外。
// 付け外しに失敗しても workflow を赤くせず、後続の自動化を止めない。
function isBotPullRequest(user) {
  const login = user?.login || '';
  return user?.type === 'Bot' || login.endsWith('[bot]');
}

async function assignPullRequestAuthor({ github, core, context }) {
  const pr = context.payload.pull_request;
  if (!pr) return { skipped: 'pull_requestではありません' };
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
  try {
    await github.rest.issues.addAssignees({ owner, repo, issue_number, assignees: [author] });
    return { changed: true, assignee: author };
  } catch (error) {
    core.warning(`PR作成者の担当者設定に失敗しました: ${error.message}`);
    return { changed: false, assignee: author, failed: true };
  }
}

module.exports = { assignPullRequestAuthor, isBotPullRequest };
