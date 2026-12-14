// Question bank -> practice PDF: every question first, the answers at the end, both by module.
const fs = require('fs');
const MarkdownIt = require('markdown-it');
const { questionMarkdown } = require('./convert');
const { esc, withPrinter } = require('./pdf');
const { checkPractice } = require('./pdfcheck');

const md = new MarkdownIt({ html: false, linkify: false, typographer: false });
const inline = (s) => md.renderInline(s);

const CSS = `
@page { size: A4; }
html { font-size: 10pt; }
body { font-family: "Segoe UI", Calibri, Arial, sans-serif; line-height: 1.4; margin: 0; color: #000; }
h1 { font-size: 21pt; line-height: 1.2; margin: 0 0 6pt; }
h2 { font-size: 15pt; line-height: 1.2; margin: 0 0 12pt; padding-bottom: 4pt; border-bottom: 1.2pt solid #000; break-before: page; break-after: avoid; }
p { margin: 0 0 4pt; }
ul { margin: 0 0 4pt; padding-left: 15pt; }
a { color: #000; text-decoration: none; }
table { border-collapse: collapse; width: 100%; margin-top: 16pt; }
th, td { text-align: right; padding: 5pt 0 5pt 14pt; border-bottom: .5pt solid #999; font-variant-numeric: tabular-nums; white-space: nowrap; }
th:first-child, td:first-child { text-align: left; padding-left: 0; white-space: normal; width: 100%; }
th { border-bottom: 1.2pt solid #000; }
tr { break-inside: avoid; }
.notice { margin-top: 18pt; font-size: 8.5pt; }
/* A question or an answer never splits across pages. */
.q, .a { display: flex; break-inside: avoid; }
.q { margin-bottom: 15pt; }
.a { margin-bottom: 9pt; font-size: 9.5pt; }
.num { flex: 0 0 34pt; font-weight: 700; font-variant-numeric: tabular-nums; }
.body { flex: 1; min-width: 0; }
.opts { margin-top: 6pt; }
.opt { display: flex; margin-bottom: 3.5pt; }
.opt i { flex: 0 0 8.5pt; height: 8.5pt; box-sizing: border-box; border: .8pt solid #000; margin: 2.6pt 7pt 0 0; }
.single .opt i { border-radius: 50%; }
.opt b { flex: 0 0 15pt; }
.opt span { flex: 1; }
.key { flex: 0 0 46pt; font-weight: 700; }
.a p { margin-bottom: 1.5pt; }
.right { font-weight: 600; }
.note { font-style: italic; }
`;

const correctOptions = (q) => q.options.filter((o) => o.correct);
const explanations = (q) => q.explanation || correctOptions(q).map((o) => o.explanation).filter(Boolean).join(' ');

function renderQuestion(q) {
  const options = q.options.map((o) => `<div class="opt"><i></i><b>${o.key}</b><span>${inline(o.text)}</span></div>`).join('');
  return `<section class="q"><div class="num">${q.module}.${q.number}</div><div class="body">${md.render(questionMarkdown(q.question))}`
    + `<div class="opts ${correctOptions(q).length > 1 ? 'multi' : 'single'}">${options}</div></div></section>`;
}

/** Why the answer differs from the course: the explanation the course itself gives for the options no longer marked. */
function correctionNote(q) {
  if (!q.correctedFrom) return '';
  const removed = q.options.filter((o) => !o.correct && q.correctedFrom.includes(o.key) && o.explanation);
  const why = removed.map((o) => ` Its explanation of ${o.key}: “${inline(o.explanation)}”`).join('');
  return `<p class="note">Note: corrected. The course marks ${q.correctedFrom.join(' and ')} as correct.${why}</p>`;
}

function renderAnswer(q) {
  const correct = correctOptions(q);
  const texts = correct.map((o) => `<p class="right">${correct.length > 1 ? `${o.key}. ` : ''}${inline(o.text)}</p>`).join('');
  return `<section class="a"><div class="num">${q.module}.${q.number}</div><div class="key">${correct.map((o) => o.key).join(', ')}</div>`
    + `<div class="body">${texts}<p>${inline(explanations(q))}</p>${correctionNote(q)}</div></section>`;
}

/** pages: page of each h2 in document order (questions of every module, then answers); empty on the first pass. */
function renderHtml(bank, title, modules, pages) {
  const page = (i) => pages[i] || '000';
  const rows = modules.map((m, i) => `<tr><td>${esc(m.title)}</td><td>${m.questions.length}</td>`
    + `<td><a href="#q${m.number}">${page(i)}</a></td><td><a href="#a${m.number}">${page(modules.length + i)}</a></td></tr>`).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${CSS}</style></head><body>
<h1>${esc(bank.course)}<br>Practice questions</h1>
<p>${bank.questions.length} questions. The correct answers, with explanations, are at the end, one section per module.</p>
<p>Circles mean one correct answer. Squares mean more than one, and the question says how many to select.</p>
<table><thead><tr><th>Module</th><th>Questions</th><th>Page</th><th>Answers on page</th></tr></thead><tbody>${rows}</tbody></table>
<p class="notice">${esc(bank.notice)}</p>
${modules.map((m) => `<h2 id="q${m.number}">${esc(m.title)}</h2>${m.questions.map(renderQuestion).join('')}`).join('\n')}
${modules.map((m) => `<h2 id="a${m.number}">Answers – ${esc(m.title)}</h2>${m.questions.map(renderAnswer).join('')}`).join('\n')}
</body></html>`;
}

/** Writes the PDF and reads it back. Returns { pages, answersFrom, missing } (see checkPractice). */
async function writePracticePdf(bank, pdfPath) {
  const title = `${bank.course} – Practice questions`;
  const modules = [];
  for (const q of bank.questions) {
    if (modules.at(-1)?.number !== q.module) modules.push({ number: q.module, title: q.moduleTitle, questions: [] });
    modules.at(-1).questions.push(q);
  }
  return withPrinter(async (print) => {
    // First pass to learn the page numbers, second pass to print them in the contents table.
    const { headings } = await checkPractice(await print(renderHtml(bank, title, modules, []), title), bank);
    if (headings.length !== modules.length * 2) throw new Error(`Practice PDF: ${headings.length} bookmarks, expected ${modules.length * 2}`);
    const buffer = await print(renderHtml(bank, title, modules, headings), title);
    const result = await checkPractice(buffer, bank);
    if (String(result.headings) !== String(headings)) throw new Error('Practice PDF: page numbers changed between passes');
    fs.writeFileSync(pdfPath, buffer);
    return { pages: result.pages, answersFrom: headings[modules.length], missing: result.missing };
  });
}

/**
 * Plain list of the marked answers of a module, to review them by reading: the course sometimes marks a wrong
 * option as correct, and then its own explanation usually contradicts the mark.
 */
function answerReview(questions) {
  return questions.map((q) => [
    `${q.id}${q.correctedFrom ? ` (corrected, the course marks ${q.correctedFrom.join('')})` : ''}  ${q.question}`,
    ...q.options.map((o) => `  ${o.correct ? '[x]' : '[ ]'} ${o.key}. ${o.text}${o.correct && o.explanation ? `\n        => ${o.explanation}` : ''}`),
    ...(q.explanation ? [`  => ${q.explanation}`] : []),
  ].join('\n')).join('\n\n') + '\n';
}

module.exports = { writePracticePdf, answerReview };
