# Flashcards

Flashcards is a Core LearnHarness plugin for file-based fact-card generation, hand-written cards, and spaced review with FSRS-6. Generated cards and review history belong to the plugin. It does not read or write a shared knowledge graph. **No Anki integration.**

## Core plugin and source reference

Enable Flashcards in **Settings → Core plugins**. The app supplies and updates its code; writable records live under `<learning data>/core-plugin-data/flashcards/`. This source project is reference material, not an installable Community copy: `flashcards` is a reserved Core ID even when the Core plugin is disabled or missing.

The host must provide `mountMarkdown`, `mountTree`, page-body `openSurface`, `mountButton`, `mountSettingsRows`, `mountModelPicker`, `mountThinkingPicker`, document conversion through `ctx.documents.toMarkdown`, and `ctx.workers`. A version string alone does not establish capabilities. Without document conversion, only file generation is unavailable; manual cards and existing reviews remain available.

## Build

This JavaScript project needs no `.sdk/` or SDK generation. With development dependencies available, run from this folder:

```sh
npm run build
```

The build writes to this project's `dist/`, bundling the frontend and CommonJS backend and copying the manifest, styles, and licenses. It does not install or enable a Core plugin.

## Use

Open Flashcards from its stacked-card icon in the sidebar. **Generate from file…** converts one selected PDF or text file to Markdown, shows a preflight estimate, and starts model work only after confirmation. Generation follows the cheap model slot unless you set a plugin-specific model override; model calls can incur cost. Each completed chunk adds missing cues without replacing edited cards or resetting schedules. Accepted work continues after navigation; failed chunks require an explicit retry.

First-generation cards join a deck named after the file. The converted Markdown is retained for retry and duplicate-file detection. Reopening the same filename and content opens its existing deck; changed content creates a new deck.

### Write cards by hand

The **+** next to a deck's settings opens **Create card**. Enter a name, question, and answer to create a plugin-owned card. The **+** on an active card target opens **Add cue** and adds another question/answer to its existing schedule. Manual creation needs no configured model and makes no model calls.

### Library and review

The library has searchable decks, targets, and cues. Create and rename decks, edit cards, add memberships, and delete selected plugin content. Cards can appear in multiple decks while keeping one schedule and review history. Deleting Flashcards content never changes conversation transcripts or plans.

Review a deck or selection by attempting recall, revealing the answer, then rating **Again**, **Hard**, **Good**, or **Easy**. Flashcards uses deterministic FSRS-6 intervals, a 90% retention target, and a per-deck daily introduction limit; due reviews are not capped. **Practice** offers a read-only retrieval round over selected cards and does not change their schedule.

### Generate from a file

The converter supports text formats and PDFs, with limits shown by the host. PDF conversion does not OCR image-only pages. Converted Markdown is chunked within the configured source-text budget; each chunk runs as a validated worker task. Results apply independently, and cancellation prevents new additions while retaining already accepted cards. The plugin keeps no original upload, only converted Markdown under its own data directory.

## Generation prompts

[`src/generation-prompts.cjs`](src/generation-prompts.cjs) holds the file-generation task, card-writing guidance, input-safety rules, and result format. [`src/file-generation.cjs`](src/file-generation.cjs) validates and chunks the converted Markdown. Results contain atomic facts and question/answer cues; they are stored only in Flashcards.

## Data and lifecycle

Plugin-owned state is a versioned `flashcards.json` snapshot containing decks, cues, schedules, review records, generation progress, and file-source metadata. Converted source text is stored separately under `data/sources/`; worker records remain host-owned. A corrupt or unsupported snapshot is reported rather than silently reset. Existing records created from the retired graph-backed generator are kept as archived card data; they are not used as new generation inputs.

## Source reading route

- [`src/main.js`](src/main.js): library view, manual editing, file conversion, and generation entry point.
- [`src/library-tree.js`](src/library-tree.js), [`src/review.js`](src/review.js), and [`src/practice-queue.js`](src/practice-queue.js): tree state, review, and read-only practice.
- [`src/backend.cjs`](src/backend.cjs), [`src/file-generation.cjs`](src/file-generation.cjs), and [`src/generation-prompts.cjs`](src/generation-prompts.cjs): worker setup, chunking, validation, and result application.
- [`src/store.cjs`](src/store.cjs), [`src/scheduler.cjs`](src/scheduler.cjs), and [`src/statistics.cjs`](src/statistics.cjs): local records and scheduling.

## License

AGPL-3.0-only, matching LearnHarness. The dependency-free FSRS subset is selectively adapted from MIT-licensed `ts-fsrs@5.2.3`; see `FSRS-LICENSE.txt`.
