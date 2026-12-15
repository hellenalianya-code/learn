// Makes a narrated lesson video (MP4) from a lesson's own pictures, with Naserian presenting.
// Run by .github/workflows/video.yml, or locally:
//   node scripts/lesson-video.mjs g1m24            (English; LANG=sw for Kiswahili)
// The narration comes from teacher-portal/voice/ (recorded by scripts/voice-build.mjs with VIDEO_IDS set).
// A line with no recording stops the run, unless ESPEAK=1 (a robot voice, for checking the timing locally).
// Writes teacher-portal/video/<lesson>-<lang>.mp4 and lists it in teacher-portal/video/manifest.json.
import { chromium } from 'playwright';
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { serve } from './serve.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const OUTDIR = process.env.OUT_DIR || path.join(ROOT, 'teacher-portal', 'video');
const VOICEDIR = path.join(ROOT, 'teacher-portal', 'voice');
const ids = process.argv.slice(2).flatMap((x) => x.split(',')).map((x) => x.trim()).filter(Boolean);
const LANG = process.env.LANG_VIDEO || process.env.VIDEO_LANG || 'en';
const ESPEAK = process.env.ESPEAK === '1';
const FPS = 30, W = 1280, H = 720;
const ONLY = process.env.ONLY_SCENES ? process.env.ONLY_SCENES.split(',').map(Number) : null; // for checking a few scenes
if (!ids.length) { console.error('Give lesson ids, e.g. node scripts/lesson-video.mjs g1m24'); process.exit(1); }

const work = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP || '/tmp', 'lrvid-'));
const sh = (cmd, args) => execFileSync(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] }).toString();
const dur = (f) => Number(sh('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]).trim());
const manifest = fs.existsSync(path.join(VOICEDIR, 'manifest.json')) ? JSON.parse(fs.readFileSync(path.join(VOICEDIR, 'manifest.json'), 'utf8')) : { files: {} };

// small sounds: a tick for the countdown, a bright ding for the answer
const TICK = path.join(work, 'tick.wav'), DING = path.join(work, 'ding.wav');
sh('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'sine=f=1200:d=0.07', '-af', 'afade=t=out:st=0.02:d=0.05,volume=0.35', '-ar', '44100', '-ac', '1', TICK]);
sh('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'sine=f=1318:d=0.6', '-f', 'lavfi', '-i', 'sine=f=1760:d=0.6', '-filter_complex', '[0][1]amix=inputs=2,afade=t=out:st=0.05:d=0.55,volume=0.5', '-ar', '44100', '-ac', '1', DING]);

const FILM_CSS = `
body.lr-film #sc-voice, body.lr-film #sc-full, body.lr-film #sc-close, body.lr-film .screen-bar, body.lr-film #sc-reveal, body.lr-film #sc-again, body.lr-film #sc-qfb { display: none !important; }
body.lr-film .sc-opt { transition: none !important; }
body.lr-film .sc-opt.vhl { border-color: #f2a33a !important; background: #fff4e0 !important; box-shadow: inset 0 0 0 4px #f2a33a; }
body.lr-film #sc-why { margin-right: 230px; }
#vid-nas { position: fixed; right: 40px; bottom: 6px; width: 210px; height: 270px; z-index: 98; pointer-events: none; }
#vid-count { position: fixed; left: 50%; bottom: 70px; transform: translateX(-50%); display: flex; align-items: center; gap: 18px; background: #fff; border: 4px solid #14302d; border-radius: 999px; padding: 10px 30px 10px 12px; font: 800 34px/1 Inter, system-ui, sans-serif; color: #14302d; z-index: 99; box-shadow: 0 8px 24px rgb(20 48 45 / .18); }
#vid-count b { display: grid; place-items: center; width: 64px; height: 64px; border-radius: 50%; background: #f2a33a; color: #fff; font-size: 40px; }
`;

async function voiceFor(page, text, lessonLang, n) {
  const key = await page.evaluate(([a, b]) => vKey(a, b), [lessonLang, text]);
  const f = manifest.files && manifest.files[key];
  if (f && fs.existsSync(path.join(VOICEDIR, f))) return path.join(VOICEDIR, f);
  if (!ESPEAK) return null;
  const out = path.join(work, `es-${n}.wav`);
  sh('espeak-ng', ['-v', lessonLang === 'Swahili' || LANG === 'sw' ? 'sw' : 'en-us', '-s', '135', '-w', out, text]);
  return out;
}

async function make(browser, server, id) {
  const page = await browser.newPage({ viewport: { width: W, height: H } });
  await page.addInitScript(() => { window.LR_DEMO = true; window.LR_FILM = true; });
  const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(server.url + '/teacher-portal/', { waitUntil: 'networkidle' });
  await page.fill('#u', 'user1'); await page.fill('#p', '1234'); await page.click('#login-form button[type=submit]');
  await page.evaluate((L) => { lang = L; narrate = false; document.body.classList.add('lr-film'); }, LANG);
  await page.addStyleTag({ content: FILM_CSS });
  const plan = await page.evaluate((i) => window.lrVideoPlan(i), id);
  const lessonLang = await page.evaluate((i) => lesson(i).lang, id);

  // 1. narration: every line's sound and length
  let n = 0; const missing = [];
  for (const sc of plan.scenes) {
    sc.audio = [];
    for (const text of [...sc.lines, ...(sc.think ? [sc.think] : []), ...(sc.reveal || [])]) {
      const f = await voiceFor(page, text, lessonLang, n++);
      if (!f) missing.push(text); else sc.audio.push({ text, f, d: dur(f) });
    }
  }
  if (missing.length) throw new Error(`${id}: ${missing.length} lines have no recording yet (run the narration step with VIDEO_IDS=${id}):\n  ` + missing.join('\n  '));

  // 2. timeline: when each line is spoken and what happens on screen
  const sounds = []; // { f, at }
  let T = 0;
  for (const sc of plan.scenes) {
    const ev = []; let t = 0; const say = (a, gap) => { sounds.push({ f: a.f, at: T + t }); t += a.d + gap; };
    const A = sc.audio;
    if (sc.kind === 'title') { t = 5.4; say(A[0], 0.6); say(A[1], 1.4); }
    else if (sc.kind === 'text') { t = 1.3; say(A[0], 2.4); if (sc.hold) t = Math.max(t, sc.hold + .4); }
    else if (sc.kind === 'end') { t = 1.0; say(A[0], 3.0); }
    else {
      const nOpt = sc.lines.length - 1;
      t = 0.7; say(A[0], 0.5);
      for (let i = 0; i < nOpt; i++) { ev.push({ t, hl: i }); say(A[1 + i], 0.35); }
      ev.push({ t, hl: -1 }); t += 0.2; say(A[1 + nOpt], 0.3);
      for (let c = 5; c >= 1; c--) { ev.push({ t, count: c }); sounds.push({ f: TICK, at: T + t }); t += 1; }
      ev.push({ t, count: 0 }, { t, reveal: true }); sounds.push({ f: DING, at: T + t }); t += 0.9;
      say(A[2 + nOpt], 2.0);
    }
    sc.start = T; sc.len = t; sc.ev = ev; T += t;
  }

  // 3. film each scene, stepping the page's clock and animations frame by frame
  await page.clock.install();
  // stop the clock flowing by itself: it moves only one frame at a time, so timers match the film
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 50);
  await page.evaluate(() => {
    const seen = new Map(), svgs = new Map();
    window.__step = (T) => {
      for (const a of document.getAnimations()) { if (!seen.has(a)) seen.set(a, T); a.pause(); a.currentTime = Math.max(0, (T - seen.get(a)) * 1000); }
      for (const s of document.querySelectorAll('svg')) { if (!s.pauseAnimations || s.ownerSVGElement) continue; if (!svgs.has(s)) svgs.set(s, T); s.pauseAnimations(); s.setCurrentTime(Math.max(0, T - svgs.get(s))); }
    };
    window.__count = (c) => { let b = document.getElementById('vid-count'); if (!c) { b && b.remove(); return; } if (!b) { b = document.createElement('div'); b.id = 'vid-count'; document.body.append(b); } b.innerHTML = '<b>' + c + '</b>' + LL('Think!', 'Fikiria!'); };
    window.__nas = (cls) => { let s = document.getElementById('vid-nas'); if (!cls) { s && s.remove(); return; } if (!s) { s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.id = 'vid-nas'; s.setAttribute('viewBox', '0 0 210 270'); document.body.append(s); } s.innerHTML = '<ellipse cx="105" cy="262" rx="62" ry="7" fill="rgb(20 48 45 / .14)"/>' + nasAt(105, 262, 1, cls, -1); };
    window.__hl = (i) => document.querySelectorAll('.sc-opt').forEach((b, k) => b.classList.toggle('vhl', k === i));
  });
  const parts = [];
  for (let k = 0; k < plan.scenes.length; k++) {
    const sc = plan.scenes[k];
    if (ONLY && !ONLY.includes(k)) continue;
    await page.evaluate(([i, kk, q]) => { window.__count(0); window.lrVideoShow(i, kk, false); window.__nas(q ? 'idle' : null); }, [id, k, sc.kind === 'q']);
    const tmp = path.join(work, `s${String(k).padStart(2, '0')}.tmp.mp4`), fin = tmp.replace('.tmp', '');
    const ff = spawn('ffmpeg', ['-y', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-', '-c:v', 'libx264', '-preset', 'veryfast', '-tune', 'animation', '-crf', '23', '-pix_fmt', 'yuv420p', '-r', String(FPS), tmp], { stdio: ['pipe', 'ignore', 'pipe'] });
    let ffErr = ''; ff.stderr.on('data', (d) => { ffErr += d; });
    const done = new Promise((res) => ff.on('close', res));
    const frames = Math.round(sc.len * FPS); let evi = 0;
    for (let f = 0; f < frames; f++) {
      const t = f / FPS;
      while (evi < sc.ev.length && sc.ev[evi].t <= t) {
        const e = sc.ev[evi++];
        if (e.reveal) await page.evaluate(([i, kk]) => { window.lrVideoShow(i, kk, true); window.__nas('cheer'); }, [id, k]);
        if ('hl' in e) await page.evaluate((i) => window.__hl(i), e.hl);
        if ('count' in e) await page.evaluate((c) => window.__count(c), e.count);
      }
      if (f) await page.clock.runFor(Math.round(1000 / FPS));
      await page.evaluate((T) => window.__step(T), sc.start + t);
      const jpg = await page.screenshot({ type: 'jpeg', quality: 92 });
      if (!ff.stdin.write(jpg)) await new Promise((r) => ff.stdin.once('drain', r));
    }
    ff.stdin.end();
    const code = await done;
    if (code !== 0) throw new Error(`ffmpeg failed on scene ${k}: ${ffErr.slice(-500)}`);
    fs.renameSync(tmp, fin); parts.push(fin);
    console.log(`  scene ${k + 1}/${plan.scenes.length} (${sc.kind}, ${sc.len.toFixed(1)} s)`);
  }
  if (errors.length) throw new Error(`${id}: page errors: ${errors.join('; ')}`);
  await page.close();

  // 4. join the scenes, lay the narration and sounds on one track, and put them together
  const list = path.join(work, 'list.txt'); fs.writeFileSync(list, parts.map((p) => `file '${p}'`).join('\n'));
  const silent = path.join(work, 'video.mp4');
  sh('ffmpeg', ['-y', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', silent]);
  const total = ONLY ? dur(silent) : T;
  const use = ONLY ? [] : sounds;
  const audio = path.join(work, 'audio.m4a');
  const args = ['-y', '-f', 'lavfi', '-t', total.toFixed(2), '-i', 'anullsrc=r=44100:cl=mono'];
  use.forEach((s) => args.push('-i', s.f));
  const fc = use.map((s, i) => `[${i + 1}]aresample=44100,aformat=channel_layouts=mono,adelay=${Math.round(s.at * 1000)}[a${i}]`).join(';') + (use.length ? ';' : '') +
    `[0]${use.map((_, i) => `[a${i}]`).join('')}amix=inputs=${use.length + 1}:normalize=0:duration=first,alimiter=limit=0.95[out]`;
  args.push('-filter_complex', fc, '-map', '[out]', '-c:a', 'aac', '-b:a', '96k', audio);
  sh('ffmpeg', args);
  fs.mkdirSync(OUTDIR, { recursive: true });
  const name = `${id}-${LANG}.mp4`, out = path.join(OUTDIR, name), tmpOut = out.replace(/\.mp4$/, '.tmp.mp4');
  sh('ffmpeg', ['-y', '-i', silent, '-i', audio, '-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-c:a', 'copy', '-shortest', '-movflags', '+faststart', tmpOut]);
  fs.renameSync(tmpOut, out);
  if (!ONLY && !ESPEAK) {
    const mf = path.join(OUTDIR, 'manifest.json');
    const m = fs.existsSync(mf) ? JSON.parse(fs.readFileSync(mf, 'utf8')) : { videos: {} };
    const cur = m.videos[id];
    if (cur && cur.made !== 'auto' && !process.env.FORCE) console.log(`${id}: kept the video already there (${cur[LANG] || Object.values(cur)[0]}); the new one is only in ${name}. FORCE=1 replaces it.`);
    else { m.videos[id] = { ...(cur && cur.made === 'auto' ? cur : {}), [LANG]: name, made: 'auto' }; }
    fs.writeFileSync(mf, JSON.stringify(m, null, 1) + '\n');
  }
  console.log(`${id}: ${out} (${T.toFixed(0)} s, ${(fs.statSync(out).size / 1e6).toFixed(1)} MB)`);
}

const server = await serve(ROOT);
const browser = await chromium.launch(process.env.PW_CHROME ? { executablePath: process.env.PW_CHROME } : {});
let failed = 0;
try { for (const id of ids) { try { await make(browser, server, id); } catch (e) { failed++; console.error(e.message); } } }
finally { await browser.close(); server.close && server.close(); fs.rmSync(work, { recursive: true, force: true }); }
process.exit(failed ? 1 : 0);
