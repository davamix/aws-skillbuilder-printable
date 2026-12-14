// Reads the generated PDF back and checks its layout:
// page count, start page of every module/section (from the PDF bookmarks),
// and question labels stranded at the bottom of a page.
// checkPractice does the same for the practice PDF (src/practice.js).
const { key } = require('./check');

async function resolvePage(pdf, dest) {
  const d = typeof dest === 'string' ? await pdf.getDestination(dest) : dest;
  return d ? (await pdf.getPageIndex(d[0])) + 1 : null;
}

async function checkPdf(buffer, { footerText = '' } = {}) {
  const { getDocumentProxy } = await import('unpdf');
  const pdf = await getDocumentProxy(new Uint8Array(buffer));

  const outline = (await pdf.getOutline()) || [];
  const top = outline.length === 1 ? outline[0].items : outline; // under the course title
  const modules = [];
  for (const m of top || []) {
    if (!/^Module\s*\d+/i.test(m.title)) continue;
    modules.push({
      title: m.title,
      page: await resolvePage(pdf, m.dest),
      sections: await Promise.all((m.items || []).map(async (s) => ({ title: s.title, page: await resolvePage(pdf, s.dest) }))),
    });
  }

  const isFooter = (l) => l === footerText || /^\d+ \/ \d+$/.test(l);
  const stranded = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const { items } = await (await pdf.getPage(i)).getTextContent();
    const lines = items.map((it) => it.str + (it.hasEOL ? '\n' : '')).join('').split('\n')
      .map((l) => l.trim()).filter((l) => l && !isFooter(l));
    const last = lines[lines.length - 1] || '';
    if (/^Question \d+/.test(last) && i < pdf.numPages) stranded.push({ page: i, label: last });
  }
  return { pages: pdf.numPages, modules, stranded };
}

/**
 * Practice PDF: page of every heading after the title (bookmarks, in document order), and the questions whose text,
 * options or answer are missing or out of order in the questions part / the answers part.
 */
async function checkPractice(buffer, bank) {
  const { getDocumentProxy } = await import('unpdf');
  const pdf = await getDocumentProxy(new Uint8Array(buffer));
  const flatten = (items) => (items || []).flatMap((i) => [i, ...flatten(i.items)]);
  const headings = [];
  for (const item of flatten(await pdf.getOutline()).slice(1)) headings.push(await resolvePage(pdf, item.dest));

  const answersFrom = headings[headings.length / 2]; // one heading per module for the questions, then one for the answers
  let questionText = '';
  let answerText = '';
  for (let i = 2; i <= pdf.numPages; i++) { // page 1 = title and contents
    const { items } = await (await pdf.getPage(i)).getTextContent();
    const text = key(items.filter((it) => it.transform[5] > 45).map((it) => it.str).join('')); // 45pt: above the footer
    if (i < answersFrom) questionText += text; else answerText += text;
  }

  const plain = (md) => key(md.replace(/\]\([^)]*\)/g, ']'));
  const missing = [];
  let q = 0;
  let a = 0;
  for (const item of bank.questions) {
    const label = `${item.module}${item.number}`;
    const asked = label + plain(item.question) + item.options.map((o) => plain(`${o.key} ${o.text}`)).join('');
    const correct = item.options.filter((o) => o.correct);
    const answer = label + correct.map((o) => plain(o.key)).join('')
      + correct.map((o) => plain(`${correct.length > 1 ? o.key : ''} ${o.text}`)).join('');
    const atQ = questionText.indexOf(asked, q);
    const atA = answerText.indexOf(answer, a);
    if (atQ < 0) missing.push(`${item.id} question`); else q = atQ + asked.length;
    if (atA < 0) missing.push(`${item.id} answer`); else a = atA + answer.length;
  }
  return { pages: pdf.numPages, headings, missing };
}

module.exports = { checkPdf, checkPractice };
