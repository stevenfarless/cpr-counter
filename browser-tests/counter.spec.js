// Browser behavior tests for CPR Counter (issue 10).
// These assert what the app DOES in a real browser: labels, counting,
// layout stability, computed styles, and viewport behavior. They do not
// assert CSS source text, and they do not claim to verify actual speaker
// or display delivery, or clinical readiness.
const { test, expect } = require('@playwright/test');

async function box(page, selector) {
  return page.locator(selector).boundingBox();
}

async function openSettings(page) {
  // The settings controls live in the sheet; open it if it is closed.
  if (!(await page.locator('#settingsDialog').isVisible())) {
    await page.click('#settingsButton');
    await expect(page.locator('#settingsDialog')).toBeVisible();
  }
}

async function waitForSheetSettled(page) {
  // The sheet slides in over 180ms; box measurements taken mid-animation
  // catch it partway across. Wait it out before measuring.
  await page.waitForTimeout(300);
}

async function startAtBpm(page, bpm) {
  if (bpm) {
    await openSettings(page);
    await page.fill('#bpm', String(bpm));
  }
  await page.click('#action');
  await expect(page.locator('#phase')).toHaveText('Compressions', { timeout: 10000 });
}

async function waitForCount(page, value) {
  // At-least semantics: a fast counter can pass an exact value between polls.
  await expect
    .poll(async () => Number(await page.locator('#count').textContent()), { timeout: 20000 })
    .toBeGreaterThanOrEqual(value);
}

async function stopIfRunning(page) {
  try {
    if (
      (await page.locator('#stop').count()) &&
      (await page.locator('#stop').isEnabled({ timeout: 2000 }))
    ) {
      await page.click('#stop', { timeout: 2000 });
    }
  } catch {}
}

test.afterEach(async ({ page }) => {
  await stopIfRunning(page).catch(() => {});
});

test('fresh launch: labels and defaults', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#action')).toHaveText('Start round 1');
  await expect(page.locator('#stop')).toBeDisabled();
  await expect(page.locator('#count')).toHaveText('—');
  await expect(page.locator('#phase')).toHaveText('Ready');
  // The settings sheet starts closed; the header button opens it.
  await expect(page.locator('#settingsDialog')).not.toBeVisible();
  await expect(page.locator('#settingsButton')).toBeVisible();
  await expect(page.locator('footer')).toContainText('Unvalidated prototype');
});

test('invalid BPM is rejected and the session stays idle', async ({ page }) => {
  await page.goto('/');
  await openSettings(page);
  await page.fill('#bpm', '99');
  await page.click('#action');
  await expect(page.locator('#phase')).toHaveText('Ready');
  await expect(page.locator('#action')).toHaveText('Start round 1');
  await page.fill('#bpm', '120');
  await page.click('#action');
  await expect(page.locator('#phase')).toHaveText('Compressions', { timeout: 10000 });
});

test('counter-only start works and output toggles do not stop the counter', async ({ page }) => {
  await page.goto('/');
  // Both outputs off: sound starts off; turn the visual pulse off too.
  await openSettings(page);
  await page.click('#visual');
  await expect(page.locator('#sound')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#visual')).toHaveAttribute('aria-pressed', 'false');
  await page.click('#action');
  await expect(page.locator('#phase')).toHaveText('Compressions', { timeout: 10000 });
  await waitForCount(page, 2);
  // The sheet closes on start; reopen it to reach the output toggles.
  await page.click('#settingsButton');
  // Re-enable sound mid-session, then disable it again: counting continues.
  await page.click('#sound');
  await expect(page.locator('#sound')).toHaveAttribute('aria-pressed', 'true');
  await waitForCount(page, 4);
  await page.click('#sound');
  await expect(page.locator('#sound')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#visual')).toHaveAttribute('aria-pressed', 'false');
  await waitForCount(page, 6);
});

test('cue 30 boundary, whole-second breath timer, no auto resume, one round per Resume', async ({ page }) => {
  await page.goto('/');
  await startAtBpm(page, 120);
  await waitForCount(page, 30);
  await expect(page.locator('#phase')).toHaveText('2 breaths — awaiting dispatcher', { timeout: 10000 });
  await expect(page.locator('#action')).toHaveText('Resume compressions');
  await expect(page.locator('#action')).toBeEnabled();
  // Breath timer: whole seconds, labeled from the last cue.
  await expect(page.locator('#breathTime')).toHaveText(/Since last cue: \d+ s/);
  await expect(page.locator('#breathTime')).not.toHaveText(/\.\d s/);
  // Hiding the timer changes nothing about timing or resume behavior.
  // The sheet closes on start; reopen it to reach the checkbox.
  // The panel is sticky, so clicking the checkbox may scroll the page
  // and the panel with it: compare the count's offset inside the panel
  // instead. Toggling the timer must not move the counter within it.
  const countOffset = () => page.evaluate(() => {
    const c = document.getElementById('count').getBoundingClientRect();
    const p = document.getElementById('panel').getBoundingClientRect();
    return { x: c.x - p.x, y: c.y - p.y, width: c.width, height: c.height };
  });
  await page.click('#settingsButton');
  const offsetBefore = await countOffset();
  await page.locator('#showBreathTime').uncheck();
  await expect(page.locator('#breathTime')).toBeHidden();
  expect(await countOffset()).toEqual(offsetBefore);
  await page.locator('#showBreathTime').check();
  await expect(page.locator('#breathTime')).toBeVisible();
  expect(await countOffset()).toEqual(offsetBefore);
  // No automatic resume after several seconds in the breath phase.
  await page.waitForTimeout(3000);
  await expect(page.locator('#phase')).toHaveText('2 breaths — awaiting dispatcher');
  await expect(page.locator('#round')).toHaveText('Round 1');
  // Exactly one round advance per Resume.
  await page.click('#action');
  await expect(page.locator('#round')).toHaveText('Round 2');
  await expect(page.locator('#phase')).toHaveText('Compressions');
  await waitForCount(page, 2);
});

test('Stop preserves round and count; a new session resets to round 1, cue 1', async ({ page }) => {
  await page.goto('/');
  await startAtBpm(page, 120);
  await waitForCount(page, 3);
  const preserved = await page.locator('#count').textContent();
  await page.click('#stop');
  await expect(page.locator('#action')).toHaveText('Start new session');
  await expect(page.locator('#count')).toHaveText(preserved);
  await expect(page.locator('#round')).toHaveText('Round 1');
  await page.click('#action');
  await expect(page.locator('#round')).toHaveText('Round 1');
  await expect(page.locator('#phase')).toHaveText('Compressions', { timeout: 10000 });
  await waitForCount(page, 1);
});

test('settings sheet closes on start', async ({ page }) => {
  await page.goto('/');
  // The sheet starts closed; open it, then start a round: it closes.
  await expect(page.locator('#settingsDialog')).not.toBeVisible();
  await page.click('#settingsButton');
  await expect(page.locator('#settingsDialog')).toBeVisible();
  await startAtBpm(page, 120);
  await expect(page.locator('#settingsDialog')).not.toBeVisible();
});

test('counter and primary controls do not move across counts 9, 10, 29, 30 and breath', async ({ page }) => {
  await page.goto('/');
  await startAtBpm(page, 120);
  const transportBefore = await box(page, '.transport');
  // Sample the count box at whatever values the poll actually observes;
  // the invariant is that 1-digit and 2-digit counts share x/width.
  const countBoxes = [];
  for (const n of [9, 10, 29, 30]) {
    await waitForCount(page, n);
    countBoxes.push(await box(page, '#count'));
  }
  await expect(page.locator('#phase')).toHaveText('2 breaths — awaiting dispatcher', { timeout: 10000 });
  const transportAfter = await box(page, '.transport');
  const countAfter = await box(page, '#count');
  for (const b of countBoxes.slice(1)) {
    expect(Math.abs(b.x - countBoxes[0].x)).toBeLessThanOrEqual(1);
    expect(Math.abs(b.width - countBoxes[0].width)).toBeLessThanOrEqual(1);
  }
  expect(transportAfter).toEqual(transportBefore);
  expect(countAfter.x).toBeCloseTo(countBoxes[0].x, 0);
});

test('a single 300 ms main-thread stall does not fault the session', async ({ page }) => {
  await page.goto('/');
  await startAtBpm(page, 120);
  // Block the main thread right after a count change (just after a cue),
  // so the next cue is ~200 ms away at 120 BPM.
  await page.waitForFunction(() => document.getElementById('count').textContent !== '—', null, { timeout: 10000 });
  await page.evaluate(() => { const end = performance.now() + 300; while (performance.now() < end) {} });
  await page.waitForTimeout(2000);
  await expect(page.locator('#phase')).toHaveText('Compressions');
  await waitForCount(page, 6);
});

test('a 300 ms stall straddling a cue does not fault the session', async ({ page }) => {
  await page.goto('/');
  await startAtBpm(page, 120);
  await page.waitForFunction(() => document.getElementById('count').textContent !== '—', null, { timeout: 10000 });
  // The next cue (500 ms after the previous at 120 BPM) falls inside
  // this stall; it was already scheduled, so it still plays on time.
  await page.waitForTimeout(250);
  await page.evaluate(() => { const end = performance.now() + 300; while (performance.now() < end) {} });
  await page.waitForTimeout(2000);
  await expect(page.locator('#phase')).toHaveText('Compressions');
  await waitForCount(page, 6);
});

test('two long stalls close together fault the session', async ({ page }) => {
  await page.goto('/');
  await startAtBpm(page, 120);
  await page.waitForFunction(() => document.getElementById('count').textContent !== '—', null, { timeout: 10000 });
  await page.evaluate(() => { const end = performance.now() + 300; while (performance.now() < end) {} });
  await page.waitForTimeout(50);
  await page.evaluate(() => { const end = performance.now() + 300; while (performance.now() < end) {} });
  await expect(page.locator('#phase')).toHaveText('Interrupted — stopped', { timeout: 10000 });
  await expect(page.locator('#message')).toContainText('cue timing was interrupted');
  await expect(page.locator('#action')).toHaveText('Restart session');
});

test('a freeze over a second faults the session', async ({ page }) => {
  await page.goto('/');
  await startAtBpm(page, 120);
  await page.waitForFunction(() => document.getElementById('count').textContent !== '—', null, { timeout: 10000 });
  await page.evaluate(() => { const end = performance.now() + 1100; while (performance.now() < end) {} });
  await expect(page.locator('#phase')).toHaveText('Interrupted — stopped', { timeout: 10000 });
  await expect(page.locator('#action')).toHaveText('Restart session');
});

test('a six-digit continuous count does not overflow the panel', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 320, height: 600 } });
  const page = await context.newPage();
  await page.goto('/');
  // A continuous session passes 99,999 cues at ~14 hours; the count must
  // shrink instead of spilling out of the panel.
  await page.evaluate(() => {
    const count = document.getElementById('count');
    count.textContent = '123456';
    count.dataset.digits = '6';
  });
  const fits = await page.evaluate(() => {
    const count = document.getElementById('count').getBoundingClientRect();
    const panel = document.getElementById('panel').getBoundingClientRect();
    return count.left >= panel.left && count.right <= panel.right;
  });
  expect(fits).toBe(true);
  await context.close();
});

test('duplicate session in a second window is rejected in plain language with a Restart label', async ({ page, context }) => {
  await page.goto('/');
  await startAtBpm(page, 120);
  const second = await context.newPage();
  await second.goto('/');
  await second.click('#action');
  await expect(second.locator('#action')).toHaveText('Restart session', { timeout: 10000 });
  await expect(second.locator('#message')).toContainText('Another CPR Counter window is already running a session');
  await second.close();
  // The first session is unaffected.
  await expect(page.locator('#phase')).toHaveText('Compressions');
});

test('double activation does not perform multiple transitions', async ({ page }) => {
  await page.goto('/');
  await page.dblclick('#action');
  await expect(page.locator('#phase')).toHaveText('Compressions', { timeout: 10000 });
  await expect(page.locator('#round')).toHaveText('Round 1');
  await waitForCount(page, 2);
});

test('computed styles: panel status text is white with 4.5:1 contrast in every theme', async ({ page }) => {
  await page.goto('/');
  await openSettings(page);
  const luminance = (rgb) => {
    const [r, g, b] = rgb.map((v) => {
      const s = v / 255;
      return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  for (const theme of ['teal', 'blue', 'sage', 'lavender', 'amber']) {
    await page.selectOption('#theme', theme);
    const colors = await page.evaluate(() => {
      const cs = (id) => getComputedStyle(document.getElementById(id));
      return {
        status: cs('rateLabel').color,
        pulse: cs('pulse').backgroundColor,
      };
    });
    expect(colors.status).toBe('rgb(255, 255, 255)');
    const parse = (c) => c.match(/\d+/g).map(Number);
    const contrast = (luminance([255, 255, 255]) + 0.05) / (luminance(parse(colors.pulse)) + 0.05);
    expect(contrast).toBeGreaterThanOrEqual(4.5);
  }
});

test('touch targets, separation, and no text selection on primary buttons', async ({ page }) => {
  await page.goto('/');
  const action = await box(page, '#action');
  const stop = await box(page, '#stop');
  expect(action.height).toBeGreaterThanOrEqual(48);
  expect(stop.height).toBeGreaterThanOrEqual(48);
  expect(stop.x - (action.x + action.width)).toBeGreaterThanOrEqual(8);
  const userSelect = await page.evaluate(() =>
    getComputedStyle(document.getElementById('action')).userSelect);
  expect(userSelect).toBe('none');
  // Body text selection is not disabled app-wide.
  const bodySelect = await page.evaluate(() => getComputedStyle(document.body).userSelect);
  expect(bodySelect).not.toBe('none');
});

test('short landscape keeps Start and Stop reachable; labels do not clip at 200% zoom', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 360 });
  await page.goto('/');
  const action = await box(page, '#action');
  const stop = await box(page, '#stop');
  expect(action.y + action.height).toBeLessThanOrEqual(360);
  expect(stop.y + stop.height).toBeLessThanOrEqual(360);
  // 200% zoom: button labels must not clip.
  await page.evaluate(() => { document.body.style.zoom = '200%'; });
  for (const id of ['#action', '#stop']) {
    const clipped = await page.evaluate((sel) => {
      const el = document.querySelector(sel);
      return el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight;
    }, id);
    expect(clipped).toBe(false);
  }
});

test('narrow portrait keeps the counter and controls visible', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  for (const sel of ['#count', '#action', '#stop', '#settingsButton']) {
    await expect(page.locator(sel)).toBeVisible();
  }
  await startAtBpm(page, 120);
  await waitForCount(page, 2);
  await expect(page.locator('#action')).toBeVisible();
  await expect(page.locator('#stop')).toBeVisible();
});

test('pending-update banner reserves its space and never moves the controls', async ({ page }) => {
  await page.goto('/');
  // getBoundingClientRect measures layout space even for a
  // visibility:hidden banner; Playwright's boundingBox() returns null there.
  const rect = (sel) => page.evaluate((s) => {
    const r = document.querySelector(s).getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  }, sel);
  // The updater loads with the page and creates the banner on startup.
  await page.waitForSelector('#releaseBanner', { state: 'attached' });
  const banner = await rect('#releaseBanner');
  expect(banner.height).toBeGreaterThan(0);
  // The banner is hidden but already reserves its space. Showing it (what
  // happens when an update becomes pending) must not move the controls.
  const transportHidden = await rect('.transport');
  await page.evaluate(() => {
    document.getElementById('releaseBanner').style.visibility = 'visible';
  });
  expect(await rect('.transport')).toEqual(transportHidden);
});

test('service worker keeps only the current and previous version caches', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => document.getElementById('offline').textContent.includes('Offline files verified'), null, { timeout: 15000 });
  // Seed the caches past releases left behind.
  await page.evaluate(async () => {
    for (const v of ['2.2.0', '2.3.0', '2.4.0', '2.5.0', '2.5.1', '2.5.2', '2.5.3', '2.5.4', '2.5.5', '2.5.6']) {
      const c = await caches.open('cpr-counter-' + v);
      await c.put('/seed-' + v, new Response('seed'));
    }
  });
  // Force the worker to activate again: unregister, then reload.
  await page.evaluate(async () => {
    const regs = await navigator.serviceWorker.getRegistrations();
    await Promise.all(regs.map((r) => r.unregister()));
  });
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => document.getElementById('offline').textContent.includes('Offline files verified'), null, { timeout: 15000 });
  const names = await page.evaluate(() => caches.keys());
  expect(names).toContain('cpr-counter-2.5.7'); // current release
  expect(names).toContain('cpr-counter-2.5.6'); // previous release kept
  expect(names).not.toContain('cpr-counter-2.5.5');
  expect(names).not.toContain('cpr-counter-2.5.4');
  expect(names).not.toContain('cpr-counter-2.5.3');
  expect(names).not.toContain('cpr-counter-2.5.2');
  expect(names).not.toContain('cpr-counter-2.5.1');
  expect(names).not.toContain('cpr-counter-2.5.0');
  expect(names).not.toContain('cpr-counter-2.4.0');
  expect(names).not.toContain('cpr-counter-2.3.0');
  expect(names).not.toContain('cpr-counter-2.2.0');
  // The pruned caches are gone, the kept ones still serve, and the app
  // still works offline after the cleanup.
  await page.evaluate(() => caches.open('cpr-counter-2.5.6').then((c) => c.match('/seed-2.5.6').then((r) => r.text())));
  await expect(page.locator('#action')).toHaveText('Start round 1');
});

test('simulation harness is isolated: scenarios work, normal app is untouched', async ({ page }) => {
  await page.goto('/sim.html');
  await expect(page.locator('h1')).toContainText('Simulation');
  await expect(page.locator('.sim-note')).toContainText('development only');
  await page.click('#simCue28');
  await expect(page.locator('#simCount')).toHaveText('28');
  await page.click('#simBreath');
  await expect(page.locator('#simPhase')).toContainText('breaths');
  await page.click('#simReset');
  await expect(page.locator('#simCount')).toHaveText('—');
  // Isolation: the harness is not in the service-worker cache list and
  // is not linked from the normal page.
  const sw = await page.evaluate(() => fetch('/sw.js').then((r) => r.text()));
  expect(sw).not.toContain('sim.html');
  const index = await page.evaluate(() => fetch('/index.html').then((r) => r.text()));
  expect(index).not.toContain('sim.html');
});


test('CPR reference and FAQ are present in the application page', async ({ page }) => {
  await page.goto('/');
  await page.click('#faqButton');
  const dialog = page.locator('#faqDialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('#faqTitle')).toHaveText('CPR reference & frequently asked questions');
  await expect(dialog).toContainText('100–120 compressions per minute');
  await expect(dialog).toContainText('Hands-Only CPR');
  await expect(dialog).toContainText('25 November 2026');
  await expect(dialog.locator('a[href^="https://"]')).toHaveCount(6);
});

test('App details explain cue counts, both modes, Stop, Resume, and timing interruptions', async ({ page }) => {
  await page.goto('/');
  await page.locator('#appDetailsButton').click();
  const details = page.locator('#countingHelp').locator('..');
  await expect(details).toContainText('scheduled metronome cue');
  await expect(details).toContainText('Continuous cadence');
  await expect(details).toContainText('Start afterward begins a new session');
  await expect(details).toContainText('does not time or confirm two breaths');
  await expect(details).toContainText('400 ms ahead');
  await expect(details).toContainText('frozen browser');
});

test('reference cards: five cards in order, collapsed, Narcan nested and collapsed, verbatim wording', async ({ page }) => {
  await page.goto('/');
  const cards = page.locator('#cardsSection .card');
  await expect(cards).toHaveCount(5);
  await expect(cards.nth(0).locator(':scope > summary')).toHaveText('Adult CPR');
  await expect(cards.nth(1).locator(':scope > summary')).toHaveText('Infant CPR (0–12 Months of Age)');
  await expect(cards.nth(2).locator(':scope > summary')).toHaveText('Child CPR (1 Year to Puberty)');
  await expect(cards.nth(3).locator(':scope > summary')).toHaveText('Choking');
  await expect(cards.nth(4).locator(':scope > summary')).toHaveText('Rescue Breathing');
  for (let i = 0; i < 5; i++) {
    await expect(cards.nth(i)).not.toHaveAttribute('open', '');
  }
  const narcan = page.locator('#cardNarcan');
  await expect(narcan).toHaveCount(1);
  await expect(narcan.locator(':scope > summary')).toHaveText('Narcan Instructions');
  await expect(narcan).not.toHaveAttribute('open', '');
  // Verbatim spot-checks from the printed cards.
  await expect(page.locator('#cardAdult')).toContainText('approximately 2 inches');
  await expect(page.locator('#cardAdult')).toContainText('Do the 30 times');
  await expect(page.locator('#cardAdult')).toContainText('2 quick breaths');
  await expect(page.locator('#cardInfant')).toContainText('Place 2 fingers');
  await expect(page.locator('#cardChild')).toContainText('GET HELP OR CALL 911 AS SOON AS POSSIBLE');
});

test('wide layout: metronome pins beside the cards and stays visible while they scroll', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  const panelBox = await box(page, '#panel');
  const cardsBox = await box(page, '#cardsSection');
  expect(cardsBox.x).toBeGreaterThan(panelBox.x + panelBox.width);
  // Scroll the last card into view; the sticky panel must stay on screen.
  await page.locator('#cardRescue').scrollIntoViewIfNeeded();
  const panelAfter = await box(page, '#panel');
  expect(panelAfter.y).toBeGreaterThanOrEqual(0);
  expect(panelAfter.y + panelAfter.height).toBeLessThanOrEqual(800);
  // The dock never appears on wide screens.
  await expect(page.locator('#dock')).toBeHidden();
});

test('narrow layout: dock stays hidden until the panel scrolls away, then mirrors the session', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.locator('#dock')).toBeHidden();
  await startAtBpm(page, 120);
  await waitForCount(page, 2);
  // With every card collapsed the page is short enough that the panel
  // never leaves the viewport; expand a card so the panel can scroll away.
  await page.locator('#cardAdult > summary').click();
  // Scroll the panel fully out of view; the dock slides in with the same count.
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect(page.locator('#dock')).toBeVisible();
  const dockCount = Number(await page.locator('#dockCountNum').textContent());
  const panelCount = Number(await page.locator('#count').textContent());
  expect(Math.abs(dockCount - panelCount)).toBeLessThanOrEqual(1);
  await expect(page.locator('#dockPhase')).toContainText('Compressions');
  // Dock Stop stops the shared session.
  await page.click('#dockStop');
  await expect(page.locator('#phase')).toHaveText('Stopped');
  await expect(page.locator('#dockAction')).toHaveText('New session');
  // Dock Start starts a new session.
  await page.click('#dockAction');
  await expect(page.locator('#phase')).toHaveText('Compressions', { timeout: 10000 });
  await waitForCount(page, 1);
});

test('Narcan control looks like a normal button with an expand arrow', async ({ page }) => {
  await page.goto('/');
  const summary = page.locator('#cardNarcan > summary');
  await expect(summary).toHaveText('Narcan Instructions');
  const styles = await page.evaluate(() => {
    const el = document.querySelector('#cardNarcan > summary');
    const cs = getComputedStyle(el);
    return { background: cs.backgroundColor, weight: cs.fontWeight, border: cs.borderTopWidth };
  });
  // Same background as the app's normal buttons, regular weight, no accent fill.
  expect(styles.background).toBe('rgb(33, 50, 62)');
  expect(Number(styles.weight)).toBeLessThanOrEqual(500);
  expect(styles.border).toBe('1px');
  // The expand arrow rotates when opened.
  const arrowBefore = await page.evaluate(() => {
    const el = document.querySelector('#cardNarcan > summary');
    return getComputedStyle(el, '::before').transform;
  });
  await page.locator('#cardAdult > summary').click();
  await expect(page.locator('#cardAdult')).toHaveAttribute('open', '');
  await summary.click();
  await expect(page.locator('#cardNarcan')).toHaveAttribute('open', '');
  const arrowAfter = await page.evaluate(() => {
    const el = document.querySelector('#cardNarcan > summary');
    return getComputedStyle(el, '::before').transform;
  });
  expect(arrowAfter).not.toBe(arrowBefore);
});

test('settings controls do not overflow the sheet', async ({ page }) => {
  for (const width of [900, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/');
    await page.click('#settingsButton');
    await waitForSheetSettled(page);
    const grid = await box(page, '.settings');
    for (const sel of ['#bpm', '#mode', '#theme', '#volume', '#sound', '#visual']) {
      const b = await box(page, sel);
      expect(b.x).toBeGreaterThanOrEqual(grid.x - 1);
      expect(b.x + b.width).toBeLessThanOrEqual(grid.x + grid.width + 1);
    }
  }
});

test('cleanup: no cards heading or intro, no stopped message, panel top aligns with first card', async ({ page }) => {
  await page.goto('/');
  // The reference-cards heading and its intro paragraph are gone.
  await expect(page.locator('#cardsHeading')).toHaveCount(0);
  await expect(page.locator('.cards-intro')).toHaveCount(0);
  await expect(page.locator('#cardsSection')).toHaveCount(1);
  // Panel top and first card top align on the wide two-column layout.
  // The header sits above the grid, so the offset is the panel's top
  // margin against the cards column's padding plus the cards' margin.
  for (const width of [1024, 1280, 1600]) {
    await page.setViewportSize({ width, height: 800 });
    const panelBox = await box(page, '#panel');
    const cardBox = await box(page, '#cardAdult');
    expect(Math.abs(panelBox.y - cardBox.y)).toBeLessThanOrEqual(3);
  }
  // And in short landscape, where the offset is smaller.
  await page.setViewportSize({ width: 900, height: 400 });
  const shortPanelBox = await box(page, '#panel');
  const shortCardBox = await box(page, '#cardAdult');
  expect(Math.abs(shortPanelBox.y - shortCardBox.y)).toBeLessThanOrEqual(3);
  // And in narrow short landscape, where the layout is single-column,
  // the offset must not apply at all: no gap above the cards.
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(page.locator('.content-col')).toHaveCSS('padding-top', '0px');
  // Stopping leaves the status line empty and hidden; the panel still
  // shows Stopped with the preserved round and count.
  await page.setViewportSize({ width: 1280, height: 800 });
  await startAtBpm(page, 120);
  await waitForCount(page, 3);
  await page.click('#stop');
  await expect(page.locator('#phase')).toHaveText('Stopped');
  await expect(page.locator('#action')).toHaveText('Start new session');
  await expect(page.locator('#message')).toHaveText('');
  await expect(page.locator('#message')).toBeHidden();
});

test('reference cards behave as an accordion: opening one closes the others', async ({ page }) => {
  await page.goto('/');
  const cards = page.locator('#cardsSection .card');
  await cards.nth(0).locator(':scope > summary').click();
  await expect(cards.nth(0)).toHaveAttribute('open', '');
  await cards.nth(2).locator(':scope > summary').click();
  await expect(cards.nth(2)).toHaveAttribute('open', '');
  for (const i of [0, 1, 3, 4]) {
    await expect(cards.nth(i)).not.toHaveAttribute('open', '');
  }
  // Opening another closes the current one, and the open card can be
  // closed again by tapping its own title.
  await cards.nth(4).locator(':scope > summary').click();
  await expect(cards.nth(4)).toHaveAttribute('open', '');
  await expect(cards.nth(2)).not.toHaveAttribute('open', '');
  await cards.nth(4).locator(':scope > summary').click();
  await expect(cards.nth(4)).not.toHaveAttribute('open', '');
});

test('settings sheet opens beside the panel and closes from its button and Esc', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  const sheet = page.locator('#settingsDialog');
  await expect(sheet).not.toBeVisible();
  await page.click('#settingsButton');
  await expect(sheet).toBeVisible();
  await waitForSheetSettled(page);
  // The sheet sits to the right of the metronome panel, never over it.
  const panelBox = await box(page, '#panel');
  const sheetBox = await box(page, '#settingsDialog');
  expect(sheetBox.x).toBeGreaterThanOrEqual(panelBox.x + panelBox.width);
  // The metronome stays usable while the sheet is open.
  await page.click('#action');
  await expect(page.locator('#phase')).toHaveText('Compressions', { timeout: 10000 });
  await expect(sheet).not.toBeVisible();
  // Reopen from the header button, then close with Esc.
  await page.click('#settingsButton');
  await expect(sheet).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet).not.toBeVisible();
  // Reopen and close from the sheet's own close button.
  await page.click('#settingsButton');
  await expect(sheet).toBeVisible();
  await page.click('#settingsClose');
  await expect(sheet).not.toBeVisible();
  await page.click('#stop');
});

test('footer opens the App details and reference dialogs', async ({ page }) => {
  await page.goto('/');
  const appDialog = page.locator('#appDetailsDialog');
  const faqDialog = page.locator('#faqDialog');
  await expect(appDialog).not.toBeVisible();
  await expect(faqDialog).not.toBeVisible();
  await page.click('#appDetailsButton');
  await expect(appDialog).toBeVisible();
  await expect(appDialog).toContainText('Offline & session status');
  await page.click('#appDetailsClose');
  await expect(appDialog).not.toBeVisible();
  // The reference dialog closes with Esc.
  await page.click('#faqButton');
  await expect(faqDialog).toBeVisible();
  await expect(faqDialog).toContainText('Hands-Only CPR');
  await page.keyboard.press('Escape');
  await expect(faqDialog).not.toBeVisible();
});

test('right column holds only the reference cards', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#settingsDetails')).toHaveCount(0);
  await expect(page.locator('#appDetails')).toHaveCount(0);
  await expect(page.locator('#referenceDetails')).toHaveCount(0);
  const children = await page.locator('.content-col').evaluate((el) =>
    [...el.children].map((c) => c.id || c.tagName));
  expect(children).toEqual(['cardsSection']);
});

test('settings sheet is full-width on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.click('#settingsButton');
  await waitForSheetSettled(page);
  const sheet = await box(page, '#settingsDialog');
  expect(sheet.x).toBe(0);
  expect(sheet.width).toBe(390);
  await expect(page.locator('#bpm')).toBeVisible();
});

test('header: title and subtitle share one line, buttons sit at the top right', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  // The title and subtitle are on the same line.
  const h1 = await box(page, 'h1');
  const sub = await box(page, '.sub');
  expect(Math.abs(h1.y - sub.y)).toBeLessThanOrEqual(5);
  // The buttons sit at the header's right edge, Full screen last.
  const header = await box(page, 'header');
  const fullscreen = await box(page, '#fullscreen');
  const settings = await box(page, '#settingsButton');
  expect(Math.abs((fullscreen.x + fullscreen.width) - (header.x + header.width))).toBeLessThanOrEqual(1);
  expect(settings.x + settings.width).toBeLessThanOrEqual(fullscreen.x);
  // On a phone the subtitle hides and the header stays one line, with the
  // Settings button at the right edge.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  const phoneHeader = await box(page, 'header');
  expect(phoneHeader.height).toBeLessThanOrEqual(48);
  await expect(page.locator('.sub')).toBeHidden();
  const phoneSettings = await box(page, '#settingsButton');
  const phoneHeaderBox = await box(page, 'header');
  expect(Math.abs((phoneSettings.x + phoneSettings.width) - (phoneHeaderBox.x + phoneHeaderBox.width))).toBeLessThanOrEqual(1);
});

test('footer pins to the viewport bottom on a short page', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  const footer = await box(page, 'footer');
  expect(Math.abs((footer.y + footer.height) - 800)).toBeLessThanOrEqual(1);
});

test('footer buttons stay right-aligned when the footer wraps on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  // The label and the buttons wrap to two lines; the buttons sit at the
  // footer's right edge on the second line, not hanging left under the label.
  const footer = await box(page, 'footer');
  const actions = await box(page, '.footerActions');
  expect(Math.abs((actions.x + actions.width) - (footer.x + footer.width))).toBeLessThanOrEqual(1);
  expect(actions.y).toBeGreaterThan(footer.y);
});

test('mobile section gaps share one rhythm', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  // The vertical gaps between the panel, the transport, the cards, and the
  // footer are all the same (16px), not a mix of tight and loose.
  const panel = await box(page, '#panel');
  const transport = await box(page, '.transport');
  const cards = await box(page, '#cardsSection');
  const footer = await box(page, 'footer');
  const gap1 = transport.y - (panel.y + panel.height);
  const gap2 = cards.y - (transport.y + transport.height);
  const gap3 = footer.y - (cards.y + cards.height);
  for (const gap of [gap1, gap2, gap3]) {
    expect(gap).toBeGreaterThanOrEqual(15);
    expect(gap).toBeLessThanOrEqual(17);
  }
});

test('offline check verifies via the waiting worker when the controller is stale', async ({ page }) => {
  // Reproduce the reported bug: after a new release, the page runs the new
  // files while the controller is still the old worker (it only changes
  // when Update now is tapped). The check must still report verified
  // because the waiting worker has the current release ready.
  // Serve an old worker (2.5.6) first so it installs and controls.
  // NB: page.route does not intercept service-worker script fetches;
  // context.route does.
  let swVersion = '2.5.6';
  await page.context().route('**/sw.js', async (route) => {
    const res = await route.fetch();
    const body = (await res.text()).replace(/VERSION='[^']*'/, `VERSION='${swVersion}'`);
    await route.fulfill({ response: res, body });
  });
  await page.goto('/');
  await page.waitForFunction(() => navigator.serviceWorker.controller, null, { timeout: 15000 });
  // Now serve the current worker and install it; it stays waiting (no
  // reload, so it cannot take over yet). The controller is still old.
  swVersion = '2.5.7';
  await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.getRegistration();
    await reg.update();
  });
  await page.waitForFunction(async () => {
    const reg = await navigator.serviceWorker.getRegistration();
    return !!reg?.waiting;
  }, null, { timeout: 15000 });
  // Re-run the check from the App details dialog. It must report verified
  // via the waiting worker, even though the controller is stale.
  await page.click('#appDetailsButton');
  await page.click('#refreshOffline');
  await page.waitForFunction(() => document.getElementById('offline').textContent.includes('Offline files verified'), null, { timeout: 15000 });
  await expect(page.locator('#offline')).toContainText('v2.5.7');
});
