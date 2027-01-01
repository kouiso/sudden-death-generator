# AGENTS.md

## Overview

sudden-death-generator - kouiso プロジェクト。「突然の死」AA をリアルタイム生成する静的サイト。
サーバーは無く、Vite でビルドした静的アセットをそのまま配信する（Vercel）。

## Development

### Language & Frameworks

- TypeScript
- Preact
- Vite（バンドラ）

### Setup

```bash
npm ci
```

`npm test` には `.github/scripts/text-checks.test.mjs` も入る。issue・PR 本文検査の本体が Python 3 のため、`python3` が PATH に必要。検査の対象・secret・写しの更新手順は `doc/text-checks.md` を見る。

### Code Style

- 日本語でコメント・ドキュメントを記述（コメントは「なぜ」を書く）
- 既存コードスタイルに従う
- `src/core/` はビジネスロジックを純粋関数として置く場所。UI (`src/component/`, `src/app.tsx`)
  から状態を持ち込まない（UI の import は oxlint が止める）

### Commands

```bash
npm run dev        # 開発サーバー (http://localhost:5173)
npm run build      # 本番ビルド
npm run preview    # 本番ビルドをローカルで確認
npm run lint       # oxlint
npm run typecheck  # tsc --noEmit
npm test           # vitest run
npm run test:e2e   # Playwright (ローカル: 初回のみ `npx playwright install chromium`)
```

クラウド環境には固定版と異なる Chromium が入っていて既定の起動先が存在しないため、`PW_CHROMIUM_PATH` で実行ファイルを指す。
設定は Playwright 1.65.0 が管理するブラウザのリビジョン 1254（Google Chrome for Testing 158 系）を前提にしているが、クラウドイメージにはリビジョン 1243 の Chromium しか入っていない。イメージが変わったらこのパスも更新すること:

```bash
PW_CHROMIUM_PATH=/opt/pw-browsers/chromium-1243/chrome-linux64/chrome npm run test:e2e -- --trace off
```

`--trace off` は全テストでトレースを記録する CPU コストをクラウドの作業場で避けるため。失敗を調べるときは、その 1 テストだけを `--trace on` で再実行する。

### Font subset の再生成

`public/font/sd-symbols.woff2` は罫線・矢印の表示崩れ対策のサブセットフォント。
再生成する場合:

```bash
pip install fonttools brotli
bash script/subset-font.sh /path/to/NotoSansMonoCJKjp-Regular.otf
```

ソースフォントの取得元は `script/subset-font.sh` のコメントを参照。

## 共通 skill の読み替え

- レビューの手順: `.claude/skills/review-pr/SKILL.md`
- 手元の検査: `npm run lint && npm run typecheck && npm test && npm run build`
- PR の base: `main`
- `self-review` と `pr-self-comment` は、社内の共通の手順の写し。ここでは直さない

## GitHub Project での作業管理

- この repo のボードの設定は `.github/scrum-board.yml` にある
- 手順は global skill `scrum-board` に従う
