// Optional end-to-end tests. Run with "node tests/ui.browser.cjs" with
// playwright-core on NODE_PATH, Python 3 and Chrome installed. No build needed.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { readFile } = require('node:fs/promises');
const { resolve } = require('node:path');
const { chromium } = require('playwright-core');

let server, browser, base;
before(async () => {
  // An unused loopback port keeps the test independent of any developer server.
  server = spawn('python', ['-u', '-m', 'http.server', '0', '--bind', '127.0.0.1'], {
    cwd: resolve(__dirname, '..'),
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  await once(server, 'spawn');
  const [line] = await once(server.stdout, 'data', { signal: AbortSignal.timeout(10000) });
  base = 'http://127.0.0.1:' + /port (\d+)/.exec(String(line))[1] + '/';
  browser = await chromium.launch({ channel: 'chrome', headless: true });
});
after(async () => {
  server?.kill();
  await browser?.close();
});

async function newPage(t) {
  const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  t.after(async () => {
    await page.close();
    assert.deepEqual(errors, []);
  });
  await page.route('**/*', (route) =>
    route.request().url().startsWith(base) ? route.continue() : route.abort(),
  );
  return page;
}

async function sample(t) {
  const page = await newPage(t);
  await page.goto(base);
  await page.click('#start [data-act=sample]');
  await page.click('nav [data-page=screen]');
  await page.waitForSelector('.findings details');
  return page;
}

test('home wraps a long name and only resuming retains document preview', async (t) => {
  const page = await newPage(t);
  await page.goto(base);
  await page.click('[data-act="sample:trail"]');
  await page.click('nav [data-page=docs]');
  await page.click('[data-act=review]');
  await page.click('.brand');
  await page.click('.resume');
  assert.ok(await page.isVisible('#workspace .draft'));
  await page.click('.brand');
  await page.click('[data-act=new]');
  await page.click('nav [data-page=docs]');
  assert.ok(await page.isVisible('#workspace .steps'));
  await page.click('#project');
  await page.click('#modal [data-act=details]');
  await page.fill('#modal input[name=name]', 'X'.repeat(90));
  await page.click('#modal .primary');
  await page.setViewportSize({ width: 360, height: 800 });
  await page.click('.brand');
  assert.equal(await page.locator('#start').evaluate((el) => el.scrollWidth), 360);
  await page.click('#privacy');
  assert.ok(await page.getByRole('dialog', { name: 'Local processing' }).isVisible());
});

test('CSV uses the applied distance and rejected boundary edits stay visible', async (t) => {
  const page = await sample(t);
  const distance = page.locator('#searchDistance');
  const csv = page.locator('[data-act=screenCSV]');
  async function exportCSV() {
    const [download] = await Promise.all([page.waitForEvent('download'), csv.click()]);
    return readFile(await download.path(), 'utf8');
  }
  await distance.fill('-1');
  await distance.press('Enter');
  assert.ok(await csv.isDisabled());
  assert.equal(await distance.getAttribute('aria-invalid'), 'true');
  await page.click('[data-act=resetDistance]');
  assert.equal(await distance.inputValue(), '0');
  await distance.fill('5000');
  assert.match(await page.innerText('#searchStatus'), /overlaps only/);
  assert.ok(await csv.isDisabled());
  await page.click('#export');
  assert.match(await page.innerText('#modal .warning'), /overlaps only/);
  await page.keyboard.press('Escape');
  await distance.press('Enter');
  assert.ok(await page.isDisabled('[data-act=distance]'));
  const first = await exportCSV();
  assert.equal(first.match(/"Nearby"/g)?.length, 4);
  await page.click('#undo');
  await distance.fill('5000');
  await page.click('[data-act=distance]');
  assert.ok(await page.isVisible('#searchDistance:focus'));
  assert.equal(await exportCSV(), first);
  await page.click('nav [data-page=map]');
  await page.click('[data-tab=boundary]');
  const buffer = page.locator('[data-setting=buffer]');
  await buffer.fill('-5');
  await buffer.press('Tab');
  assert.equal(await buffer.inputValue(), '-5');
  assert.match(await page.innerText('#bufferError'), /420 ft/);
});

test('the sidebar splits a site, edits one group in place and leaves features out', async (t) => {
  const page = await newPage(t);
  await page.goto(base);
  await page.click('#start [data-act=sample]');
  await page.click('#project');
  await page.click('#modal [data-act="example:2"]');
  await page.click('[data-tab=boundary]');
  // The solar parcels sit either side of one wide gap.
  await page.click('[data-act=splitHere]');
  await page.waitForFunction(() => /2 outlines/.test(document.querySelector('.total')?.textContent));
  await page.locator('.groups button').first().click();
  assert.ok(await page.isVisible('#groupMark'));
  const facts = await page.innerText('.groupFacts');
  await page.fill('[data-own=buffer]', '60');
  await page.press('[data-own=buffer]', 'Tab');
  await page.waitForFunction((was) => {
    const now = document.querySelector('.groupFacts').innerText;
    return / ac/.test(now) && now !== was;
  }, facts);
  await page.fill('[data-own=name]', '');
  await page.press('[data-own=name]', 'Tab');
  assert.match(await page.innerText('#ownError'), /Enter a group name/);
  await page.click('[data-act=back]');
  assert.ok(await page.isVisible('.groups button:focus'));
  await page.click('[data-act=oneOutline]');
  await page.click('[data-act=features]');
  const total = await page.locator('[data-feature]').count();
  await page.uncheck('[data-feature="0"]');
  assert.match(await page.innerText('.groupFacts'), new RegExp(`^${total - 1} of ${total}`));
  await page.click('[data-act=includeAll]');
  assert.match(await page.innerText('.groupFacts'), new RegExp(`^${total} of ${total}`));
});

test('a click on a group opens it, a drag only moves the map, and styles reach the legend', async (t) => {
  const page = await newPage(t);
  await page.goto(base);
  await page.click('#start [data-act=sample]');
  await page.click('#project');
  await page.click('#modal [data-act="example:2"]');
  await page.click('[data-tab=boundary]');
  await page.click('[data-act=splitHere]');
  await page.waitForFunction(() => /2 outlines/.test(document.querySelector('.total')?.textContent));
  // Open a group from the list to learn where its outline is on the page.
  await page.locator('.groups button').first().click();
  const name = await page.innerText('.panelTitle');
  const spot = await page.evaluate(() => {
    const path = document.querySelector('#groupMark path');
    const { x, y } = path.getPointAtLength(0).matrixTransform(path.getScreenCTM());
    return [x, y];
  });
  await page.click('[data-act=back]');
  const coords = () => page.innerText('#coords');
  await page.mouse.move(...spot);
  await page.mouse.down();
  await page.mouse.move(spot[0] + 60, spot[1] + 40, { steps: 5 });
  await page.waitForTimeout(150);
  await page.mouse.up();
  assert.equal(await page.locator('.panelTitle').count(), 0);
  const moved = await coords();
  await page.click('#fit');
  await page.waitForFunction((was) => document.querySelector('#coords').innerText !== was, moved);
  await page.mouse.click(...spot);
  assert.equal(await page.innerText('.panelTitle'), name);
  await page.click('.panelActions [data-act^="style:group:"]');
  await page.check('[data-look=color][value="#8158b4"]', { force: true });
  await page.check('[data-look=fill][value=dots]', { force: true });
  await page.click('[data-act=back]');
  assert.equal(await page.innerText('.panelTitle'), name);
  assert.match(await page.locator('.panelActions .swatch').innerHTML(), /#8158b4/);
  await page.click('#undo');
  await page.click('#undo');
  assert.doesNotMatch(await page.locator('.panelActions .swatch').innerHTML(), /#8158b4/);
});

test('row menus work from the keyboard and return focus', async (t) => {
  const page = await newPage(t);
  await page.goto(base);
  await page.click('#start [data-act=sample]');
  await page.focus('[data-menu="layer:0"]');
  await page.keyboard.press('Enter');
  assert.ok(await page.isVisible('#rowMenu [data-act="zoomTo:layer:0"]:focus'));
  await page.keyboard.press('Escape');
  assert.ok(await page.isVisible('[data-menu="layer:0"]:focus'));
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  // A second press of the same button closes the menu.
  await page.click('[data-menu="layer:0"]');
  await page.click('[data-menu="layer:0"]');
  assert.ok(!(await page.isVisible('#rowMenu')));
  await page.click('[data-menu="layer:0"]');
  await page.click('#rowMenu [data-act="raise:0"]');
  assert.ok(await page.isVisible('[data-menu="layer:1"]:focus'));
});

test('Word and print warn before output and link to the changed citation', async (t) => {
  const page = await sample(t);
  const downloads = [];
  page.on('download', (file) => downloads.push(file));
  await page.click('nav [data-page=workflow]');
  await page.click('#inspector [data-group="2"]');
  await page.click('[data-cite="0"]');
  await page.click('nav [data-page=screen]');
  await page.fill('[data-note="0"]', 'Revised field note');
  await page.click('nav [data-page=docs]');
  await page.click('[data-act=word]');
  // The figures are drawn first.
  await page.waitForSelector('#modal [data-act=exportAnyway]');
  await page.uncheck('#modal [data-tracking]');
  assert.equal(await page.isChecked('#workspace [data-tracking]'), false);
  await page.keyboard.press('Escape');
  await page.click('#export');
  await page.click('#modal [data-act=document]');
  await page.waitForSelector('#modal [data-act=exportAnyway]');
  await page.click('#modal [data-act^="citation:"]');
  assert.ok(await page.isVisible('.stale:focus'));
  await page.click('[data-act=reviewWord]');
  assert.ok(await page.isVisible('#modal [data-act="proceed:reviewWord"]'));
  assert.equal(downloads.length, 0);
  await page.keyboard.press('Escape');
  await page.click('[data-update="0"]');
  await page.click('nav [data-page=docs]');
  assert.equal(await page.locator('.draftChecks').count(), 0);
  const [file] = await Promise.all([page.waitForEvent('download'), page.click('[data-act=word]')]);
  assert.match(file.suggestedFilename(), /\.docx$/);
  assert.equal(await file.failure(), null);
});

test('figures keep their own view and layers, and follow the template they use', async (t) => {
  const page = await newPage(t);
  await page.goto(base);
  await page.click('#start [data-act=sample]');
  await page.click('#places [data-act=newFigure]');
  await page.fill('#modal input[name=title]', 'Access routes');
  await page.click('.card:has-text("Site plan")');
  await page.click('#modal .primary');
  assert.match(await page.innerText('#placeTabs [aria-selected=true]'), /3\s*Access routes/);

  // Hiding a layer here changes neither Map nor another figure.
  await page.click('[data-tab=shown]');
  const shown = page.locator('#inspector input[type=checkbox]:checked');
  const count = await shown.count();
  await shown.last().uncheck();
  assert.equal(await shown.count(), count - 1);
  await page.click('#placeTabs [data-place="figure:f1"]');
  await page.click('#placeTabs [data-place=map]');
  assert.equal(await page.locator('#inspector [aria-label^=Show]').count(), 1);

  // A field added to the template appears on the figure.
  await page.click('#placeTabs button:has-text("Access routes")');
  await page.click('[data-tab=figure]');
  await page.click('[data-act^=editLayout]');
  await page.click('#inspector button:has-text("Add field")');
  await page.locator('#modal input').first().fill('Permit number');
  await page.click('#modal .primary');
  await page.click('[data-act=editorDone]');
  assert.ok(await page.isVisible('#inspector label:has-text("Permit number")'));

  // Undo opens what it changed.
  await page.click('#placeTabs [data-place=map]');
  await page.click('#undo');
  assert.match(await page.innerText('#placeTabs [aria-selected=true]'), /layout/);
});

test('failed previews block approval until retry and fresh verification, including page two', async (t) => {
  const page = await newPage(t);
  // Only intercept the preview export. Recognition inside the real scan module
  // still uses its own render function and the bundled sample PDF.
  await page.route('**/comments/scan.js', (route) =>
    route.fulfill({
      contentType: 'text/javascript',
      body: `export * from './scan.js?real';
        import { render as original } from './scan.js?real';
        const failed = new Set();
        export async function render(pdf, page) {
          if (pdf.numPages === 2 && !failed.has(page)) {
            failed.add(page);
            throw new Error('Simulated preview failure');
          }
          return original(pdf, page);
        }`,
    }),
  );
  await page.goto(base + 'comments/');
  await page.click('#sample');
  await page.selectOption('#jump', { index: 2 });
  const label = page.locator('.locate').filter({ hasText: 'p. 2' }).first();
  await label.waitFor({ timeout: 60000 });
  await page.fill('#notes', 'Keep on retry');
  for (const number of [1, 2]) {
    const holder = page.locator('[data-scan-page="' + number + '"]');
    await holder.locator('button').waitFor();
    assert.ok(await page.isDisabled('#checked'));
    assert.ok(await page.isDisabled('#approve'));
    assert.ok(await page.isEnabled('#flag'));
    await page.keyboard.press('Control+Enter');
    assert.equal(await page.inputValue('#jump'), '2');
    await page.click('#showScanPage');
    assert.ok(await holder.locator('button:focus').isVisible());
    await page.keyboard.press('Enter');
    await holder.locator('canvas').waitFor();
  }
  assert.equal(await page.inputValue('#notes'), 'Keep on retry');
  assert.equal(await page.isChecked('#checked'), false);
  assert.ok(await page.isDisabled('#approve'));
  await page.check('#checked');
  assert.ok(await page.isEnabled('#approve'));

  for (let i = 0; i < 3; i++) await page.click('#plus');
  await label.press('Enter');
  assert.ok(await page.isVisible('.locate:focus[aria-pressed=true]'));
  for (const mode of ['stack', 'side', 'copy', 'scan', 'stack']) {
    await page.selectOption('#paneView', mode);
    const visible = await page.evaluate(() => {
      const { part, id } = document.querySelector('#marks .entry.active').dataset;
      const mark = document.querySelector('#draft [data-part="' + part + '"][data-index="' + id + '"] text');
      const box = document.querySelector('#draft').getBoundingClientRect();
      const label = mark.getBoundingClientRect();
      const source = document.querySelector('#source');
      const second = source.querySelector('[data-scan-page="2"]').getBoundingClientRect();
      return {
        copy:
          !!box.width && label.left >= box.left && label.right <= box.right &&
          label.top >= box.top && label.bottom <= box.bottom,
        scan:
          !!source.clientWidth && second.top < source.getBoundingClientRect().bottom &&
          second.bottom > source.getBoundingClientRect().top &&
          second.right <= source.getBoundingClientRect().right + 1,
      };
    });
    assert.deepEqual(visible, { copy: mode !== 'scan', scan: mode !== 'copy' }, mode);
  }
});
