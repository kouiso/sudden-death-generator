import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// review-pr skill は「AI がそのまま投稿する」方針に直した。旧方針の語や存在しない参照が
// 戻ると、人に聞いて止まる手順や読めないファイルが復活するので、文書の側を機械で見張る。
const skillDir = join(process.cwd(), ".claude", "skills", "review-pr");
const files = [
  join(skillDir, "SKILL.md"),
  join(skillDir, "assets", "coverage-denominator.sh"),
  join(skillDir, "assets", "spec-fetch-coverage.sh"),
];

const readAll = () => files.map((path) => ({ path, text: readFileSync(path, "utf8") }));

describe("review-pr skill", () => {
  it("リポジトリに無いファイルを参照しない", () => {
    const missing = ["REVIEW.md", "review-pr.md", "code-review.md"].filter((name) =>
      readAll().some(({ text }) => text.includes(name)),
    );
    expect(missing).toEqual([]);
  });

  it("assets 配下の参照先が実在する", () => {
    const skill = readFileSync(files[0] ?? "", "utf8");
    const referenced = [...skill.matchAll(/\$\{CLAUDE_SKILL_DIR\}\/(assets\/[\w.-]+)/g)].map(
      (match) => match[1] ?? "",
    );
    expect(referenced.length).toBeGreaterThan(0);
    expect(referenced.filter((rel) => !existsSync(join(skillDir, rel)))).toEqual([]);
  });

  it("下書き（pending review）の取得・書き換え・削除の手順が残っていない", () => {
    const stale = [
      "states: PENDING",
      "states:PENDING",
      "updatePullRequestReviewComment",
      "deletePullRequestReviewComment",
      "existing-draft",
      "既存 draft",
    ].filter((word) => readAll().some(({ text }) => text.includes(word)));
    expect(stale).toEqual([]);
  });

  it("Approve は審査した head に固定し、取得失敗時の続行条件が一意に読める", () => {
    const skill = readFileSync(files[0] ?? "", "utf8");
    expect(skill).toContain("commit_id: <Phase 1 で保存した headRefOid>");
    expect(skill).not.toContain("`GAPS_PRESENT` → do NOT post");
    expect(skill).toContain("全部試しても取れんかった時だけ Phase 1.5b");
  });

  it("人に聞いて止まる手順（AskUserQuestion・A/B/C/D の選択肢）が手順側に残っていない", () => {
    const skill = readFileSync(files[0] ?? "", "utf8");
    // Origin 節は過去の出来事の記録なので、手順の判定からは「Origin:」で始まる段落を除く。
    const procedure = skill
      .split(/\n\n/)
      .filter((block) => !block.startsWith("Origin:"))
      .join("\n\n");
    expect(procedure).not.toContain("AskUserQuestion");
    expect(procedure).not.toMatch(/A\/B\/C\/D/);
    for (const { path, text } of readAll().slice(1)) {
      expect(text, path).not.toContain("AskUserQuestion");
    }
  });
});
