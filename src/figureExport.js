// Figures leaving the app: one PDF, PNG images, or pictures for a document. Each is
// drawn once, checked, and handed over as it was checked.
import { figureName, figureOf, inSequence, missingFields, namesOf, templateOf } from './figures.js';
import { lostFigures, placedFigures } from './documents.js';
import { pdfFile } from './pdf.js';
import { buildStoredZip } from './shapefileWriter.js';

const bytesOf = async (blob) => new Uint8Array(await blob.arrayBuffer());

export function figureExport(app) {
  const { esc, action, btn, dialog, modal, notify, download, fileName, renderer } = app;
  let task = 0,
    proceed = null;

  // Draw the figures one after another. Closing the dialog stops the work.
  async function drawAll(ids, options, quiet = false) {
    const mine = ++task;
    let line, bar;
    // Another dialog in its place means this one was closed.
    const stopped = () => mine !== task || (!quiet && !(modal.open && line.isConnected));
    if (!quiet) dialog('Exporting', '<p id="drawing" role="status">Getting ready…</p><progress id="drawn" aria-label="Figures drawn"></progress><div class="end"><button type="button" data-act="close">Cancel</button></div>');
    if (!quiet) [line, bar] = ['#drawing', '#drawn'].map((id) => modal.querySelector(id));
    await app.ready();
    const drawn = [];
    for (const [i, id] of ids.entries()) {
      if (stopped()) return null;
      const f = figureOf(app.p, id);
      if (!f) continue;
      if (!quiet) {
        line.textContent = `Drawing ${figureName(f)} · ${i + 1} of ${ids.length}`;
        Object.assign(bar, { max: ids.length, value: i });
      }
      try {
        drawn.push({ f, made: await renderer.render(id, options) });
      } catch (e) {
        drawn.push({ f, error: e.message });
      }
    }
    return stopped() ? null : drawn;
  }
  // What someone should see before a figure goes out.
  function review(drawn) {
    const { p } = app;
    const problems = [];
    for (const { f, made, error } of drawn) {
      const say = (text) => problems.push({ f, text });
      if (error) {
        say(`Could not be drawn and is left out. ${error}`);
        continue;
      }
      const empty = missingFields(p, f, templateOf(p, f));
      if (empty.length) say(`Still empty: ${empty.join(', ')}.`);
      const { report } = made;
      if (report.unfit.length) say(`Text does not fit: ${report.unfit.join(', ')}.`);
      if (report.missing) say('The basemap has gaps.');
      if (report.offFrame) say('The review area runs off the map.');
      if (report.notes) say(`${report.notes === 1 ? 'A note is' : report.notes + ' notes are'} cut off by the edge of the map.`);
      if (f.changed) say('Its data changed since you last checked it.');
      const twin = p.figures.find((x) => x !== f && x.number === f.number);
      if (twin) say(`Has the same number as ${twin.title || 'another figure'}.`);
    }
    const all = drawn.map((d) => d.f);
    // Numbers typed by hand are fine, as long as they still go up.
    const plain = all.every((f) => /^\d+$/.test(f.number));
    if (plain && !inSequence(all) && all.some((f, i) => i && Number(f.number) < Number(all[i - 1].number)))
      problems.push({ text: 'The figure numbers do not follow the order of the tabs.' });
    return problems;
  }
  function listHtml(problems) {
    const groups = new Map();
    for (const { f, text } of problems) groups.set(f, [...(groups.get(f) || []), text]);
    return [...groups]
      .map(
        ([f, texts]) =>
          `<li><div><b>${f ? esc(figureName(f)) : 'All figures'}</b>${texts.map((t) => `<p>${esc(t)}</p>`).join('')}</div>${f ? btn(`data-act="openFigure:${f.id}"`, 'Open') : ''}</li>`,
      )
      .join('');
  }
  function ask(problems, more, label, next) {
    proceed = next;
    dialog(
      'Check before export',
      `${problems.length ? `<ul class="checkList">${listHtml(problems)}</ul>` : ''}${more}
      <div class="end"><button type="button" data-act="close">Cancel</button>${next ? `<button type="button" class="outline" data-act="exportAnyway">${label}</button>` : ''}</div>`,
    );
  }
  async function deliver(drawn, format) {
    const { p } = app;
    const good = drawn.filter((d) => d.made);
    const nameOf = (f) => fileName('png', `${p.name} Figure ${f.number}`);
    if (format === 'pdf') {
      const pages = [];
      for (const { made } of good) pages.push({ jpeg: await bytesOf(made.blob), ...made });
      const name = good.length === 1 ? `${p.name} Figure ${good[0].f.number}` : `${p.name} figures`;
      download(pdfFile(name, pages), 'pdf', 'application/pdf', fileName('pdf', name));
    } else if (good.length === 1) download(await bytesOf(good[0].made.blob), 'png', 'image/png', nameOf(good[0].f));
    else {
      const used = new Set();
      const files = [];
      for (const { f, made } of good) {
        let name = nameOf(f);
        for (let n = 2; used.has(name.toLowerCase()); n++) name = nameOf(f).replace(/\.png$/, `_${n}.png`);
        used.add(name.toLowerCase());
        files.push({ name, data: await bytesOf(made.blob) });
      }
      download(buildStoredZip(files), 'zip', 'application/zip', fileName('zip', `${p.name} figures`));
    }
    modal.close();
    notify(`Exported ${namesOf(good.map((d) => d.f)).toLowerCase()}.`);
  }
  async function run(ids, format) {
    const drawn = await drawAll(ids, { dpi: 300, type: format === 'pdf' ? 'image/jpeg' : 'image/png' });
    if (!drawn) return;
    const problems = review(drawn);
    if (!problems.length) return deliver(drawn, format);
    ask(problems, '', 'Export anyway', drawn.some((d) => d.made) && (() => deliver(drawn, format)));
  }
  const fail = (e) => dialog('Export failed', `<p>${esc(e.message)}</p>`);

  return {
    // Choose the figures and the kind of file.
    choose(only) {
      const { p } = app;
      if (!p.figures.length)
        return dialog('Export figures', `<p>This project has no figures yet. Make one from Map first.</p>${action('newFigure', 'New figure', 'plus')}`);
      dialog(
        'Export figures',
        `<div class="checks">${p.figures
          .map(
            (f) =>
              `<label class="check"><input type="checkbox" name="${f.id}" ${!only || only === f.id ? 'checked' : ''}><span>${esc(figureName(f))}</span></label>`,
          )
          .join('')}</div>
        <fieldset class="formats"><legend>File</legend>
        <label class="check"><input type="radio" name="format" value="pdf" checked><span>PDF<small>One file, with each page at its own paper size</small></span></label>
        <label class="check"><input type="radio" name="format" value="png"><span>PNG<small>One image, or a ZIP when you choose several</small></span></label></fieldset>
        ${p.sample ? '<p class="fine">This example contains illustrative data.</p>' : ''}`,
        (d) => {
          const ids = p.figures.filter((f) => d[f.id]).map((f) => f.id);
          if (!ids.length) throw Error('Choose at least one figure.');
          // This dialog closes first.
          setTimeout(() => run(ids, d.format).catch(fail));
        },
        'Export',
      );
    },
    // Pictures for a document, with what to check in them. Null if it was stopped.
    async forDocument(more, label, next) {
      const { p } = app;
      const drawn = await drawAll(placedFigures(p), { dpi: 200, type: 'image/jpeg' });
      if (!drawn) return;
      const problems = review(drawn).filter(({ f }) => f);
      const lost = lostFigures(p);
      const sections = lost.length
        ? `<p class="warning">${lost.length === 1 ? 'One section has' : lost.length + ' sections have'} no figure, or name one that was removed: ${esc(lost.map((s) => s.heading || 'Untitled').join(', '))}.</p>`
        : '';
      const pictures = {};
      for (const { f, made, error } of drawn)
        pictures[f.id] = made ? { bytes: await bytesOf(made.blob), url: made.url, ratio: made.ratio } : { error };
      const finish = async () => {
        modal.close();
        await next(pictures);
      };
      if (problems.length || sections || more) ask(problems, sections + more, label, finish);
      else await finish();
    },
    async anyway() {
      const next = proceed;
      proceed = null;
      if (next) await next();
    },
  };
}
