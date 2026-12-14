# aws-skillbuilder-printable

Turn an [AWS Skill Builder](https://skillbuilder.aws) course you are enrolled in
into a **printable, text-only** version: one Markdown file and one PDF per course,
plus a **practice PDF** (every question, with the answers at the end) and a JSON
**question bank** (every question, its options, the correct answers and the
explanations) to feed an exam simulator.
Videos, transcripts, images and colours are dropped; text, lists, tables,
flip-card definitions, knowledge-check questions and links are kept.

Built with Node.js + [Playwright](https://playwright.dev).

## Requirements

- Node.js 18+
- Microsoft Edge or Google Chrome installed (used for the sign-in window)
- An AWS Skill Builder account enrolled in the course

```sh
npm install
npx playwright install chromium   # used to render the PDF
```

## Usage

```sh
npm run login            # 1. sign in by hand in the browser window, then click "Save session"
npm run outline          # 2. list the course modules and their status (-- --verbose for lessons)
npm run module -- 1      # 3. extract module 1 + build + check  (also: -- 2,4  |  -- 2-5  |  -- all)
```

`npm run module` = `npm run extract -- <modules>` followed by `npm run build`
(both can be run separately; `build` works offline from the extracted files).
Exit codes: `0` OK · `2` built, issues listed with `!` · `3` session expired
(run `npm run login`) · `4` some modules are *Not started* — extracting them
marks them as started in your progress, so it needs `--allow-start` · `1` error.

Other helpers: `npm run verify` (session check), `npm run probe -- <N> --find
"text" | --type <Type> | --types` (inspect an extracted module's JSON),
`npm run inspect` (open a page with the session and dump it to `debug/`).

Output (one file per format, modules in course order):

```
output/<Course name>/Markdown/<Course name>.md
output/<Course name>/PDF/<Course name>.pdf
output/<Course name>/PDF/<Course name> - Practice questions.pdf
output/<Course name>/Questions/<Course name>.json
```

### Question bank format

`Questions/<Course name>.json` holds every question of the course (in-lesson
knowledge checks and end-of-module assessments) with the same text as the
answer key, ready to import into a database. All text is plain UTF-8 (no
Markdown, no HTML). Shape (placeholder text):

```json
{
  "version": 1,
  "course": "<Course name>",
  "generated": "2026-12-04",
  "notice": "Course content © Amazon Web Services, Inc. or its affiliates — for personal study only.",
  "questions": [
    {
      "id": "m01-q06",
      "module": 1,
      "moduleTitle": "Module 1: <Module title>",
      "number": 6,
      "lesson": "Assessment",
      "question": "<Question text>",
      "options": [
        { "key": "A", "text": "<Option A>", "correct": true,  "explanation": "<Why A is right>" },
        { "key": "B", "text": "<Option B>", "correct": false, "explanation": "<Why B is wrong>" }
      ],
      "explanation": null,
      "correctedFrom": null
    }
  ]
}
```

| Field | Meaning |
|---|---|
| `version` | Format version; bumped if fields change incompatibly. |
| `id` | `m<module>-q<number>`, unique within the course and stable across rebuilds of the same content. |
| `module`, `moduleTitle` | Module number and title. |
| `number` | The question's number within the module ("Question 6" in the Markdown/PDF). |
| `lesson` | Lesson the question appears in: `"Assessment"` for the end-of-module assessment, otherwise the lesson title (knowledge check). |
| `options[].key` | Letter as printed (A, B, …). No explanation refers to a letter, so options can be shuffled. |
| `options[].correct` | `true` for each correct option; more than one means "choose N" (multi-select). |
| `options[].explanation` | Why this option is right or wrong, or `null`. |
| `explanation` | One explanation for the whole question, or `null`. Set instead of the per-option explanations (which are then all `null`) for multi-select questions and for questions whose per-option explanations in the source are unusable (see below). |
| `correctedFrom` | `null`, or the letters the course marks as correct when the marks were corrected after review (see `answerOverrides` below). |

Every question has at least two options, at least one correct option and an
explanation (per option or per question); `npm run build` reports any that does not.

The course source has both per-option explanations and an overall one per
question, and sometimes the per-option set is a leftover from another question
or truncated. The overall explanation is used when some options have none, or
when it was written for right and wrong answers alike. Any other question with an
unused overall explanation is reported by `npm run build`; after comparing the
two, list its id in the course file (`courses/<slug>.json`) under
`explanationOverrides.overall` (use the overall explanation) or
`explanationOverrides.perOption` (keep the per-option ones).

The course can also mark a wrong option as correct. `npm run build` reports
every question whose number of correct answers does not match its text (no
"Select TWO", or another number). After checking the explanations, list its id
in the course file under `answerOverrides`:

```json
"answerOverrides": {
  "confirmed": ["m03-q02"],
  "corrected": { "m03-q04": { "from": "AC", "to": "A" } }
}
```

`confirmed` means the marks are right. `corrected` replaces them everywhere
(Markdown, PDFs, JSON); `from` is what the course marks today, so the build
reports the entry instead of applying it if the course changes. Questions with
several correct answers get a "(Select TWO.)" when the course leaves it out.

Courses are configured in [`courses/`](courses/) (name + outline URL). With a
single course file the `--course <slug>` option can be omitted.

## How it works

- **Navigation** — the outline page lists modules (`data-testid="stepLabel"`);
  each module's Start / Resume / Review button opens the player
  (`/renderer/?module_id=…`), whose iframe loads the whole module as
  `cds/CONTENT_<id>/course.json`. That JSON is the content source: it is
  structured (sections → lessons → topics → typed blocks) and includes the
  knowledge-check answers.
- **Conversion** ([`src/convert.js`](src/convert.js)) — text blocks, flip cards
  (back side: title + description), hotspot images (marker titles + text),
  carousels, tabs, accordions, columns, tables and questions become Markdown.
  Videos, transcripts and images are dropped; an image's descriptive alt text
  is kept as one italic `[Image: …]` line. Each module ends with an **answer key**
  (correct option + explanations); the same question data is written as the
  JSON question bank. Unknown block types are rendered with a generic fallback
  and reported.
- **Checks** ([`src/check.js`](src/check.js), [`src/pdfcheck.js`](src/pdfcheck.js)) —
  the extractor also saves the player's *reader mode* text (videos/transcripts
  removed); `npm run build` verifies every line of it appears in the Markdown,
  lints the Markdown (leftover HTML, entities), checks every question has an
  answer and explanation, and reads the PDF back to report page count, module
  start pages and question labels stranded at a page bottom. Full report:
  `build/<course>/report.txt`.
- **Practice PDF** ([`src/practice.js`](src/practice.js)) — built from the
  question bank: the questions by module, then the answers by module, each
  module on a new page. Circles mean one correct answer, squares several.
  It is read back to check that every question and answer is in it.
- **PDF** ([`src/pdf.js`](src/pdf.js)) — black-on-white print CSS, A4, page
  numbers, PDF bookmarks, each module, each module section and each answer key
  on a new page, link URLs printed next to the link text.
- Player navigation instructions ("Choose the Return to outline link…") are
  dropped (`NAV_PATTERNS` in `src/convert.js`).

Note: opening a module you have not started yet registers it as started in
your Skill Builder progress, exactly as clicking it yourself would — which is
why such modules need `--allow-start`.

Intermediate files live in `build/<course>/` (git-ignored): `outline.json`
and per module `NN.course.json`, `NN.reader.txt`, `NN.meta.json`, `NN.md`.
`npm run build` works offline from these, so the converter can be improved
and re-run without touching the site.

Set `BROWSER_CHANNEL=chrome` to use Chrome instead of Edge, or `chromium` for
Playwright's bundled browser.

## Your credentials and session

- **Your password is never seen or stored.** `npm run login` opens a normal
  browser window; you type your credentials into AWS's own sign-in page.
- After you sign in, only the browser session (cookies + localStorage) is
  saved to `.auth/skillbuilder-state.json`. Treat it like a password: anyone
  holding it is signed in as you. When it expires, run `npm run login` again.
- `.auth/`, `debug/` (raw page dumps), `build/` and `output/` are git-ignored,
  so neither the session nor the course content can be committed.

## Course content

Course material is © Amazon Web Services. This tool is for making a personal,
offline study copy of a course you have access to. Do not redistribute the
generated files.
