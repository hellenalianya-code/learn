// Smoke test: opens each page in Chromium, exercises the main flows and fails on any page error.
// Pages run in demo mode (window.LR_DEMO) so the test never signs in to the real Supabase project.
import { chromium } from 'playwright';
import { readFile } from 'node:fs/promises';
import { serve } from './serve.mjs';

const root = new URL('..', import.meta.url).pathname;
const server = await serve(root);
const browser = await chromium.launch(process.env.PW_CHROME ? { executablePath: process.env.PW_CHROME } : {});
const failures = [];
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`); if (!ok) failures.push(msg); };

async function page(path) {
  const p = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await p.addInitScript(() => { window.LR_DEMO = true; });
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(server.url + path, { waitUntil: 'networkidle' });
  return { p, errors };
}

try {
  // Teacher portal
  {
    const { p, errors } = await page('/teacher-portal/');
    await p.fill('#u', 'user1'); await p.fill('#p', 'wrong');
    await p.click('#login-form button[type=submit]');
    check((await p.textContent('#login-err')).length > 0, 'portal: wrong password shows an error');
    await p.fill('#p', '1234'); await p.click('#login-form button[type=submit]');
    check(await p.isVisible('#app'), 'portal: test account signs in');
    check((await p.locator('#class-rows tr').count()) > 0, 'portal: class list has learners');
    await p.click('#tab-students');
    const allRows = await p.locator('#class-rows tr').count();
    check((await p.locator('#class-rows .ageg').count()) > 0, 'portal: each girl shows her age group');
    const band = p.locator('#age-pills button:not(#age-all)').first();
    await band.click();
    const shown = await p.locator('#class-rows tr:not([hidden])').count();
    check(shown > 0 && shown < allRows, `portal: age group filter narrows the list (${shown} of ${allRows})`);
    await p.click('#age-all');
    check((await p.locator('#class-rows tr:not([hidden])').count()) === allRows, 'portal: All ages shows every girl');
    await p.click('#tab-modules');
    check((await p.locator('#module-cards .tile').count()) >= 5, 'portal: subjects are listed');
    await p.click('#subj-maths');
    check((await p.locator('#module-cards .tile').count()) === 6, 'portal: grades 1-6 are listed');
    await p.click('#grade-maths-4');
    check((await p.locator('.lesson-row').count()) >= 1, 'portal: lessons for the grade are listed');
    await p.locator('.lesson-row .acts .btn').first().click();
    check(await p.isVisible('#view-register') && await p.isVisible('#reg-start'), 'portal: Start class opens the register');
    await p.click('#reg-all');
    await p.click('#reg-start');
    check(await p.isVisible('#screen'), 'portal: Start class starts the clock and opens the classroom screen');
    await p.click('#sc-next');
    check((await p.textContent('#sc-stage')).length > 0, 'portal: slides advance');
    for (let k = 0; k < 40 && !(await p.locator('#sc-o-0').count()); k++) { if (await p.locator('#sc-next').textContent() === 'Close') break; await p.click('#sc-next'); }
    if (await p.locator('#sc-o-0').count()) {
      check(await p.isVisible('#sc-reveal'), 'portal: Reveal answer is there while nobody has chosen');
      const qa = await p.evaluate(() => slides[si].q.a), wrong = qa === 0 ? 1 : 0;
      await p.click('#sc-o-' + wrong);
      const said = await p.evaluate(() => slideText(slides[si]).join(' '));
      check(!(await p.locator('#sc-reveal').count()) && !(await p.locator('#sc-stage .sc-opt.ans').count()) && (await p.textContent('#sc-qfb')).includes('Try again') && said.startsWith('Not quite') && said.includes('Try again') && (await p.isDisabled('#sc-o-' + wrong)), 'portal: a wrong choice says Not quite, try again (no Reveal, answer still hidden) (' + said.slice(0, 50) + ')');
      await p.click('#sc-o-' + qa);
      check((await p.locator('#sc-stage .sc-opt.ans').count()) === 1 && (await p.textContent('#sc-qfb')).includes('correct') && !(await p.locator('#sc-reveal').count()), 'portal: the right choice is marked Correct at once, with the reason');
      await p.click('#sc-again');
      await p.click('#sc-reveal');
      check((await p.locator('#sc-stage .sc-opt.ans').count()) === 1 && (await p.textContent('#sc-qfb')).length > 0, 'portal: Reveal answer (when nobody chose) marks the right answer');
    } else check(false, 'portal: lesson has a question slide');
    await p.click('#sc-close');
    await p.evaluate(() => present('num4'));
    const kinds = await p.evaluate(() => slides.map((x) => x.kind).join(','));
    check(/text,q/.test(kinds) && kinds.indexOf('q') < kinds.lastIndexOf('text'), `portal: questions come after each part of the lesson (${kinds})`);
    check(await p.isVisible('#sc-stage .g1-title') && (await p.textContent('#sc-stage .g1-title')).includes('Naserian'), 'portal: Grade 1 Maths opens with Naserian introducing the lesson');
    await p.waitForFunction(() => nasWalkImg.complete, null, { timeout: 5000 }).catch(() => {});
    { const w = await p.evaluate(async () => { present('num4'); await new Promise((r) => setTimeout(r, 300)); const sp = document.querySelector('#sc-stage .nas-sprite'); return [!!sp, sp && sp.getAnimations().length > 0, nasWalkImg.naturalWidth]; });
      check(w[0] && w[1] && w[2] > 1000, 'portal: Naserian walks in using the frames cut from the walking animation (' + JSON.stringify(w) + ')'); }
    {
      const n1 = await p.evaluate(() => LESSONS.filter((l) => l.mod === 'num' && l.grade === 1).length);
      check(n1 === 35, `portal: Grade 1 Maths has the whole year: ${n1} lessons`);
      const bad = await p.evaluate(() => LESSONS.filter((l) => l.mod === 'num' && l.grade === 1 && l.id.startsWith('g1m')).filter((l) => !G1V[l.id] || G1V[l.id].length !== l.body.length || questions.filter((q) => q.lesson === l.id).length !== 3).map((l) => l.id));
      check(!bad.length, 'portal: every new Grade 1 lesson has a picture for each part and 3 questions' + (bad.length ? ' (missing: ' + bad.join(', ') + ')' : ''));
      const qpics = await p.evaluate(() => { const show = (q) => { present(q.slice(0, 5)); si = slides.findIndex((x) => x.kind === 'q' && x.q.id === q); drawSlide(); }; show('g1m24q1'); const a = document.querySelectorAll('#sc-stage .sc-opt .sc-opic > svg').length; show('g1m18q1'); const b = !!document.querySelector('#sc-stage .sc-qpic svg'); present('num4'); return [a, b]; });
      check(qpics[0] === 3 && qpics[1], 'portal: Grade 1 questions have pictures: on each answer (pencil, spoon, bus) or beside the question (' + JSON.stringify(qpics) + ')');
      const rv = await p.evaluate(() => { present('g1m24'); si = slides.findIndex((x) => x.kind === 'q' && x.q.id === 'g1m24q1'); const q = slides[si]; q.pick = 2; q.shown = true; drawSlide();
        const said = slideText(q).join(' '), go = $('#sc-next').classList.contains('sc-go'); q.pick = 0; const said2 = slideText(q).join(' '); q.shown = false; q.pick = null; present('num4'); return [said, go, said2]; });
      check(rv[0].startsWith('Correct!') && !rv[0].includes('Which is longer') && rv[1] && rv[2].startsWith('Not quite'), 'portal: after Reveal the voice says Correct / Not quite and the reason once, never the question again, and Next glows (' + rv[0].slice(0, 60) + ')');
      const qpx = await p.evaluate(() => { const g1q = questions.filter((q) => /^g1m/.test(q.lesson)); const noPic = g1q.filter((q) => !QV[q.id] && !QPIC[q.id] && !QSEQ[q.id]).map((q) => q.id);
        const shows = Object.entries(QV).filter(([, v]) => G1VIEW(v, '', true).replace(/<[^>]+>/g, '\n').split('\n').some((t) => /=\s*\d/.test(t) && !t.includes('?'))).map(([k]) => k); return [g1q.length, noPic, shows]; });
      check(qpx[0] === 99 && !qpx[1].length && !qpx[2].length, 'portal: every Grade 1 question has its own picture of a new example, and no question picture shows the answer (' + JSON.stringify(qpx) + ')');
      const n5 = await p.evaluate(() => { const keep = VIDEOS; VIDEOS = { num5: { intro: 'num5-intro-en.mp4' } }; present('num5'); const k = slides.map((x) => x.kind); si = k.indexOf('pracgo'); drawSlide(); const r = [k[1], k.indexOf('pracgo') > k.lastIndexOf('text'), k[k.indexOf('pracgo') + 1], !!document.querySelector('#sc-stage .prac-go')]; VIDEOS = keep; present('num4'); return r; });
      check(n5[0] === 'video' && n5[1] && n5[2] === 'prac' && n5[3], 'portal: Counting 1 to 20 opens with its clip, and its activity comes after the lesson as practice, after a Practice time slide (' + JSON.stringify(n5) + ')');
      const dr = await p.evaluate(() => { const r = ['g1m13', 'g1m14', 'g1m16'].map((id) => [lesson(id).body.length, !!G1V[id].find((x) => ['chalk', 'column', 'tensdraw'].includes(x.v[0]))]); present('g1m13'); si = slides.findIndex((x) => x.kind === 'game' && x.g.type === 'draw'); drawSlide(); const pads = document.querySelectorAll('.gm-pad').length; si = slides.findIndex((x) => x.kind === 'text' && /Step 1/.test(x.p)); drawSlide(); const steps = document.querySelectorAll('#sc-stage .sc-steps li').length; $('#sc-close').click(); return [r, pads, steps]; });
      check(dr[0].every(([n, d]) => n >= 5 && d) && dr[1] === 2 && dr[2] === 5, 'portal: adding lessons teach draw-and-count step by step (board drawings, numbered steps, a Draw and count game) (' + JSON.stringify(dr) + ')');
      const pv2 = await p.evaluate(() => { VIDEOS = { g1m24: { en: 'a.mp4', parts: { 0: 'a.mp4', 1: 'b.mp4' } } }; const r = [partVideo('g1m24', 0), partVideo('g1m24', 1), partVideo('g1m24', 2), slideVideoFirst('g1m24')]; VIDEOS = {}; return r; });
      check(pv2[0] === 'video/a.mp4' && pv2[1] === 'video/b.mp4' && pv2[2] === null && !pv2[3], 'portal: a lesson can have a clip for each part (' + JSON.stringify(pv2) + ')');
      const iv = await p.evaluate(() => { const keep = VIDEOS; VIDEOS = { g1m01: { intro: 'g1m01-intro-en.mp4' } }; present('g1m01'); si = 1; drawSlide(); const r = [slides[1].kind, $('#sc-stage video')?.getAttribute('src'), slides[2].kind]; VIDEOS = keep; present('num4'); return r; });
      check(iv[0] === 'video' && iv[1] === 'video/g1m01-intro-en.mp4' && iv[2] !== 'video', 'portal: the first class plays its welcome clip right after the title (' + JSON.stringify(iv) + ')');
      const gm = await p.evaluate(() => { const out = {}; ['g1m01', 'g1m02', 'g1m03', 'g1m04'].forEach((id) => { present(id); out[id] = slides.filter((x) => x.kind === 'game').length; }); present('g1m03'); si = slides.findIndex((x) => x.kind === 'game'); drawSlide();
        const st = document.querySelector('.gm-stage'); const r = [out, st ? st.querySelectorAll('.gm-slot').length : 0, st ? st.querySelectorAll('.gm-it').length : 0, slides[si - 1].kind]; present('num4'); return r; });
      check(gm[0].g1m01 === 4 && gm[0].g1m02 === 2 && gm[0].g1m03 === 3 && gm[0].g1m04 === 3 && gm[1] === 3 && gm[2] === 3 && gm[3] === 'text', 'portal: Term 1 games: drag to match, give out, order and make patterns, each right after its lesson part (' + JSON.stringify(gm) + ')');
      { await p.evaluate(() => { narrate = false; present('g1m04'); si = slides.findIndex((x) => x.kind === 'q' && x.q.id === 'g1m04q1'); drawSlide(); });
        const a = await p.locator('#sc-o-1').boundingBox(), tg = await p.locator('.qslot').boundingBox();
        await p.mouse.move(a.x + a.width / 2, a.y + a.height / 2); await p.mouse.down(); await p.mouse.move(tg.x + tg.width / 2, tg.y + tg.height / 2, { steps: 8 }); await p.mouse.up(); await p.waitForTimeout(300);
        const r = await p.evaluate(() => { const q = slides[si]; const out = [q.pick, q.shown, !!document.querySelector('.qslot.done svg'), !!document.querySelector('#sc-o-0 .sc-opic svg image[href^="art-bead-"]')]; q.shown = false; q.pick = null; present('num4'); return out; });
        check(r[0] === 1 && r[1] && r[2] && r[3], 'portal: children drag the answer bead into the pattern, it is checked at once, and the answers are real-looking beads (' + JSON.stringify(r) + ')'); }
      const vp = await p.evaluate(() => { const pl = lrVideoPlan('g1m24'); return pl.scenes.map((x) => x.kind).join(',') + '|' + pl.scenes[2].reveal[0]; });
      check(vp.startsWith('title,text,q,text,text,q,text,q,end|C. A bus! A bus is much longer'), 'portal: a lesson video plan has the intro, each part, each question with its answer, and the end (' + vp.slice(0, 60) + ')');
      const vl = await p.evaluate(() => { VIDEOS = { g1m24: { en: 'g1m24-en.mp4' } }; const n = lrVoiceTexts(['g1m24']).length - lrVoiceTexts().length; renderLesson('g1m24'); const v = document.querySelector('#lesson-detail video'); const r = [n, v && v.getAttribute('src'), [...document.querySelectorAll('#lesson-detail .btn')].some((b) => b.textContent.includes('Keep for offline'))]; VIDEOS = {}; return r; });
      check(vl[0] > 5 && vl[1] === 'video/g1m24-en.mp4' && vl[2], 'portal: a made lesson video shows on the lesson page with Keep for offline, and its narration is listed for recording (' + JSON.stringify(vl) + ')');
    }
    check(/prac,prac,prac,prac$/.test(kinds) && !kinds.includes('act') && (await p.evaluate(() => actFor('num4').id)) === 'm-shapes', 'portal: the shapes activity runs inside the lesson as practice slides');
    await p.click('#sc-next');
    check(await p.isVisible('#hunt') && (await p.textContent('#hunt-prompt')).includes('triangle'), 'portal: Shapes around us opens with a shape hunt (Find a triangle!)');
    await p.locator('#hunt [data-obj="door"]').click({ force: true });
    check((await p.textContent('#hunt-msg')).includes('rectangle'), 'portal: a wrong tap in the hunt says what shape it is');
    { const roof = p.locator('#hunt [data-obj="roof"]'), bb = await roof.boundingBox(); await roof.click({ position: { x: bb.width * .22, y: bb.height * .75 } }); }
    check((await p.textContent('#hunt-prompt')).includes('circle') && (await p.locator('#hunt [data-obj="roof"].found').count()) === 1, 'portal: finding the roof moves on to the next shape');
    for (const id of ['clock', 'win1', 'door']) await p.locator(`#hunt [data-obj="${id}"]`).click({ force: true });
    check(await p.isVisible('#hunt-next'), 'portal: finding all 4 shapes at school unlocks the home scene');
    await p.click('#hunt-next');
    check((await p.getAttribute('#hunt-tab-home', 'aria-pressed')) === 'true', 'portal: the hunt moves to the home scene');
    await p.click('#sc-next');
    check((await p.locator('#sc-stage svg.g1a').count()) === 1, 'portal: Grade 1 Maths slides are animated');
    await p.click('#sc-next'); await p.click('#sc-next');
    if (await p.evaluate(() => slides[si].kind === 'q')) {
      const a = await p.evaluate(() => slides[si].q.a);
      await p.click('#sc-o-' + (a === 0 ? 1 : 0));
      check((await p.textContent('#sc-why')).includes('Why not'), 'portal: a wrong pick gets an explanation of why it is wrong');
      await p.click('#sc-o-' + a);
      check((await p.locator('#sc-why svg.g1a').count()) === 1, 'portal: the explanation has an animation');
    } else check(false, 'portal: a question follows the circle part of Shapes around us');
    await p.click('#sc-close');
    check(await p.isVisible('#reg-present') && await p.isVisible('#reg-end'), 'portal: register shows Back to the lesson and End class while class runs');
    await p.click('#tab-grades');
    check((await p.locator('#grade-rows .gb-card').count()) > 0, 'portal: gradebook lists each girl with her grades');
    await p.locator('#grade-rows .gb-toggle').first().click();
    check((await p.locator('#grade-rows .gb-detail:not([hidden]) .gb-sec').count()) === 4, 'portal: opening a girl shows her 4 subjects');
    await p.click('#gb-p-maths');
    const first = p.locator('#grade-rows input.score').first();
    await first.fill('91');
    check((await p.locator('#grade-rows .gb-tscore').first().textContent()).includes('EE'), 'portal: a score of 91 shows level EE');
    await p.click('#tab-exams');
    check((await p.locator('#ex-list .ex-card').count()) > 0, 'portal: an end-of-term exam for each grade and subject');
    const card = p.locator('#ex-list .ex-card').first();
    if (await card.locator('[id^="ex-reopen-"]').count()) { check((await card.textContent()).includes('Closed'), 'portal: an exam closes once every result is approved'); await card.locator('[id^="ex-reopen-"]').click(); }
    await p.locator('#ex-list .ex-card').first().locator('[id^="ex-sit-"]').click();
    check(await p.isVisible('#ex') && (await p.locator('#ex .ex-pk').count()) > 0, 'portal: sitting an exam on the tablet starts with picking the girl');
    await p.click('#ex-close');
    check(errors.length === 0, `portal: no script errors ${errors.join(' | ')}`);
    await p.close();
  }
  // Admin page (sample data in demo mode)
  {
    const { p, errors } = await page('/admin/');
    await p.fill('#u', 'ci@example.org'); await p.fill('#p', 'x');
    await p.click('#login-form button[type=submit]');
    await p.waitForSelector('#users tbody tr');
    check((await p.locator('#users tbody tr').count()) > 0, 'admin: accounts table renders');
    check((await p.locator('#chart svg').count()) === 1, 'admin: sign-ins chart renders');
    check(errors.length === 0, `admin: no script errors ${errors.join(' | ')}`);
    await p.close();
  }
  // Dashboard
  {
    const { p, errors } = await page('/dashboard/');
    await p.waitForTimeout(500);
    const kpi = (await p.textContent('[data-draw="k-learners"]')).trim();
    check(kpi !== '' && kpi !== '—', `dashboard: headline figure renders (${kpi})`);
    check((await p.locator('svg').count()) >= 5, 'dashboard: charts render');
    check((await p.locator('tbody tr').count()) >= 15, 'dashboard: tables render');
    check(errors.length === 0, `dashboard: no script errors ${errors.join(' | ')}`);
    await p.close();
  }
  // Data files
  for (const f of ['budget', 'content', 'milestones', 'modules', 'monthly', 'sites']) {
    const rows = (await readFile(`${root}dashboard/data/${f}.csv`, 'utf8')).trim().split('\n');
    const width = rows[0].split(',').length;
    check(rows.length > 1 && rows.every((r) => r.split(',').length >= width), `data: ${f}.csv has a header and complete rows`);
  }
} finally {
  await browser.close();
  server.close();
}

if (failures.length) { console.error(`\n${failures.length} check(s) failed`); process.exit(1); }
console.log('\nAll checks passed');
