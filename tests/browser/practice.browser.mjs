import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import { createApp } from '../../src/server/app.ts';

let browser;
before(async () => { browser = await chromium.launch({ channel: 'chrome' }); });
after(async () => { await browser?.close(); });

async function setup(t, { phone = false, ready = true, importAgent = null, interviewAgent = null } = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'practice-browser-'));
  const port = Number(process.env.PRACTICE_BROWSER_PORT ?? 4397);
  const fixture = { ready, correct: false, runs: 0 };
  const { app } = createApp({
    databasePath: join(directory, 'practice.sqlite'), port, staticRoot: resolve('dist'), provider: null, importAgent, interviewAgent,
    availability: async () => ({ ready: fixture.ready, message: fixture.ready ? 'Ready' : 'Start Docker' }),
    compile: async () => ({ ok: true, executable: 'fixture', stderr: '', durationMs: 1 }),
    run: async (_language, _source, input) => {
      fixture.runs++;
      const answer = fixture.solve ? await fixture.solve(input) : input.includes('11') ? [0, 1] : [1, 2];
      return { status: 'completed', returnValue: fixture.correct ? answer : [], stdout: '', stderr: '', durationMs: 1 };
    },
    runProject: async (files, testId) => {
      fixture.runs++;
      if (fixture.projectRunner) return fixture.projectRunner(files);
      const tests = testId ? [{ id: testId, status: 'passed' }]
        : [{ id: 'test_one', status: 'passed' }, { id: 'test_two', status: 'failed' }];
      return { status: testId ? 'completed' : 'runtime_error', tests, stdout: '', stderr: '', durationMs: 1 };
    },
  });
  const page = await browser.newPage({
    viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 800 },
    colorScheme: phone ? 'light' : 'dark',
  });
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  t.after(async () => {
    if (!t.passed) t.diagnostic(await page.locator('body').innerText());
    await page.close();
    await app.close();
    rmSync(directory, { recursive: true, force: true });
    assert.deepEqual(errors, []);
  });
  const url = await app.listen({ port, host: '127.0.0.1' });
  const capture = async (name) => {
    if (process.env.PRACTICE_SCREENSHOTS) await page.screenshot({ path: join(process.env.PRACTICE_SCREENSHOTS, name + '.png') });
  };
  const button = (name) => page.getByRole('button', { name, exact: true });
  return { page, url, fixture, button, capture };
}

test('quick practice, keyboard search and the row menu preserve the library on return', async (t) => {
  const { page, url, button, capture } = await setup(t, { phone: true });
  await page.goto(url);
  await page.waitForSelector('#problem-two-sum');
  await capture('library-phone');
  assert.equal(await page.locator('.progress-badge:visible').count(), 0);
  assert.equal(await page.locator('#problem-two-sum').getAttribute('aria-describedby'), 'progress-two-sum');
  assert.equal(await page.locator('#progress-two-sum').textContent(), 'Unattempted');
  assert.equal(await page.locator('#continue-practice').count(), 0);
  await button('Quick practice').click();
  await page.waitForSelector('.monaco-editor');
  await button('Library').click();
  await page.waitForSelector('#library-search');
  await page.keyboard.press('/');
  await page.keyboard.type('no matches here');
  await button('Show all problems').click();
  await page.click('#library-filters');
  await page.selectOption('#library-topic', { label: 'Arrays' });
  await page.selectOption('#library-sort', 'easier');
  await page.setViewportSize({ width: 390, height: 480 });
  await page.click('summary[aria-label="Actions for Two Sum"]');
  await button('Delete problem').waitFor();
  await page.keyboard.press('Escape');
  const row = page.locator('#problem-two-sum');
  await row.evaluate((link) => link.scrollIntoView({ block: 'center' }));
  const offset = await page.evaluate(() => scrollY);
  assert.ok(offset > 0);
  await row.click();
  await page.waitForSelector('.monaco-editor');
  await page.goBack();
  await page.waitForSelector('#problem-two-sum:focus');
  assert.equal(await page.evaluate(() => scrollY), offset);
  await page.goForward();
  await button('Run').waitFor();
  await button('Library').click();
  await page.waitForSelector('#problem-two-sum:focus');
  assert.equal(await page.evaluate(() => scrollY), offset);
  assert.equal(await page.inputValue('#library-sort'), 'easier');
  assert.equal(await page.locator('#library-topic option:checked').innerText(), 'Arrays');
  await page.keyboard.press('/');
  await page.keyboard.type('two sum');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.monaco-editor');
  assert.match(page.url(), /#two-sum/);
});

test('run, run all and custom input give distinct feedback without submitting', async (t) => {
  const { page, url, fixture, button, capture } = await setup(t);
  await page.goto(url + '/#two-sum/python');
  await page.waitForSelector('.monaco-editor');
  await capture('workspace');
  assert.deepEqual(await page.locator('.description > h2').allTextContents(), ['Function', 'Returns', 'Constraints']);
  const drawerHeight = () => page.locator('#workspace-results').evaluate((pane) =>
    pane.clientHeight / pane.parentElement.clientHeight);
  assert.ok(await drawerHeight() <= 0.31);
  assert.match(await page.locator('.editor-language').innerText(), /solution.py/);
  assert.ok(await page.locator('.editor-language .save-state').isVisible());
  const output = page.locator('.io-grid pre').nth(1);
  assert.equal(await output.innerText(), '[0, 1]');
  assert.ok(await output.evaluate((el) => el.getBoundingClientRect().bottom <= el.closest('.results').getBoundingClientRect().bottom));
  await button('Run').click();
  await page.locator('.case-status strong').filter({ hasText: 'Wrong answer' }).waitFor();
  assert.equal(await page.locator('.expected-value mark').innerText(), '0,1');
  assert.equal(await page.locator('.actual-value mark').innerText(), '[]');
  assert.ok(await drawerHeight() > 0.4);
  await capture('mismatch');
  await button('More run options').click();
  assert.ok(await button('Run saved cases (0)').isDisabled());
  await button('Run all').click();
  await page.getByText('0/2 passed').waitFor();
  assert.equal(await button('Run all').isVisible(), false);
  fixture.correct = true;
  await page.locator('.monaco-editor .view-lines').first().click();
  await page.keyboard.press('ControlOrMeta+Enter');
  await page.locator('.case-status strong').filter({ hasText: 'Passed' }).waitFor();
  await page.keyboard.press('ControlOrMeta+Shift+Enter');
  await page.getByText('2/2 passed').waitFor();
  assert.equal(await page.locator('.io-grid mark').count(), 0);
  await button('Add or manage tests').click();
  await button('Custom input').click();
  await page.waitForSelector('#custom-input:focus');
  await page.fill('#custom-input', '[[2,7,11,15],9]');
  await button('Run').click();
  await page.locator('.case-status strong').filter({ hasText: 'Completed' }).waitFor();
  assert.equal(await page.locator('.expected-value, .io-grid mark').count(), 0);
  await button('Interviewer').click();
  await page.waitForSelector('#interviewer-pane');
  await capture('interviewer');
  const pane = page.locator('#interviewer-pane');
  const width = (await pane.boundingBox()).width;
  await page.locator('[role=separator][aria-controls=interviewer-pane]').press('ArrowLeft');
  assert.ok((await pane.boundingBox()).width > width);
  await button('Close interviewer pane').click();
  await button('Testcase').click();
  assert.equal(await page.inputValue('#custom-input'), '[[2,7,11,15],9]');
});

test('save a failed custom run privately and rerun it after reload', async (t) => {
  const { page, url, fixture, button, capture } = await setup(t);
  const requests = [];
  page.on('request', (request) => {
    if (request.method() === 'POST') requests.push({ path: new URL(request.url()).pathname, body: request.postDataJSON() });
  });
  await page.goto(url + '/#two-sum/python');
  await button('Add or manage tests').click();
  await button('Custom input').click();
  const input = '[[1, 4, 3], 7]';
  await page.fill('#custom-input', input);
  fixture.correct = true;
  fixture.solve = () => null;
  await button('Run').click();
  await page.getByText('Runtime error', { exact: true }).waitFor();
  await button('Save as test case').click();
  const dialog = page.getByRole('dialog');
  const output = dialog.getByLabel('Expected output');
  assert.equal(await dialog.getByLabel('Input').inputValue(), input);
  assert.equal(await output.inputValue(), '');
  assert.ok(await output.evaluate((field) => field === document.activeElement));
  await capture('save-test-case');
  await output.fill('false');
  await button('Save case').click();
  await dialog.getByRole('alert').waitFor();
  await output.fill('[1, 2]');
  await button('Save case').click();
  await page.getByRole('tab', { name: 'Saved 1', selected: true }).waitFor();
  assert.equal(requests.length, 1);
  await page.reload();
  await page.getByRole('tab', { name: 'Saved 1' }).click();
  assert.deepEqual(await page.locator('.io-grid pre').allTextContents(), [input, '[1, 2]']);
  fixture.correct = false;
  await button('Run').click();
  await page.getByRole('tab', { name: 'Saved 1, Wrong answer' }).waitFor();
  assert.equal(await page.locator('.actual-value mark').innerText(), '[]');
  fixture.correct = true;
  fixture.solve = undefined;
  await button('Run').click();
  await page.getByRole('tab', { name: 'Saved 1, Passed' }).waitFor();
  await capture('saved-case-result');
  for (const { path, body } of requests) {
    assert.equal(path, '/api/problems/two-sum/run');
    assert.deepEqual(Object.keys(body).sort(), ['input', 'source']);
    assert.equal(body.input, input);
  }
  await button('More run options').click();
  await button('Run all').click();
  await page.getByText('2/2 passed').waitFor();
  await page.getByRole('tab', { name: 'Saved 1' }).click();
  await button('Add or manage tests').click();
  page.once('dialog', (confirmation) => confirmation.accept());
  await button('Remove saved case').click();
  await page.getByRole('tab', { name: 'Saved 1' }).waitFor({ state: 'detached' });
  await page.reload();
  await button('Run').waitFor();
  assert.equal(await page.getByRole('tab', { name: 'Saved 1' }).count(), 0);
});

test('a saved class case survives a storage retry and stays scoped to the question', async (t) => {
  const { page, url, fixture, button } = await setup(t);
  await page.goto(url + '/#min-stack/python');
  await button('Add or manage tests').click();
  await button('Custom input').click();
  await page.fill('#custom-input', '{"constructorArgs":[],"calls":[{"method":"push","args":[7]},{"method":"top","args":[]}]}');
  await button('Save as test case').click();
  await page.getByRole('dialog').getByLabel('Expected output').fill('[null,7]');
  await page.evaluate(() => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key.includes('saved-cases')) {
        Storage.prototype.setItem = write;
        throw new DOMException('Full', 'QuotaExceededError');
      }
      write.call(this, key, value);
    };
  });
  await button('Save case').click();
  await page.getByRole('alert').filter({ hasText: 'browser storage' }).waitFor();
  assert.equal(await page.getByRole('tab', { name: 'Saved 1' }).count(), 0);
  await button('Save case').click();
  await page.getByRole('tab', { name: 'Saved 1', selected: true }).waitFor();
  await page.getByLabel('Language', { exact: true }).selectOption('javascript');
  await page.waitForURL(/#min-stack\/javascript$/);
  await page.getByRole('tab', { name: 'Saved 1' }).click();
  fixture.correct = true;
  fixture.solve = () => [null, 7];
  await button('Run').click();
  await page.getByRole('tab', { name: 'Saved 1, Passed' }).waitFor();
  await button('More run options').click();
  await button('Run saved cases (1)').click();
  await page.getByText('1/1 passed').waitFor();
  await page.getByRole('tab', { name: 'Saved 1, Passed' }).waitFor();
  assert.deepEqual(await page.locator('.class-case tbody tr:last-child td').allTextContents(), ['7', '7']);
  await page.goto(url + '/#two-sum/javascript');
  await page.getByRole('heading', { name: 'Two Sum' }).waitFor();
  assert.equal(await page.getByRole('tab', { name: /Saved/ }).count(), 0);
});

test('a phone can recover the runner and resume a saved JavaScript draft after Back', async (t) => {
  const { page, url, fixture, button, capture } = await setup(t, { phone: true, ready: false });
  await page.goto(url);
  await page.click('#problem-two-sum');
  await page.getByLabel('Language', { exact: true }).selectOption('javascript');
  await button('Check runner').waitFor();
  await page.waitForSelector('.monaco-editor');
  assert.ok(await button('Run').isDisabled());
  fixture.ready = true;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.waitForSelector('.action-run:enabled');
  assert.equal(fixture.runs, 0);
  await capture('workspace-phone');
  assert.ok(await button('Run').evaluate((el) => el.getBoundingClientRect().bottom < innerHeight));
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.locator('.monaco-editor .view-lines').first().click();
  await page.keyboard.insertText('resume_marker');
  await page.goBack();
  await page.waitForSelector('#progress-two-sum:visible');
  await page.click('#continue-practice');
  await page.locator('.view-lines').getByText(/resume_marker/).first().waitFor();
  assert.equal(await page.getByLabel('Language', { exact: true }).inputValue(), 'javascript');
  await button('Library').click();
  await page.reload();
  await page.click('#problem-pair-sum');
  await page.waitForSelector('.monaco-editor');
  assert.equal(await page.getByLabel('Language', { exact: true }).inputValue(), 'javascript');
});

test('browsing a project does not count and a failed test resumes the worked attempt', async (t) => {
  const { page, url, fixture, button } = await setup(t, { ready: false });
  await page.goto(url);
  await page.click('#problem-duplicate-notifications');
  await button('Check runner').waitFor();
  assert.ok(await button('Run tests').isDisabled());
  assert.ok(await button('Submit').isDisabled());
  await button('Library').click();
  await page.waitForSelector('#problem-duplicate-notifications');
  assert.equal(await page.locator('#continue-practice').count(), 0);
  await page.click('#problem-duplicate-notifications');
  await button('Check runner').waitFor();
  fixture.ready = true;
  await button('Check runner').click();
  await button('Run tests').click();
  await page.locator('summary').filter({ hasText: 'Attempt 1' }).click();
  await button('New attempt').click();
  await page.locator('summary').filter({ hasText: 'Attempt 2' }).waitFor();
  await button('Library').click();
  await page.click('#continue-practice');
  await page.locator('summary').filter({ hasText: 'Attempt 1' }).waitFor();
  assert.equal(fixture.runs, 1);
  await page.locator('summary').filter({ hasText: 'Attempt 1' }).click();
  await page.getByRole('button', { name: /^Attempt 2/ }).click();
  await page.waitForSelector('.monaco-editor');
  await page.reload();
  await page.locator('summary').filter({ hasText: 'Attempt 2' }).waitFor();
  await page.locator('.view-lines').first().click();
  await page.keyboard.insertText('unsaved_marker');
  await page.waitForSelector('.dirty-dot');
  page.once('dialog', (dialog) => dialog.dismiss());
  await page.goBack();
  await page.waitForURL(/#duplicate-notifications\/attempt\//);
  await page.locator('.view-lines').getByText(/unsaved_marker/).first().waitFor();
});

test('the collapsed Tests bar restores only the selected attempt’s last run or rerun', async (t) => {
  const { page, url, button, fixture, capture } = await setup(t);
  await page.goto(url);
  await page.click('#problem-duplicate-notifications');
  await button('Run tests').click();
  const summary = page.locator('.codebase-test-summary');
  await summary.filter({ hasText: '1/2 passed' }).waitFor();
  await page.reload();
  await summary.filter({ hasText: 'Last run · 1/2 passed' }).waitFor();
  await button('Expand tests').waitFor();
  await page.waitForSelector('.monaco-editor .view-lines');
  await capture('project-resumed');
  await button('Expand tests').click();
  await button('Rerun test_two').click();
  await summary.filter({ hasText: 'Rerun · 1/1 passed' }).waitFor();
  await page.route('**/run-tests', (route) => route.fulfill({
    status: 503, json: { message: 'Test service unavailable' },
  }), { times: 1 });
  await button('Run tests').click();
  await page.getByText('Test service unavailable').waitFor();
  assert.equal(await summary.innerText(), 'Rerun · 1/1 passed');
  await page.reload();
  await summary.filter({ hasText: 'Last rerun · 1/1 passed' }).waitFor();
  await page.locator('.codebase-attempt-menu summary').click();
  await button('New attempt').click();
  await page.locator('.codebase-attempt-menu summary').filter({ hasText: 'Attempt 2' }).waitFor();
  await page.waitForSelector('.monaco-editor');
  assert.equal(await summary.count(), 0);
  assert.equal(fixture.runs, 2);
});

test('project files protect the starter, unsaved tabs and existing paths', async (t) => {
  const { page, url, button, capture } = await setup(t);
  await page.goto(url);
  await page.click('#problem-duplicate-notifications');
  await page.waitForSelector('.monaco-editor .view-lines');
  await button('Run tests').click();
  await page.getByText('1/2 passed').waitFor();
  await button('Collapse tests').click();
  await page.locator('.view-lines').first().click();
  await page.keyboard.insertText('keep_this_edit');
  await page.waitForSelector('.dirty-dot');
  await button('New file').click();
  const path = page.getByLabel('File path');
  await page.waitForSelector('.file-dialog input:focus');
  await path.fill('../worker.py');
  await path.press('Enter');
  await page.getByRole('alert').filter({ hasText: 'relative path' }).waitFor();
  await path.fill('notifications/worker.py');
  await button('Create file').click();
  await page.getByRole('alert').filter({ hasText: 'already exists' }).waitFor();
  await path.fill('utils/helpers.py');
  await path.press('Enter');
  const remove = button('Delete utils/helpers.py');
  await remove.waitFor();
  await page.locator('.codebase-test-summary').filter({ hasText: 'edited' }).waitFor();
  assert.equal(await button('Delete notifications/worker.py').count(), 0);
  assert.equal(await button('Open utils/helpers.py').getAttribute('aria-current'), 'true');
  await page.waitForSelector('.monaco-editor:focus-within');
  assert.ok(await remove.evaluate((el) =>
    el.getBoundingClientRect().bottom <= el.closest('nav').getBoundingClientRect().bottom));
  await page.keyboard.insertText('temporary');
  await remove.click();
  await page.getByText(/Unsaved changes will be lost/).waitFor();
  await capture('project-delete');
  await button('Cancel').click();
  await page.locator('.view-lines').getByText('temporary').waitFor();
  await remove.click();
  await button('Delete file').click();
  await page.locator('.view-lines').getByText(/keep_this_edit/).first().waitFor();
  assert.equal(await button('Reopen file').count(), 0);
  assert.equal(await button('Open utils/helpers.py').count(), 0);
  await button('Save files').click();
  await page.waitForSelector('.dirty-dot', { state: 'detached' });
  await page.reload();
  await page.locator('.view-lines').getByText(/keep_this_edit/).first().waitFor();
  assert.equal(await button('Open utils/helpers.py').count(), 0);
});

test('Codebase Submit saves files and keeps private verdicts separate by attempt', async (t) => {
  const { page, url, fixture, button, capture } = await setup(t);
  let submitted;
  fixture.projectRunner = (files) => {
    const grade = files.some(({ path }) => path === 'tests/test_author.py');
    if (grade && submitted) return {
      status: 'completed', stdout: 'private log', stderr: '', durationMs: 1,
      tests: ['test_contract', 'test_edges'].map((name) => ({ id: 'test_author.AuthorChecks.' + name, status: 'passed' })),
    };
    if (grade) submitted = files;
    return { status: 'runtime_error', stdout: '', stderr: grade ? 'private log' : 'practice log', durationMs: 1 };
  };
  await page.goto(url + '/#duplicate-notifications');
  await page.locator('.view-lines').first().click();
  await page.keyboard.insertText('save_before_submit');
  await page.waitForSelector('.dirty-dot');
  await button('Submit').click();
  const history = page.getByRole('region', { name: 'Attempt submission history' });
  await history.getByText('Author checks failed').waitFor();
  assert.ok(submitted.some(({ source }) => source.includes('save_before_submit')));
  assert.ok(!submitted.some(({ path }) => path === 'tests/test_worker.py'));
  assert.equal(await page.locator('.dirty-dot').count(), 0);
  await capture('codebase-submit');
  await button('Run tests').click();
  await page.getByText('practice log').waitFor();
  await button('Submissions').click();
  assert.equal(await history.locator('li').count(), 1);
  assert.doesNotMatch(await page.locator('body').innerText(), /private log|practice log/);
  await button('Tests').click();
  await page.getByText('practice log').waitFor();
  await button('Submit').click();
  await history.getByText('Author checks passed').waitFor();
  assert.doesNotMatch(await page.locator('body').innerText(), /private log|test_author/);
  await page.reload();
  await button('Submissions').click();
  await history.getByText('Author checks failed').waitFor();
  assert.deepEqual(await history.locator('strong').allTextContents(), ['Author checks passed', 'Author checks failed']);
  await page.locator('summary').filter({ hasText: 'Attempt 1' }).click();
  await button('New attempt').click();
  await page.locator('summary').filter({ hasText: 'Attempt 2' }).waitFor();
  await button('Submissions').click();
  await history.getByText(/Submit to check/).waitFor();
  assert.equal(await history.locator('li').count(), 0);
  assert.equal(fixture.runs, 3);
});

test('manual import retains pasted text across formats and opens with zero approved cases', async (t) => {
  const { page, url, button, capture } = await setup(t, { phone: true });
  await page.goto(url);
  await page.click('#library-import');
  const statement = page.getByRole('textbox', { name: 'Problem statement' });
  const format = page.locator('#import-problem-format');
  assert.equal(await format.inputValue(), 'auto');
  assert.ok(await button('Describe a problem').isDisabled());
  assert.equal(await page.locator('#draft-heading').isVisible(), false);
  const prompt = 'Return the number `seven`.\n\n```python\n  return 7\n```';
  await statement.fill(prompt);
  await format.selectOption('codebase');
  await format.selectOption('function');
  assert.equal(await statement.inputValue(), prompt);
  await capture('import-phone');
  await button('Start manual draft').click();
  await page.getByLabel('Title', { exact: true }).fill('Lucky seven');
  assert.ok(await page.locator('#draft-heading').isVisible());
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const details = page.locator('.import-details');
  await details.locator('summary').click();
  const topics = details.getByLabel(/Topics/);
  await topics.fill('x'.repeat(60));
  await details.locator('summary').click();
  await button('Save & practice').click();
  await topics.waitFor();
  await topics.fill('Numbers');
  await button('Save & practice').click();
  await page.waitForSelector('.monaco-editor');
  assert.equal(await page.locator('h1').innerText(), 'Lucky seven');
  assert.ok(await button('Submit').isDisabled());
  assert.ok(await page.locator('#custom-input').isVisible());
  await button('Problem').click();
  assert.equal(await page.locator('.problem-statement p code').innerText(), 'seven');
  assert.equal(await page.locator('.problem-statement pre code').textContent(), '  return 7');
});

test('Appearance applies the selected theme immediately and remembers it across reloads', async (t) => {
  const { page, url, button, capture } = await setup(t);
  await page.goto(url);
  await button('Settings').click();
  await page.getByRole('heading', { name: 'Appearance' }).waitFor();
  assert.equal(await button('System').getAttribute('aria-pressed'), 'true');
  for (const name of ['Light', 'Dark', 'System']) {
    await button(name).click();
    const expected = name === 'System' ? null : name.toLowerCase();
    assert.equal(await page.locator('html').getAttribute('data-theme'), expected);
    await page.reload();
    await page.getByRole('heading', { name: 'Problem library' }).waitFor();
    assert.equal(await button(name).getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('html').getAttribute('data-theme'), expected);
    await capture('appearance-' + name);
  }
});

test('the page background is plain in both themes', async (t) => {
  const { page, url } = await setup(t);
  await page.goto(url);
  await page.waitForSelector('#library-search');
  const colors = new Set();
  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme });
    const [root, body] = await page.evaluate(() =>
      [document.documentElement, document.body].map((element) => {
        const style = getComputedStyle(element);
        return { image: style.backgroundImage, color: style.backgroundColor };
      }));
    assert.equal(root.image, 'none');
    assert.equal(body.image, 'none');
    colors.add(root.color);
  }
  assert.equal(colors.size, 2);
});

test('a file preview and generated cases require explicit approval before submitting', async (t) => {
  const { page, url, button } = await setup(t, { importAgent: {
    provider: 'Codex CLI',
    async complete(instructions) {
      if (instructions.startsWith('# Generate test cases')) return { cases: [{ input: '[4]', output: '8' }] };
      return {
        title: 'Double', statement: 'Double an integer.', inputFormat: 'One number.', outputFormat: 'Twice the number.',
        difficulty: 'Easy', format: 'function', topics: [], constraints: [], examples: [{ input: '[2]', output: '4' }],
        signature: { name: 'doubleIt', parameters: [{ name: 'x', type: 'int' }], returnType: 'int' },
      };
    },
  } });
  await page.goto(url + '/#import');
  await button('Upload a file').click();
  await page.getByLabel('Problem file').setInputFiles({
    name: 'double.md', mimeType: 'text/markdown', buffer: Buffer.from('Double an integer.'),
  });
  await button('Preview draft').click();
  await button('Save & practice').click();
  await button('Add or manage tests').click();
  await page.fill('#generate-count', '1');
  await button('Generate test cases').click();
  await page.getByRole('tab', { name: 'Case 2' }).waitFor();
  await button('Dismiss generation status').click();
  await button('Add or manage tests').click();
  await button('Custom input').click();
  await page.fill('#custom-input', '[9]');
  await button('Save as test case').click();
  await page.getByRole('dialog').getByLabel('Expected output').fill('18');
  await button('Save case').click();
  await page.getByRole('tab', { name: 'Saved 1', selected: true }).waitFor();
  assert.ok(await button('Submit').isDisabled());
  await button('Add or manage tests').click();
  const approval = page.waitForResponse('**/approve-examples');
  await button('Use examples for Submit').click();
  const cases = await (await approval).json();
  assert.equal(cases.testCount, 2);
  assert.equal(cases.examples.length, 2);
  await page.waitForSelector('.action-submit:enabled');
  assert.equal(await page.locator('#case-options').isVisible(), false);
});

test('importing a project bundle opens the new local copy', async (t) => {
  const { page, url, button } = await setup(t);
  const bundle = await page.request.get(url + '/api/problems/duplicate-notifications/codebase/bundle');
  assert.ok(bundle.ok());
  await page.goto(url + '/#import');
  await page.selectOption('#import-problem-format', 'codebase');
  await button('Import a bundle').click();
  await page.locator('input[name=bundle]').setInputFiles({
    name: 'starter.json', mimeType: 'application/json', buffer: await bundle.body(),
  });
  await button('Import & practice').click();
  await page.waitForSelector('.monaco-editor');
  assert.match(page.url(), /#imported-.*\/attempt\//);
  await button('Run tests').waitFor();
  assert.equal(await button('Submit').count(), 0);
  assert.equal(await button('Submissions').count(), 0);
});

test('a failed save keeps the editor open on Back until the draft can be retried', async (t) => {
  const { page, url, button } = await setup(t);
  const draft = '**/api/problems/two-sum/draft?*';
  await page.route(draft, (route) => route.fulfill({ status: 503, json: { message: 'Save failed' } }));
  await page.goto(url);
  await page.click('#problem-two-sum');
  await page.locator('.view-lines').first().click();
  await page.keyboard.insertText('keep_this_edit');
  await page.goBack();
  await button('Retry save').waitFor();
  assert.match(page.url(), /#two-sum/);
  await page.unroute(draft);
  await button('Retry save').click();
  await page.getByText('Draft saved').waitFor();
  await page.goBack();
  await page.click('#continue-practice');
  await page.locator('.view-lines').getByText(/keep_this_edit/).first().waitFor();
});

test('a Python-only question preserves a C++ preference and keeps long case lists navigable', async (t) => {
  const { page, url, button } = await setup(t);
  await page.goto(url);
  const language = page.getByRole('combobox', { name: 'Language' });
  await page.click('#problem-pair-sum');
  await language.selectOption('cpp');
  await page.waitForURL(/#pair-sum\/cpp$/);
  await button('Library').click();
  await page.reload();

  // Simulate a legacy question whose workspace falls back to Python.
  await page.route('**/api/problems/two-sum?*', async (route) => {
    const response = await route.fetch({ url: url + '/api/problems/two-sum?language=python' });
    const data = await response.json();
    data.language = 'python';
    data.problem.supportedLanguages = ['python'];
    data.problem.examples = Array(100).fill(data.problem.examples[0]);
    data.problem.caseCount = 100;
    await route.fulfill({ json: data });
  });
  await page.click('#problem-two-sum');
  await page.waitForURL(/#two-sum\/python$/);
  assert.equal(await language.inputValue(), 'python');
  await page.getByRole('tab', { name: 'Case 1', exact: true }).press('End');
  await page.waitForSelector('#test-tab-99:focus');
  await page.waitForFunction(() => {
    const tab = document.querySelector('#test-tab-99');
    return tab.getBoundingClientRect().right <= tab.parentElement.getBoundingClientRect().right + 1;
  });
  await button('Library').click();
  await page.click('#problem-pair-sum');
  assert.equal(await language.inputValue(), 'cpp');
});

test('interviewer settings stay compact and changing the model preserves the draft', async (t) => {
  const { page, url, button, capture } = await setup(t);
  await page.route('**/api/problems/two-sum/interview', (route) => route.fulfill({
    json: { available: true, models: [{ id: 'sample', name: 'Sample' }], interview: null },
  }));
  await page.goto(url + '/#two-sum');
  await button('Interviewer').click();
  const message = page.getByRole('textbox', { name: 'Message' });
  await message.waitFor();
  await capture('interviewer-ready');
  await message.fill('Use a hash map');
  const settings = page.getByText('Model settings', { exact: true });
  const select = page.locator('.interview-model select');
  assert.equal(await select.isVisible(), false);
  await settings.click();
  await select.selectOption(':custom');
  assert.ok(await button('Send').isDisabled());
  await page.getByLabel('Model ID', { exact: true }).fill('sample');
  await settings.click();
  await button('Close interviewer pane').click();
  await button('Interviewer').click();
  assert.equal(await message.inputValue(), 'Use a hash map');
  assert.ok(await button('Send').isEnabled());
  await settings.click();
  assert.equal(await page.getByLabel('Model ID', { exact: true }).inputValue(), 'sample');
});

test('End interview saves elapsed practice time and leaves the unsent answer and code private', async (t) => {
  const turns = [];
  const interviewAgent = {
    async models() { return []; },
    async turn(turn) {
      turns.push(turn);
      return {
        sessionId: '83cffaed-1020-466c-9a44-2ea4557dc9b1',
        text: turn.message === 'End interview' ? JSON.stringify({
          strength: 'Your map gives constant-time lookups.',
          missedEdgeCase: 'Equal values need two distinct indices.',
          practice: 'Trace [3, 3] with a target of 6.',
        }) : 'What if both numbers are equal?',
      };
    },
  };
  const { page, url, button, capture } = await setup(t, { interviewAgent });
  await page.addInitScript(() => {
    localStorage.setItem('practice-room.timer.two-sum', JSON.stringify({
      mode: 'down', durationMs: 1800000, elapsedMs: 125000, startedAt: null,
    }));
  });
  await page.goto(url + '/#two-sum');
  await button('Interviewer').click();
  const message = page.getByRole('textbox', { name: 'Message' });
  await message.fill('I would use a hash map.');
  assert.equal(await button('End interview').count(), 0);
  await button('Send').click();
  await button('End interview').waitFor();
  await message.fill('Unsent answer');
  const code = page.getByLabel('Include current code');
  await code.check();
  await button('End interview').click();
  const log = page.getByRole('log', { name: 'Interview transcript' });
  await log.getByText('Interview recap', { exact: true }).waitFor();
  assert.match(await log.innerText(), /02:05 elapsed/);
  assert.equal(turns[1].message, 'End interview');
  assert.equal(turns[1].code, undefined);
  assert.equal(await message.inputValue(), 'Unsent answer');
  assert.ok(await code.isChecked());
  await capture('interview-recap');
  await page.reload();
  await button('Interviewer').click();
  await log.getByText('Interview recap', { exact: true }).waitFor();
  assert.match(await log.innerText(), /Trace \[3, 3\]/);
  assert.equal(await button('End interview').count(), 0);
  await message.fill('How would I test that?');
  await button('Send').click();
  await button('End interview').waitFor();
  await button('New interview').click();
  await log.waitFor({ state: 'hidden' });
  assert.equal(await button('End interview').count(), 0);
  assert.equal(turns.length, 3);
});

test('Test Result follows Run and Submit opens separate feedback alongside the editor', async (t) => {
  const { page, url, button, fixture, capture } = await setup(t);
  await page.goto(url + '/#two-sum');
  await page.waitForSelector('.monaco-editor');
  await button('Run').click();
  await page.waitForSelector('.actual-value mark');
  assert.equal(await button('Test Result').getAttribute('aria-pressed'), 'true');
  await button('Testcase').click();
  assert.equal(await page.locator('.actual-value').count(), 0);
  await button('Test Result').click();
  assert.equal(await page.locator('.actual-value pre').innerText(), '[]');
  await button('Submit').click();
  await page.waitForSelector('.submission-history .actual-value');
  assert.equal(await button('Submissions').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('.submission-verdict h2').innerText(), 'Wrong answer');
  await capture('submission');
  await button('Description').click();
  await page.waitForSelector('.problem-statement');
  fixture.correct = true;
  await button('Submit').click();
  await page.getByText('2 / 5 test cases passed').waitFor();
  assert.equal(await page.locator('.submission-history .io-grid').count(), 0);
  assert.ok(await page.locator('.monaco-editor').isVisible());
});

test('phone shows the selected output and opens the accepted submission from a collapsed brief', async (t) => {
  const { page, url, button, fixture, capture } = await setup(t, { phone: true });
  await page.goto(url + '/#two-sum');
  await page.waitForSelector('.monaco-editor');
  await button('Run').click();
  await page.waitForSelector('.actual-value mark');
  await capture('result-phone');
  assert.ok(await page.locator('.actual-value pre').evaluate((el) =>
    el.getBoundingClientRect().bottom <= el.closest('.results').getBoundingClientRect().bottom));
  fixture.correct = true;
  fixture.solve = (input) => {
    const [nums, target] = JSON.parse(input);
    for (const [i, value] of nums.entries()) {
      const j = nums.indexOf(target - value, i + 1);
      if (j >= 0) return [i, j];
    }
    return [];
  };
  await button('Submit').click();
  await page.getByText('5 / 5 test cases passed').waitFor();
  assert.equal(await page.locator('.submission-verdict h2').innerText(), 'Accepted');
  assert.equal(await page.locator('.submission-history .io-grid').count(), 0);
  await button('Close problem pane').click();
  await button('Library').click();
  await page.waitForSelector('#progress-two-sum:visible');
  assert.equal(await page.locator('#progress-two-sum').innerText(), 'Solved');
});

test('Redo later keeps normal opens safe and starts a fresh draft only on confirmation', async (t) => {
  const { page, url, button, capture } = await setup(t);
  await page.goto(url + '/#two-sum/javascript');
  await page.locator('.view-lines').first().click();
  await page.keyboard.insertText('unfinished_marker');
  const toggle = button('Redo later');
  await toggle.click();
  await page.waitForSelector('.redo-toggle[aria-pressed=true]');
  await page.getByText('Draft saved', { exact: true }).waitFor();
  await page.reload();
  await page.waitForSelector('.redo-toggle[aria-pressed=true]');
  await toggle.click();
  await page.waitForSelector('.redo-toggle[aria-pressed=false]');
  await button('Library').click();
  await page.waitForSelector('#problem-two-sum');
  assert.equal(await page.locator('#library-redo').count(), 0);
  await page.click('#problem-two-sum');
  await toggle.click();
  await page.waitForSelector('.redo-toggle[aria-pressed=true]');
  await button('Library').click();
  await button('Redo later (1)').click();
  assert.equal(await page.locator('.problem-link').count(), 1);
  await capture('redo-library');
  await button('Redo Two Sum').click();
  await page.getByText(/Start from the JavaScript starter/).waitFor();
  await button('Cancel').click();
  await page.click('#problem-two-sum');
  await page.locator('.view-lines').getByText(/unfinished_marker/).first().waitFor();
  await button('Library').click();
  await button('Redo Two Sum').click();
  await button('Start redo').click();
  await page.waitForSelector('.monaco-editor');
  assert.equal(await page.getByLabel('Language', { exact: true }).inputValue(), 'javascript');
  assert.equal(await toggle.getAttribute('aria-pressed'), 'false');
  assert.doesNotMatch(await page.locator('.view-lines').first().innerText(), /unfinished_marker/);
  await page.getByText('Previous JavaScript drafts (1)').click();
  await page.locator('.legacy-draft pre').filter({ hasText: 'unfinished_marker' }).waitFor();
  await capture('redo-workspace');
});

test('project redo respects unsaved changes and keeps earlier attempts accessible', async (t) => {
  const { page, url, button } = await setup(t);
  await page.goto(url + '/#duplicate-notifications');
  await page.locator('.view-lines').first().click();
  await page.keyboard.insertText('project_marker');
  await page.waitForSelector('.dirty-dot');
  await button('Redo later').click();
  await page.waitForSelector('.redo-toggle[aria-pressed=true]');
  page.once('dialog', (dialog) => dialog.dismiss());
  await button('Library').click();
  await page.waitForSelector('.dirty-dot');
  await button('Save files').click();
  await page.waitForSelector('.dirty-dot', { state: 'detached' });
  await button('Library').click();
  await button('Redo Fix Duplicate Notifications').click();
  await button('Start redo').click();
  await page.locator('summary').filter({ hasText: 'Attempt 2' }).waitFor();
  await page.waitForSelector('.monaco-editor');
  assert.doesNotMatch(await page.locator('.view-lines').first().innerText(), /project_marker/);
  await page.locator('summary').filter({ hasText: 'Attempt 2' }).click();
  await page.getByRole('button', { name: /^Attempt 1/ }).click();
  await page.locator('.view-lines').getByText(/project_marker/).first().waitFor();
});

async function savedWorkspace(t, language = 'python') {
  const setupResult = await setup(t);
  const { page, url, fixture } = setupResult;
  const cases = [
    { input: '[[1,2],3]', output: '[0,1]' },
    { input: '[[2,3,4],7]', output: '[1,2]' },
    { input: '[[4,5],9]', output: '[0,1]' },
    { input: '[[2147483648,1],2147483649]', output: '[0,1]' },
  ];
  await page.addInitScript(items => localStorage.setItem('practice-room.saved-cases.function.two-sum', JSON.stringify(items)), cases);
  fixture.correct = true;
  fixture.solve = () => [0, 1];
  await page.goto(url + '/#two-sum/' + language);
  await page.waitForSelector('.monaco-editor');
  return { ...setupResult, cases };
}

test('Run saved cases filters incompatible inputs and selects the first failure without sharing answers', async t => {
  const { page, button, cases, capture } = await savedWorkspace(t, 'cpp');
  const sent = [];
  page.on('request', request => {
    if (request.method() === 'POST') sent.push([new URL(request.url()).pathname, request.postDataJSON()]);
  });
  await button('More run options').click();
  await button('Run saved cases (3)').click();
  await page.getByRole('tab', { name: 'Saved 2, Wrong answer', selected: true }).waitFor();
  await page.getByText('2/3 passed').waitFor();
  assert.ok(!await button('Run saved cases (3)').isVisible());
  assert.deepEqual(await page.locator('.io-grid pre').allTextContents(), [cases[1].input, '[1,2]', '[0,1]']);
  assert.deepEqual(sent, cases.slice(0, 3).map(({ input }) => ['/api/problems/two-sum/run', { input, source: sent[0][1].source }]));
  await capture('saved-batch');
  await page.getByRole('tab', { name: 'Saved 3, Passed' }).click();
  assert.equal(await page.locator('.io-grid pre').first().innerText(), cases[2].input);
  await button('More run options').click();
  await button('Run all').click();
  await page.getByText('1/2 passed').waitFor();
  assert.equal(await page.getByRole('tab', { name: /Saved .*Passed/ }).count(), 0);
});

test('cancelling a saved batch preserves the draft, results and history and blocks overlapping work', async t => {
  const { page, button, url } = await savedWorkspace(t);
  const detail = async () => (await page.request.get(url + '/api/problems/two-sum?language=python')).json();
  const before = await detail();
  const release = Promise.withResolvers();
  const sent = [];
  await page.route('**/two-sum/run?*', async route => {
    sent.push(route.request().postDataJSON());
    if (sent.length === 2) await release.promise;
    await route.continue();
  });
  try {
    await button('More run options').click();
    await button('Run saved cases (4)').click();
    await page.getByText('Running saved case 2 of 4').waitFor();
    assert.ok(await button('Submit').isDisabled());
    assert.ok(await button('More run options').isDisabled());
    await page.locator('.monaco-editor .view-lines').first().click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.insertText('# keep my draft');
    await page.keyboard.press('ControlOrMeta+Enter');
    await button('Cancel').click();
  } finally {
    release.resolve();
  }
  await page.getByText('Cancelled · 2 not run').waitFor();
  assert.equal(sent.length, 2);
  assert.equal(sent[0].source, sent[1].source);
  await page.getByRole('tab', { name: 'Saved 3 · Not run' }).click();
  await page.getByText('Not run', { exact: true }).waitFor();
  await page.getByRole('tab', { name: 'Saved 1, Passed' }).click();
  await page.getByText('Draft saved', { exact: true }).waitFor();
  const after = await detail();
  assert.equal(after.draft, '# keep my draft');
  assert.deepEqual(after.submissions, before.submissions);
});

test('a saved batch ignores late results after leaving the question', { timeout: 15000 }, async t => {
  const { page, button } = await savedWorkspace(t);
  const release = Promise.withResolvers();
  const started = Promise.withResolvers();
  const finished = Promise.withResolvers();
  let calls = 0;
  await page.route('**/two-sum/run?*', async route => {
    calls++;
    started.resolve();
    await release.promise;
    await route.continue();
    finished.resolve();
  });
  await button('More run options').click();
  await button('Run saved cases (4)').click();
  try {
    await started.promise;
    await button('Library').click();
    await page.waitForSelector('#library-search');
  } finally {
    release.resolve();
  }
  await finished.promise;
  await page.click('#problem-two-sum');
  await page.waitForSelector('.monaco-editor');
  assert.equal(calls, 1);
  assert.equal(await button('Testcase').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('.case-outcome').count(), 0);
});

for (const [action, endpoint] of [
  ['Run', 'run'], ['Run all', 'run-all'], ['Submit', 'submit'], ['Run saved cases (4)', 'run'],
]) {
  test('switching questions waits for ' + action + ' before starting saved cases', { timeout: 15000 },
    t => checkRunnerAfterSwitch(t, action, endpoint));
}

test('switching questions releases the runner after a failed request', { timeout: 15000 },
  t => checkRunnerAfterSwitch(t, 'Run', 'run', true));

async function checkRunnerAfterSwitch(t, action, endpoint, failRequest = false) {
  const { page, button, fixture, cases } = await savedWorkspace(t);
  await page.evaluate(items => localStorage.setItem('practice-room.saved-cases.function.pair-sum', JSON.stringify(items)), cases.slice(0, 2));
  const started = Promise.withResolvers();
  const release = Promise.withResolvers();
  const requests = [];
  page.on('request', request => {
    if (request.method() === 'POST') requests.push(new URL(request.url()).pathname);
  });
  fixture.solve = async input => {
    started.resolve();
    await release.promise;
    return input === cases[1].input ? [1, 2] : [0, 1];
  };
  if (failRequest) {
    await page.route('**/two-sum/run?*', async route => {
      started.resolve();
      await release.promise;
      await route.abort();
    });
  }
  try {
    if (action === 'Run all' || action.startsWith('Run saved')) await button('More run options').click();
    await button(action).click();
    await started.promise;
    await button('Library').click();
    await page.click('#problem-pair-sum');
    await page.waitForSelector('.monaco-editor');
    assert.ok(await button('Run').isDisabled());
    assert.ok(await button('More run options').isDisabled());
    assert.ok(await button('Submit').isDisabled());
    await page.getByText('Finishing previous run…').waitFor();
    await page.locator('.monaco-editor .view-lines').first().click();
    await page.keyboard.press('ControlOrMeta+Enter');
    await page.keyboard.press('ControlOrMeta+Shift+Enter');
  } finally {
    release.resolve();
  }
  await button('More run options').click();
  await button('Run saved cases (2)').click();
  await page.getByText('2/2 passed').waitFor();
  assert.deepEqual(requests, ['/api/problems/two-sum/' + endpoint, '/api/problems/pair-sum/run', '/api/problems/pair-sum/run']);
}

test('topic progress covers the full library and Back restores search, sort and filters', async t => {
  const { page, url, button, capture } = await setup(t);
  const questions = ['Solved', 'Solved', 'Attempted', 'In progress', 'Unattempted', 'Unattempted', 'Solved']
    .map((progress, i) => ({
      id: 'exercise-' + i, title: 'Exercise ' + i, difficulty: i === 6 ? 'Hard' : 'Easy',
      companies: [], format: i === 2 ? 'codebase' : 'function', progress,
      topics: i === 6 ? [] : i === 0 ? ['Graphs', 'BFS', 'Graph'] : ['Graph'],
    }));
  await page.route('**/api/problems', route => route.fulfill({ json: questions }));
  await page.goto(url);
  await page.fill('#library-search', 'exercise 6');
  await button('Filters').click();
  await page.selectOption('#library-difficulty', 'Hard');
  await page.selectOption('#library-sort', 'harder');
  const titles = () => page.locator('.problem-link').allTextContents();
  assert.deepEqual(await titles(), ['Exercise 6']);
  await button('Topic progress').click();
  await button('All questions, Total: 7').waitFor();
  await button('Graphs, Total: 6').waitFor();
  await button('Breadth-first search, Solved: 1').waitFor();
  await capture('topic-summary');
  await button('Graphs, Attempted: 1').click();
  assert.deepEqual(await titles(), ['Exercise 2']);
  assert.equal(await page.inputValue('#library-search'), '');
  assert.equal(await page.inputValue('#library-topic'), 'graphs');
  assert.equal(await page.inputValue('#library-progress'), 'Attempted');
  await capture('topic-list');
  await page.goBack();
  await page.waitForSelector('#library-difficulty:visible');
  assert.equal(await page.inputValue('#library-search'), 'exercise 6');
  assert.equal(await page.inputValue('#library-sort'), 'harder');
  assert.equal(await page.inputValue('#library-difficulty'), 'Hard');
  assert.deepEqual(await titles(), ['Exercise 6']);
  await page.goForward();
  await page.waitForSelector('#problem-exercise-2');
  assert.deepEqual(await titles(), ['Exercise 2']);
  for (const [name, ids] of [
    ['Graphs, Solved: 2', [0, 1]], ['Graphs, In progress: 1', [3]], ['Graphs, Unattempted: 2', [4, 5]],
    ['No topic, Total: 1', [6]], ['All questions, Solved: 3', [6, 0, 1]],
  ]) {
    await button('Topic progress').click();
    await button(name).click();
    assert.deepEqual(await titles(), ids.map(id => 'Exercise ' + id));
  }
});

test('returning from a question preserves the topic results and the previous search', async t => {
  const { page, url, button } = await setup(t);
  await page.goto(url);
  await page.fill('#library-search', 'no matches');
  await button('Topic progress').click();
  await page.getByRole('button', { name: /^Arrays, Total:/ }).click();
  await page.click('#problem-two-sum');
  await page.waitForSelector('.monaco-editor');
  await page.goBack();
  await page.waitForSelector('#problem-two-sum:focus');
  assert.equal(await page.inputValue('#library-topic'), 'arrays');
  await page.goBack();
  await button('Show all problems').waitFor();
  assert.equal(await page.inputValue('#library-search'), 'no matches');
  assert.equal(await page.inputValue('#library-topic'), '');
});

test('topic progress reflects a deleted question and handles an empty library', async t => {
  const { page, url, button } = await setup(t);
  const one = { id: 'only', title: 'Only question', difficulty: 'Easy', format: 'function',
    progress: 'Unattempted', companies: [], topics: ['Graphs'] };
  await page.route('**/api/problems', route => route.fulfill({ json: [one] }));
  await page.route('**/api/problems/only', route => route.fulfill({ json: { deleted: true } }));
  await page.goto(url);
  await button('Topic progress').click();
  await button('Graphs, Total: 1').click();
  await page.click('summary[aria-label="Actions for Only question"]');
  await button('Delete problem').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete problem' }).click();
  await page.getByText('Import a problem to get started.').waitFor();
  assert.equal(await button('Topic progress').count(), 0);
  assert.equal(await page.locator('.filter-chip').count(), 0);
});

test('Back after a question reload restores the topic and the earlier search', async t => {
  const { page, url, button } = await setup(t);
  await page.goto(url);
  await page.fill('#library-search', 'stacks');
  await button('Topic progress').click();
  await button('Arrays, Total: 2').click();
  await page.click('#problem-two-sum');
  await page.waitForSelector('.monaco-editor');
  await page.reload();
  await page.waitForSelector('.monaco-editor');
  await page.goBack();
  await page.waitForSelector('#problem-two-sum:focus');
  assert.equal(await page.inputValue('#library-topic'), 'arrays');
  assert.equal(await page.locator('.problem-link').count(), 2);
  await page.goBack();
  await page.waitForSelector('#problem-min-stack');
  assert.equal(await page.inputValue('#library-search'), 'stacks');
});

test('separate library visits keep independent searches on Back and Forward', async t => {
  const { page, url, button } = await setup(t);
  await page.goto(url);
  await button('Topic progress').click();
  await button('Arrays, Total: 2').click();
  await page.click('#problem-two-sum');
  await page.waitForSelector('.monaco-editor');
  await button('Library').click();
  await page.fill('#library-search', 'pair sum');
  assert.equal(await page.locator('.problem-link').count(), 1);
  await page.goBack();
  await page.waitForSelector('.monaco-editor');
  await page.goBack();
  await page.waitForSelector('#problem-two-sum:focus');
  assert.equal(await page.inputValue('#library-search'), '');
  assert.equal(await page.inputValue('#library-topic'), 'arrays');
  assert.equal(await page.locator('.problem-link').count(), 2);
  await page.goForward();
  await page.waitForSelector('.monaco-editor');
  await page.goForward();
  await page.waitForSelector('#problem-pair-sum');
  assert.equal(await page.inputValue('#library-search'), 'pair sum');
  assert.equal(await page.locator('.problem-link').count(), 1);
});

async function startSlowSubmission(t, correct = true) {
  const setupResult = await setup(t);
  const { page, button, fixture, url } = setupResult;
  const started = Promise.withResolvers();
  const release = Promise.withResolvers();
  fixture.correct = correct;
  fixture.solve = async input => {
    started.resolve();
    await release.promise;
    const [nums, target] = JSON.parse(input);
    const first = nums.findIndex((x, i) => nums.includes(target - x, i + 1));
    return [first, nums.indexOf(target - nums[first], first + 1)];
  };
  await page.goto(url + '/#two-sum/python');
  await page.waitForSelector('.monaco-editor');
  await button('Submit').click();
  await started.promise;
  return { ...setupResult, finish: release.resolve };
}

test('an open topic summary refreshes after grading without clearing the library view', { timeout: 15000 }, async t => {
  const { page, button, finish } = await startSlowSubmission(t);
  try {
    await button('Library').click();
    await page.fill('#library-search', 'two sum');
    await button('Filters').click();
    await page.selectOption('#library-topic', 'arrays');
    await page.selectOption('#library-sort', 'harder');
    await button('Topic progress').click();
    await button('Arrays, Unattempted: 2').waitFor();
  } finally {
    finish();
  }
  await button('Arrays, Solved: 1').waitFor();
  await button('All questions, Solved: 1').waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await page.inputValue('#library-search'), 'two sum');
  assert.equal(await page.inputValue('#library-topic'), 'arrays');
  assert.equal(await page.inputValue('#library-sort'), 'harder');
  assert.equal(await page.locator('#progress-two-sum').textContent(), 'Solved');
  assert.equal(await page.locator('.problem-link').count(), 1);
});

for (const [verdict, passed] of [['Accepted', 5], ['Wrong answer', 0]]) {
  test('reopened submission updates to ' + verdict + ' without replacing edits', { timeout: 15000 }, async t => {
    const { page, button, finish, url } = await startSlowSubmission(t, passed === 5);
    const save = Promise.withResolvers();
    try {
      await button('Library').click();
      await page.click('#problem-two-sum');
      await page.waitForSelector('.monaco-editor');
      await button('Submissions').click();
      await page.getByRole('heading', { name: 'Running' }).waitFor();
      await page.route('**/two-sum/draft?*', async route => {
        await save.promise;
        await route.continue();
      });
      await page.locator('.monaco-editor .view-lines').first().click();
      await page.keyboard.press('ControlOrMeta+a');
      await page.keyboard.insertText('# editing during grading');
      await page.getByText('Saving draft…').waitFor();
      finish();
      await page.waitForSelector('.action-submit:enabled');
      await page.getByRole('heading', { name: verdict }).waitFor();
      await page.getByText(passed + ' / 5 test cases passed').waitFor();
      assert.equal(await page.locator('.submission-history li').count(), 0);
      assert.match(await page.locator('.monaco-editor .view-lines').first().innerText(), /editing.during.grading/);
    } finally {
      finish();
      save.resolve();
    }
    await page.getByText('Draft saved', { exact: true }).waitFor();
    const detail = await (await page.request.get(url + '/api/problems/two-sum?language=python')).json();
    assert.equal(detail.draft, '# editing during grading');
    assert.equal(detail.submissions.length, 1);
  });
}

test('a pending history response arriving after grading still shows the final verdict', { timeout: 15000 }, async t => {
  const { page, button, finish } = await startSlowSubmission(t);
  const completed = page.waitForResponse('**/two-sum/submit?*');
  try {
    await button('Library').click();
    await page.route('**/api/problems/two-sum?*', async route => {
      const response = await route.fetch();
      assert.equal((await response.json()).submissions[0].status, 'running');
      finish();
      await completed;
      await route.fulfill({ response });
    }, { times: 1 });
    await page.click('#problem-two-sum');
    await button('Submissions').click();
    await page.getByText('5 / 5 test cases passed').waitFor();
    assert.equal(await page.locator('.submission-verdict h2').innerText(), 'Accepted');
  } finally {
    finish();
  }
});
