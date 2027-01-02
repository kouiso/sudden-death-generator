# issue・PR 本文とコメントの自動検査

#61 で入れる検査の運用メモ。 workflow は `.github/workflows/text-checks.yml`、呼び出し側は `.github/scripts/text-checks-caller.cjs`（処理の本体は `runTextChecks`。yml には書かず、偽の github・core を渡すテストで動かす）、判定の本体は `.github/scripts/text-checks/` にある。

## 検査するもの

- issue と PR の本文: 書き方チェックと公開内容チェック
- issue コメント、PR の会話コメント、レビュー本文、レビューコメント: 公開内容チェック

公開内容チェックは、`.github/text-checks.config.json` の `skipPublicActors` に書いた既知のボット（Dependabot・CodeRabbit・`github-actions[bot]`）の投稿では動かさない。Dependabot の定型文の `npm_and_yarn`、CodeRabbit の定型文の `bypassed` が鍵・攻撃の規則に当たって赤になるため。`github-actions[bot]` は、Renovate の PR 本文で誤検知するため。Vercel・Devin・Codex の投稿は利用者の投稿と同じく検査する。ここに無い投稿者は、未知のボットも含めて検査する。

公開内容チェックでは、当たった文字そのものをコメントやログへ出さない。出るのは規則名または規則番号、行番号、件数だけ。本文やコメントの自動編集・自動削除はしない。

## 秘密情報の渡し方

どちらも未設定でも組み込み規則だけで動く。値は公開リポへ書かず、GitHub Actions の secret に置く。

| secret | 中身 | 用途 |
| --- | --- | --- |
| `PUBLIC_TEXT_EXTRA` | 1行1語。`#` で始まる行は注釈 | 追加の禁止語 |
| `PUBLIC_TEXT_RULES` | `[{"id":"rule-a","pattern":"...","flags":"i"}]` 形の JSON 配列 | 依頼元から受け取る追加の正規表現 |

`PUBLIC_TEXT_RULES` の `id` は管理者が規則を区別するための名前。公開通知には id ではなく「持ち主の規則 N 番目」だけを出す。JSON が読めない場合は検査を赤にする。黙って規則なしで通さない。

## 実行イベントと権限

- `issues` / `pull_request`: 本文の作成・編集・再オープン・push。ラベル変更とドラフト変更でも古い結果を見直す。public repository では `pull_request_target` が既定で止まるため `pull_request` を使う。
- `issue_comment`: 会話コメントの作成・編集・削除。GitHub の仕様で既定ブランチの workflow が動く。削除時は残っている自分の通知だけを消す。
- `pull_request_review` / `pull_request_review_comment`: レビュー本文とレビューコメント。レビューコメントの削除時は残っている自分の通知だけを消す。fork では GitHub の仕様で secret と書き込み権限が効かない。組み込み規則では検査し、通知は書かず、本文の問題がある時だけ規則名と行番号を workflow の警告に出して検査を赤にする。通知を書けないことだけでは赤にしない。どのイベントでも PR 側コードは checkout しない。

## 本体の写しの更新

本体は kouiso/brain#110 の Python スクリプトの写し。写した commit と各ファイルの sha256 は `.github/text-checks.source.json` に記録する。手で直すと `.github/scripts/text-checks.test.mjs` のずれ検査が落ちる。直す時は brain 側を直して upstream へ入れ、その commit で写し直す。いまの写しは kouiso/brain main の commit `e0de835` から写している。

## 手元での確認

`npm test` には `.github/scripts/text-checks.test.mjs` も入る。本体を Python で起動するため、`python3` が PATH に必要。
