// PR のブランチ名と変えたファイルの場所からラベルを足す（#61）。既にあるラベルは消さない。
const BRANCH_LABELS = [
  { prefixes: ['feature/', 'feat/'], label: 'feature', color: '0e8a16' },
  { prefixes: ['bugfix/', 'fix/'], label: 'bugfix', color: 'd73a4a' },
  { prefixes: ['hotfix/'], label: 'hotfix', color: 'b60205' },
  { prefixes: ['chore/', 'refactor/'], label: 'chore', color: '6a5acd' },
  { prefixes: ['docs/'], label: 'documentation', color: '0075ca' },
  { prefixes: ['release/'], label: 'release', color: '5319e7' },
];

const LABEL_COLORS = Object.fromEntries(BRANCH_LABELS.map(({ label, color }) => [label, color]));
Object.assign(LABEL_COLORS, {
  dependencies: '0366d6',
  configuration: 'c5def5',
});

function branchLabels(ref) {
  return BRANCH_LABELS.filter(({ prefixes }) => prefixes.some((prefix) => ref.startsWith(prefix))).map(({ label }) => label);
}

function fileLabels(files) {
  const labels = new Set();
  for (const file of files) {
    if (/\.md$/i.test(file) || file.startsWith('doc/') || file.startsWith('docs/')) labels.add('documentation');
    if (file === 'package.json' || file === 'package-lock.json' || file === '.github/dependabot.yml') labels.add('dependencies');
    if (
      file.startsWith('.github/') ||
      file === 'vercel.json' ||
      file === 'tsconfig.json' ||
      /(^|\/)[^/]*\.config\.[^/]+$/.test(file)
    ) labels.add('configuration');
  }
  return [...labels];
}

async function ensureLabel({ github, owner, repo, label }) {
  try {
    await github.rest.issues.getLabel({ owner, repo, name: label });
    return true;
  } catch (error) {
    if (error.status !== 404) throw error;
  }
  await github.rest.issues.createLabel({ owner, repo, name: label, color: LABEL_COLORS[label] || 'ededed' });
  return true;
}

async function labelPullRequest({ github, core, context }) {
  const pr = context.payload.pull_request;
  if (!pr) return { skipped: 'pull_requestではありません' };
  const owner = context.repo.owner;
  const repo = context.repo.repo;
  const issue_number = pr.number;
  const branch = pr.head?.ref || '';
  const files = await github.paginate(github.rest.pulls.listFiles, {
    owner,
    repo,
    pull_number: issue_number,
    per_page: 100,
  });
  const labels = [...new Set([...branchLabels(branch), ...fileLabels(files.map((file) => file.filename))])];
  if (!labels.length) return { changed: false, labels: [] };

  const current = await github.rest.issues.get({ owner, repo, issue_number });
  const existing = new Set((current.data.labels || []).map((label) => (typeof label === 'string' ? label : label.name)));
  const missing = labels.filter((label) => !existing.has(label));
  if (!missing.length) return { changed: false, labels };

  const added = [];
  const failed = [];
  for (const label of missing) {
    try {
      await ensureLabel({ github, owner, repo, label });
      await github.rest.issues.addLabels({ owner, repo, issue_number, labels: [label] });
      added.push(label);
    } catch (error) {
      // 1つのラベルの失敗で後ろのラベルまで止めない。
      failed.push(label);
      core.warning(`ラベル ${label} の付与に失敗しました: ${error.message}`);
    }
  }
  return { changed: added.length > 0, labels, added, failed };
}

module.exports = { branchLabels, fileLabels, labelPullRequest };
