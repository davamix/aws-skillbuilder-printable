// course.json (Skill Builder "Levitate" player) -> printable Markdown.
//
// course.json shape: { title, sections: [{ title, lessons: [{ title, topics: [{ title, blocks: [...] }] }] }] }
// Block types seen so far are handled in RENDERERS below; anything else is
// rendered by a generic fallback and reported as a warning so it can be added.
const TurndownService = require('turndown');
const { strikethrough } = require('turndown-plugin-gfm');

const SKIPPED = new Set(['Video', 'Audio']); // printable = text only (images: alt text only, see imageAlt)

// Alt texts that are screen-reader markers, not descriptions (also ignored by the coverage check).
const JUNK_ALT = /^(end of tab|end of section|decorative( image)?|image|spacer)\.?$/i;

// Player navigation instructions and end-of-module filler that mean nothing on
// paper. Paragraphs matching these are dropped (and ignored by the coverage
// check in src/check.js).
const NAV_PATTERNS = [
  /\breturn to outline\b/i, // "Choose the Return to outline link at the top of this page to continue…"
  /^\s*congratulations on completing this (module|course)!?\s*$/i,
];

// Whole lessons that are not course content (dropped; their text still counts for the coverage check).
const DROP_LESSONS = [
  /^contact us$/i, // feedback / support form instructions at the end of the course
];

/** Plain text of every string in a JSON subtree (for coverage accounting of dropped lessons). */
function plainText(o) {
  const parts = [];
  (function walk(v) {
    if (typeof v === 'string') parts.push(v.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'"));
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  })(o);
  return parts.join('\n');
}
const isNavigation = (text) => NAV_PATTERNS.some((re) => re.test(text.replace(/[*_]/g, '')));
const dropNavigation = (md) => md.split(/\n{2,}/).filter((p) => !isNavigation(p)).join('\n\n');

function hasAncestor(node, re) {
  for (let p = node.parentNode; p; p = p.parentNode) if (re.test(p.nodeName)) return true;
  return false;
}
function elementChildren(node, re) {
  const out = [];
  for (let c = node.firstChild; c; c = c.nextSibling) if (c.nodeType === 1 && re.test(c.nodeName)) out.push(c);
  return out;
}

function makeTurndown(ctx) {
  const td = new TurndownService({
    headingStyle: 'atx', bulletListMarker: '-', emDelimiter: '*', strongDelimiter: '**',
  });
  td.use(strikethrough);
  td.remove(['script', 'style', 'img', 'video', 'audio', 'iframe', 'colgroup', 'svg']);

  // The authoring tool wraps text as <b><strong>…</strong></b> and <i><em>…</em></i>;
  // only the outer element should produce markdown delimiters.
  td.addRule('nestedStrong', { filter: (n) => /^(B|STRONG)$/.test(n.nodeName) && hasAncestor(n, /^(B|STRONG)$/), replacement: (c) => c });
  td.addRule('nestedEm', { filter: (n) => /^(I|EM)$/.test(n.nodeName) && hasAncestor(n, /^(I|EM)$/), replacement: (c) => c });

  // "- item" instead of turndown's "-   item".
  td.addRule('listItem', {
    filter: 'li',
    replacement: (content, node) => {
      const parent = node.parentNode;
      let prefix = '- ';
      if (parent.nodeName === 'OL') {
        const start = Number(parent.getAttribute('start') || 1);
        prefix = `${start + elementChildren(parent, /^LI$/).indexOf(node)}. `;
      }
      const body = content.replace(/^\n+/, '').replace(/\n+$/, '\n').replace(/\n/gm, `\n${' '.repeat(prefix.length)}`);
      return prefix + body + (node.nextSibling && !/\n$/.test(body) ? '\n' : '');
    },
  });

  // Tables: always a GFM table (first row = header), one line per cell, no styling.
  td.addRule('table', {
    filter: 'table',
    replacement: (_content, node) => {
      const rows = [];
      (function collect(el) {
        for (const c of elementChildren(el, /^(THEAD|TBODY|TFOOT|TR)$/)) {
          if (c.nodeName === 'TR') rows.push(elementChildren(c, /^(TD|TH)$/));
          else collect(c);
        }
      })(node);
      if (!rows.length) return '';
      const cellMd = (cell) => tidyMd(td.turndown(cell.innerHTML)).replace(/\n+/g, '<br>').replace(/\|/g, '\\|') || ' ';
      const grid = rows.map((r) => r.map(cellMd));
      const width = Math.max(...grid.map((r) => r.length));
      const line = (r) => `| ${Array.from({ length: width }, (_, i) => r[i] ?? ' ').join(' | ')} |`;
      const [head, ...body] = grid;
      return `\n\n${[line(head), line(Array(width).fill('---')), ...body.map(line)].join('\n')}\n\n`;
    },
  });

  // Headings inside content are nested under the current lesson/topic heading.
  td.addRule('nestedHeading', {
    filter: ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'],
    replacement: (content, n) => {
      const text = clean(content.replace(/\*\*|__/g, '').replace(/\s*\n\s*/g, ' '));
      if (!text) return '';
      const level = Math.min(6, Math.max(ctx.base, ctx.base + Number(n.nodeName[1]) - 3));
      return `\n\n${'#'.repeat(level)} ${text}\n\n`;
    },
  });
  return td;
}

function clean(s) {
  return String(s ?? '').replace(/ /g, ' ').replace(/[ \t]+/g, ' ').trim();
}

/**
 * The source sometimes glues paragraphs and list items together:
 * "users.Ease of use", "criteria:Create backups", "(OU)In AWS", "member accountAn organizational unit".
 * The colon rule leaves names alone: "re:Post" (short prefix), "aws:SourceIp", "s3:GetObject" (CamelCase).
 */
function unglue(s) {
  return s
    .replace(/([a-z)])([.?!])([A-Z][a-z])/g, '$1$2 $3')
    .replace(/([a-z]{3,}):([A-Z][a-z]+)(?=[\s,.;!?)]|$)/g, '$1: $2')
    .replace(/\)([A-Z][a-z])/g, ') $1')
    .replace(/([a-z]{2})(An?|The)(?= [a-z])/g, '$1 $2');
}

/**
 * Question-level feedback is often an authoring placeholder ("That's correct! Paragraph text = 17pt…",
 * "[make sure this is 17pt]"). A real explanation loses its "That is correct!" opener: in an answer key
 * it is read whatever was chosen.
 */
function meaningfulFeedback(s) {
  const t = clean(s);
  if (!t || /paragraph text\s*=|\b17pt\b|^\[[^\]]*\]$|^(that.s |that is )?(in)?correct[.!]?$/i.test(t)) return '';
  return t.replace(/^(that.s |that is )?correct[.!]\s*/i, '');
}

/** Same text, ignoring case, spacing and punctuation (for duplicate checks). */
const sameText = (a, b) => !!a && !!b && a.toLowerCase().replace(/[^a-z0-9]/g, '') === b.toLowerCase().replace(/[^a-z0-9]/g, '');
const containsText = (a, b) => !!a && !!b && a.toLowerCase().replace(/[^a-z0-9]/g, '').includes(b.toLowerCase().replace(/[^a-z0-9]/g, ''));

/** Strip empty paragraphs and leading <br>s that the authoring tool leaves around. */
function tidyHtml(html) {
  return String(html ?? '')
    .replace(/<\/?(html|body)[^>]*>/gi, '')
    .replace(/<colgroup[\s\S]*?<\/colgroup>/gi, '')
    .replace(/\s(style|class|dir|target|rel|width|height|caption|assetid|isdecorative|data-[\w-]+)="[^"]*"/gi, '')
    // One italic sentence is often split into adjacent runs (<i>With </i><i><b>GraphQL</b></i><i>, a…</i>),
    // which would give colliding delimiters (****). Normalise i/b to em/strong and merge adjacent runs.
    .replace(/<(\/?)i(?=[\s>])[^>]*>/gi, '<$1em>')
    .replace(/<(\/?)b(?=[\s>])[^>]*>/gi, '<$1strong>')
    .replace(/<\/(em|strong)>(\s*)<\1>/gi, '$2')
    .replace(/<\/(em|strong)>(\s*)<\1>/gi, '$2')
    // Bold/italic around punctuation only (<strong>.</strong>) means nothing and breaks delimiters.
    .replace(/<(em|strong)>([\s.,;:!?'"()‘-”-]*)<\/\1>/gi, '$2')
    .replace(/<(em|strong)>([\s.,;:!?'"()‘-”-]*)<\/\1>/gi, '$2')
    .replace(/<p[^>]*>\s*(<br\s*\/?>\s*)*<\/p>/gi, '')
    .replace(/(<p[^>]*>)\s*(<br\s*\/?>\s*)+/gi, '$1');
}

function tidyMd(md) {
  return md
    .replace(/ /g, ' ')
    .replace(/[ \t]+$/gm, (m) => (m === '  ' ? m : '')) // keep markdown hard breaks only
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function indent(md, spaces) {
  const pad = ' '.repeat(spaces);
  return md.split('\n').map((l, i) => (i === 0 || !l ? l : pad + l)).join('\n');
}

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/**
 * Convert one module's course.json to Markdown.
 * @param {object} course parsed course.json
 * @param {object} opts
 *   level: heading level of the module title (1 standalone, 2 inside a course doc)
 *   module: module number, for question ids ("m01-q06")
 *   overrides: { overall: Set<id>, perOption: Set<id> } — reviewed explanation choices (see pickExplanation)
 * @returns {{ markdown: string, questions: object[], warnings: string[], stats: object, droppedText: string }}
 *   questions: [{ id, number, lesson, question, options: [{ key, text, correct, explanation }], explanation }]
 *   — the data behind the answer key (same text), exported as the question bank by scripts/build.js.
 */
function convertModule(course, { level = 1, module = 0, overrides = {} } = {}) {
  const ctx = { base: level + 3, lesson: '' };
  const td = makeTurndown(ctx);
  const html = (h) => tidyMd(td.turndown(tidyHtml(h) || ''));
  const H = (n) => '#'.repeat(Math.min(6, n));
  const out = [];
  const questions = [];
  const warnings = [];
  const stats = {};
  const dropped = [];

  // The image itself is dropped; a descriptive alt text is kept as one italic line.
  const imageAlt = (img) => {
    const alt = clean(img?.alt);
    return alt && !JUNK_ALT.test(alt) ? `*[Image: ${alt.replace(/\*/g, '')}]*` : '';
  };

  // Tabs / accordions: bold title, then the section's own blocks.
  const titledSections = (b) => (b.sections || []).map((s) => [
    clean(s.title) && `**${clean(s.title)}**`,
    ...(s.blocks || []).map(renderBlock),
  ].filter(Boolean).join('\n\n')).join('\n\n');

  const RENDERERS = {
    SafeHTMLSpan: (b) => html(b.content),
    SafeHTML: (b) => html(b.content),
    Image: imageAlt,
    TabSet: titledSections,
    Accordion: titledSections,

    ImageWithHotSpots: (b) => {
      const parts = [];
      parts.push(imageAlt(b.image));
      for (const h of b.hotspots || []) {
        if (clean(h.title)) parts.push(`**${clean(h.title)}**`);
        parts.push(html(h.text));
      }
      return parts.filter(Boolean).join('\n\n');
    },

    // Flip cards: front = image/name, back = name + description. Keep the back.
    FlippyCards: (b) => (b.cards || []).map((c) => {
      const back = html(c.text);
      if (/^\*\*[^*]+\*\*/.test(back)) return back;
      const front = clean(c.title?.replace(/<img[^>]*alt="([^"]*)"[^>]*>/gi, ' $1 ').replace(/<[^>]+>/g, ' '));
      return [front && `**${front}**`, back].filter(Boolean).join('\n\n');
    }).join('\n\n'),

    Carousel: (b) => {
      const slides = (b.slides || []).filter((s) => clean(s.title) || clean(s.text) || imageAlt(s.image));
      const body = (s) => [html(s.text), imageAlt(s.image)].filter(Boolean).join('\n\n');
      if (slides.some((s) => clean(s.title))) {
        return slides.map((s) => [clean(s.title) && `**${clean(s.title)}**`, body(s)].filter(Boolean).join('\n\n')).join('\n\n');
      }
      return slides.map((s, i) => `${i + 1}. ${indent(body(s), 3)}`).join('\n\n');
    },

    Columns: (b) => (b.cols || []).flat().map(renderBlock).filter(Boolean).join('\n\n'),

    Question: (b) => {
      const n = questions.length + 1;
      const id = `m${String(module).padStart(2, '0')}-q${String(n).padStart(2, '0')}`;
      const text = (s) => clean(/</.test(s || '') ? html(s) : s);
      const options = (b.answers || []).map((a, i) => ({
        key: LETTERS[i],
        text: text(a.answer),
        correct: !!a.correct,
        explanation: unglue(text(a.feedback)) || null,
      }));
      const overall = unglue(meaningfulFeedback(text(b.rightFeedback)));
      const picked = pickExplanation({ id, n, options, overall, right: text(b.rightFeedback), wrong: text(b.wrongFeedback) });
      const explanation = picked === 'overall' ? overall || null : null;
      if (explanation) options.forEach((o) => { o.explanation = null; });
      const q = { id, number: n, lesson: ctx.lesson, question: unglue(html(b.question)), options, explanation };
      questions.push(q);
      if (!q.question) warnings.push(`Question ${n} has no question text`);
      if (options.length < 2 || options.some((o) => !o.text)) warnings.push(`Question ${n} has fewer than 2 options or an empty option`);
      const correct = options.filter((o) => o.correct);
      return [
        `**Question ${n}**`,
        q.question,
        `*Choose ${correct.length || 1}.*`,
        options.map((o) => `- ${o.key}. ${o.text}`).join('\n'),
      ].join('\n\n');
    },
  };

  /**
   * A question has per-option explanations (option feedback) and/or one overall explanation (rightFeedback).
   * Multi-select questions only have the overall one. When both exist the per-option ones usually win, but
   * the authoring tool sometimes leaves another question's option feedback behind (or truncates it) and puts
   * the real explanation in the overall text. Returns 'options' or 'overall'.
   */
  function pickExplanation({ id, n, options, overall, right, wrong }) {
    const explained = options.filter((o) => o.explanation);
    const listed = (key) => overrides[key] && overrides[key].has(id);
    if (listed('overall') && !overall) warnings.push(`Question ${n} (${id}) is listed as "overall" in explanationOverrides but has no overall explanation`);
    if (listed('perOption') && !explained.length) warnings.push(`Question ${n} (${id}) is listed as "perOption" in explanationOverrides but has no per-option explanations`);
    if (!explained.length) return 'overall';
    if (!overall) return 'options';
    if (listed('overall')) return 'overall';
    if (listed('perOption')) return 'options';
    // A: some options are left without an explanation — the per-option set is leftover / incomplete.
    if (explained.length < options.length) return 'overall';
    // B: identical "right" and "wrong" feedback — written as the explanation of the whole question.
    if (sameText(right, wrong)) return 'overall';
    // The overall text only repeats an option's explanation: nothing lost.
    if (explained.some((o) => containsText(o.explanation, overall))) return 'options';
    warnings.push(`Question ${n} (${id}) has an overall explanation that is not used — compare it with the option `
      + `explanations and add ${id} to "explanationOverrides" in the course file ("overall" or "perOption"): "${overall.slice(0, 100)}"`);
    return 'options';
  }

  function renderBlock(block) {
    if (!block || typeof block !== 'object') return '';
    stats[block.type] = (stats[block.type] || 0) + 1;
    if (SKIPPED.has(block.type)) return '';
    const r = RENDERERS[block.type];
    if (r) return dropNavigation(r(block));
    warnings.push(`Unknown block type "${block.type}" (keys: ${Object.keys(block).join(', ')}) — rendered with generic fallback`);
    return dropNavigation(fallback(block));
  }

  // Unknown component: render every text-ish string field in document order.
  function fallback(obj) {
    const parts = [];
    (function walk(o, key) {
      if (typeof o === 'string') {
        if (/^(title|text|content|html|question|answer|caption|label|description|body|heading)$/i.test(key) && clean(o)) {
          parts.push(/<[a-z]/i.test(o) ? html(o) : clean(o));
        }
      } else if (Array.isArray(o)) o.forEach((x) => walk(x, key));
      else if (o && typeof o === 'object') {
        if (o.type && o !== obj) { parts.push(renderBlock(o)); return; }
        for (const [k, v] of Object.entries(o)) walk(v, k);
      }
    })(obj, '');
    return parts.filter(Boolean).join('\n\n');
  }

  out.push(`${H(level)} ${clean(course.title)}`);
  for (const section of course.sections || []) {
    out.push(`${H(level + 1)} ${clean(section.title)}`);
    for (const lesson of section.lessons || []) {
      if (DROP_LESSONS.some((re) => re.test(clean(lesson.title)))) {
        dropped.push(plainText(lesson));
        continue;
      }
      out.push(`${H(level + 2)} ${clean(lesson.title)}`);
      ctx.lesson = clean(lesson.title);
      for (const topic of lesson.topics || []) {
        const sameAsLesson = clean(topic.title).toLowerCase() === clean(lesson.title).toLowerCase();
        if (!sameAsLesson && clean(topic.title)) out.push(`${H(level + 3)} ${clean(topic.title)}`);
        ctx.base = sameAsLesson ? level + 3 : level + 4;
        for (const block of topic.blocks || []) {
          const md = renderBlock(block);
          if (md) out.push(md);
        }
      }
    }
  }

  if (questions.length) {
    out.push(`${H(level + 1)} Answer key`);
    for (const { number: n, options, explanation } of questions) {
      const correct = options.filter((o) => o.correct).map((o) => o.key);
      if (!correct.length) warnings.push(`Question ${n} has no correct answer marked`);
      const lines = [`**Question ${n} — ${correct.join(', ') || '?'}**`];
      // correct answers first
      const notes = [...options.filter((o) => o.correct), ...options.filter((o) => !o.correct)]
        .filter((o) => o.explanation)
        .map((o) => (o.correct ? `- **${o.key} (correct):** ${o.explanation}` : `- ${o.key}: ${o.explanation}`));
      if (notes.length) lines.push(notes.join('\n'));
      else if (explanation) lines.push(`- ${explanation}`);
      else warnings.push(`Question ${n} has no explanation in the answer key`);
      out.push(lines.join('\n\n'));
    }
  }

  return { markdown: tidyMd(out.join('\n\n')) + '\n', questions, warnings, stats, droppedText: dropped.join('\n') };
}

module.exports = { convertModule, NAV_PATTERNS, JUNK_ALT };
