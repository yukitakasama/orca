// ui.mjs content|memory|update OUTDIR LABEL=APP_DIR... : drives a packaged Orca over CDP with throwaway profiles.
import { spawn, spawnSync, execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'; import net from 'node:net'; import os from 'node:os'; import path from 'node:path'
const [, , MODE, OUT, ...apps] = process.argv, mac = process.platform === 'darwin', HOME = process.env.HOME
const UD = mac ? `${HOME}/Library/Application Support/orca` : `${HOME}/.config/orca`, TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-')); fs.mkdirSync(OUT, { recursive: true })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), t0 = Date.now(); let bad = 0
const log = (...a) => console.log(((Date.now() - t0) / 1000).toFixed(1).padStart(6), ...a), ok = (n, c, x = '') => { if (!c) bad++; log(c ? 'PASS' : 'FAIL', n, x) }
const env = { HOME, PATH: '/usr/bin:/bin:/usr/sbin:/sbin', LANG: 'en_US.UTF-8', SHELL: mac ? '/bin/zsh' : '/bin/bash', USER: os.userInfo().username, TMPDIR: process.env.TMPDIR ?? '/tmp', ORCA_TELEMETRY_DISABLED: '1', DO_NOT_TRACK: '1', ...(process.env.VISIBLE === '1' ? {} : { ORCA_BACKGROUND_LAUNCH: '1' }), ...(mac ? {} : { DISPLAY: process.env.TEST_DISPLAY, XDG_RUNTIME_DIR: process.env.XDG_RUNTIME_DIR }) }
const binOf = (a) => mac ? `${a}/Contents/MacOS/Orca` : `${a}/orca-ide`
const cliOf = (a) => mac ? ['orca', 'orca-ide'].map((n) => `${a}/Contents/Resources/bin/${n}`).find(fs.existsSync) : `${a}/resources/bin/orca-ide`
const alive = (p) => { try { process.kill(p, 0); return true } catch { return false } }
const waitFor = async (f, ms = 30000, step = 150) => { const e = Date.now() + ms; for (;;) { let v; try { v = await f() } catch { v = null } if (v) return v; if (Date.now() > e) return null; await sleep(step) } }
const rec = () => { try { const d = UD + '/daemon', f = fs.readdirSync(d).filter((x) => /^daemon-v\d+\.pid$/.test(x)).sort().at(-1); return { ...JSON.parse(fs.readFileSync(`${d}/${f}`)), v: +/\d+/.exec(f)[0] } } catch { return null } }
const live = () => { const r = rec(); return r && alive(r.pid) ? r : null }
let APP, app, cdp
const cli = (...a) => { const r = spawnSync(cliOf(APP), [...a, '--json'], { env, encoding: 'utf8', timeout: 20000 }); try { return JSON.parse(r.stdout) } catch { return { raw: (r.stdout + r.stderr).slice(0, 300) } } }
const terms = () => cli('terminal', 'list').result?.terminals ?? []
const ready = () => waitFor(() => terms().find((x) => x.connected && x.writable), 60000)
const sendLater = (h, s) => spawn(cliOf(APP), ['terminal', 'send', '--terminal', h, '--text', s, '--enter', '--json'], { env, stdio: 'ignore' })
const send = (h, s) => cli('terminal', 'send', '--terminal', h, '--text', s, '--enter')
const read = (h, ...a) => JSON.stringify(cli('terminal', 'read', '--terminal', h, ...a))
async function say(h, m) { send(h, `echo ${m}-$((6*7))-$$-$KEEP`); return waitFor(() => new RegExp(m + '-42-(\\d+)-(\\w*)').exec(read(h))?.slice(1).join(':'), 20000) }
async function connect(port) {
  const target = await waitFor(async () => (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === 'page' && /index\.html|orca/i.test(t.url) && !/devtools/.test(t.url)), 60000)
  if (!target) throw new Error('no renderer page')
  const ws = new WebSocket(target.webSocketDebuggerUrl); await new Promise((r, j) => { ws.onopen = r; ws.onerror = j }); let id = 0; const wait = new Map()
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && wait.has(m.id)) { const [r, j] = wait.get(m.id); wait.delete(m.id); m.error ? j(new Error(JSON.stringify(m.error))) : r(m.result) } }
  ws.onclose = () => { for (const [, j] of wait.values()) j(new Error('cdp closed')); wait.clear() }
  const cmd = (method, params = {}) => new Promise((r, j) => { wait.set(++id, [r, j]); ws.send(JSON.stringify({ id, method, params })) })
  const ev = async (expression) => { const r = await cmd('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception?.description ?? r.exceptionDetails.text).slice(0, 400)); return r.result.value }
  return { cmd, ev, close: () => ws.close() }
}
const FIND = `(() => { const seen = new Set(), found = []; const host = [...document.querySelectorAll('*')].find((e) => Object.keys(e).some((k) => k.startsWith('__reactContainer$'))); if (!host) return 0
  const stack = [host[Object.keys(host).find((k) => k.startsWith('__reactContainer$'))]]
  while (stack.length) { const f = stack.pop(); if (!f || seen.has(f)) continue; seen.add(f); let h = f.memoizedState, n = 0; while (h && typeof h === 'object' && n++ < 400) { const c = h.memoizedState?.current; if (c && typeof c === 'object' && typeof c.getPanes === 'function' && !found.includes(c)) found.push(c); h = h.next } stack.push(f.sibling, f.child) }
  const panes = found.flatMap((m) => m.getPanes()).filter((p) => p.terminal?.element?.offsetParent); window.__t = panes[0]?.terminal; return panes.length })()`
const size = (w, h) => cdp.cmd('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false })
async function start(a, port = 9333) {
  APP = a; const fd = fs.openSync(`${TMP}/app-${Date.now()}.log`, 'w')
  app = spawn(binOf(a), [`--remote-debugging-port=${port}`, ...(mac ? [] : ['--no-sandbox', '--ozone-platform=x11'])], { env, detached: true, stdio: ['ignore', fd, fd] }); app.on('exit', () => (app.gone = true))
  if (!(await waitFor(live, 90000))) throw new Error('no daemon'); cdp = await connect(port); await size(1300, 820); const t = await ready(); if (!t) throw new Error('no terminal: ' + JSON.stringify(terms()).slice(0, 300))
  if (!(await waitFor(() => cdp.ev(FIND), 60000, 500))) throw new Error('no visible xterm')
  if (!(await cdp.ev('window.api.onboarding.get()')).closedAt) { await cdp.ev(`window.api.onboarding.update({ closedAt: Date.now(), outcome: 'dismissed' })`); await cdp.cmd('Page.reload'); await sleep(3000); if (!(await waitFor(() => cdp.ev(FIND), 60000, 500))) throw new Error('no xterm after reload') }
  await sleep(2000)
  const TOP = `(() => { const r = __t.element.getBoundingClientRect(), e = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return __t.element.contains(e) || String(e?.className) })()`; let top = await cdp.ev(TOP); if (top !== true) { log('covered by', top); await cdp.cmd('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); await cdp.cmd('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); await sleep(500); top = await cdp.ev(TOP) } if (top !== true) { fs.writeFileSync(`${OUT}/covered-${Date.now()}.png`, Buffer.from((await cdp.cmd('Page.captureScreenshot')).data, 'base64')); ok('terminal is not covered', false, top) }
  return (await ready())?.handle
}
async function quit() { cdp?.close(); app?.kill('SIGTERM'); if (!(await waitFor(() => app.gone, 25000))) log('app did not quit in 25s'); await sleep(1500) }
async function endDaemon() {
  const r = live(); if (!r) return; const token = fs.readFileSync(`${UD}/daemon/daemon-v${r.v}.token`, 'utf8').trim()
  await new Promise((res) => { const s = net.connect(r.socketPath ?? `${UD}/daemon/daemon-v${r.v}.sock`); s.on('error', res); s.on('close', res); setTimeout(res, 5000); s.setEncoding('utf8'); s.on('connect', () => s.write(JSON.stringify({ type: 'hello', version: r.v, token, clientId: 'end-' + Math.random(), role: 'control' }) + '\n')); s.once('data', () => s.write(JSON.stringify({ id: 'q', type: 'shutdown', payload: { killSessions: true } }) + '\n')) })
  if (!(await waitFor(() => !alive(r.pid), 10000))) { process.kill(r.pid, 'SIGTERM'); await waitFor(() => !alive(r.pid), 10000) }
}
async function rpc(type, payload) {
  const r = live(), token = fs.readFileSync(`${UD}/daemon/daemon-v${r.v}.token`, 'utf8').trim()
  return new Promise((res, rej) => { const s = net.connect(r.socketPath ?? `${UD}/daemon/daemon-v${r.v}.sock`); let b = ''; const t = setTimeout(() => { s.destroy(); rej(new Error('rpc timeout ' + type)) }, 15000); s.setEncoding('utf8'); s.on('error', rej); s.on('connect', () => s.write(JSON.stringify({ type: 'hello', version: r.v, token, clientId: 'check-' + Math.random(), role: 'control' }) + '\n')); s.on('data', (c) => { b += c; let i; while ((i = b.indexOf('\n')) >= 0) { const m = JSON.parse(b.slice(0, i)); b = b.slice(i + 1); if (m.type === 'hello') { if (!m.ok) return rej(new Error(m.error)); s.write(JSON.stringify({ id: 'q1', type, payload }) + '\n') } else if (m.id === 'q1') { clearTimeout(t); s.destroy(); m.ok === false ? rej(new Error(JSON.stringify(m))) : res(m.payload) } } }) })
}
async function kept() { const all = (await rpc('listSessions', {})).sessions.filter((x) => x.isAlive !== false), o = []; for (const x of all) { const g = (await rpc('getSnapshot', { sessionId: x.sessionId })).snapshot, t = (g.scrollbackAnsi + '\n' + g.snapshotAnsi).replace(/\x1b\[[0-9;:?]*[A-Za-z]/g, ''); o.push({ ids: [...new Set([...t.matchAll(/(?:^|\n|\r)L(\d+) /g)].map((m) => +m[1]))].sort((a, b) => a - b), pid: x.pid, cols: g.cols, rows: (g.scrollbackAnsi + '\n' + g.snapshotAnsi).split('\n').length, history: g.scrollbackLines }) } return o.sort((a, b) => b.ids.length - a.ids.length)[0] }
const wipe = () => fs.rmSync(UD, { recursive: true, force: true })
let s = 7; const rnd = () => { s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296 }, n = (k) => Math.floor(rnd() * k), pick = (a) => a[n(a.length)]
const W = ['alpha', 'bravo', '日本語', 'é', '✓', '─│┌┐', '😀', 'x', '0123456789', 'the quick brown fox'], C = ['31', '1;34', '38;5;208', '48;2;10;40;90', '7', '3', '4', '0', '22;39']
const lines = (count) => { let o = ''; for (let i = 0; i < count; i++) { o += `L${i} `; for (let k = n(14); k--;) o += (n(3) ? '' : `\x1b[${pick(C)}m`) + pick(W) + ' '.repeat(n(4)); if (n(12) === 0) o += 'long'.repeat(20 + n(90)); o += '\x1b[0m\r\n' } return o }

const DUMP = `(() => { const b = __t.buffer.active, o = []; for (let y = 0; y < b.length; y++) { const l = b.getLine(y); let q = l.isWrapped ? '~' : '|'; for (let x = 0; x < l.length; x++) { const c = l.getCell(x); q += c.getChars() + ',' + c.getWidth() + ',' + c.getFgColorMode() + c.getFgColor() + ',' + c.getBgColorMode() + c.getBgColor() + ',' + [c.isBold(), c.isDim(), c.isItalic(), c.isUnderline(), c.isInverse()].map(Number).join('') + ';' } o.push(q) } return { cols: __t.cols, rows: __t.rows, base: b.baseY, x: b.cursorX, y: b.cursorY, first: b.getLine(0).translateToString(true).slice(0, 40), lines: o } })()`
const LOOSE = `(() => { const b = __t._core?._bufferService?.buffer ?? __t._core?.buffer; return b?._looseLines ?? null })()`
const settle = async () => { let p = ''; return waitFor(async () => { const c = await cdp.ev('__t.cols+"x"+__t.rows+":"+__t.buffer.active.length'); const d = c === p; p = c; return d }, 15000, 500) }
async function shot(name) { const r = await cdp.ev(`(() => { const r = __t.element.querySelector('.xterm-screen').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height } })()`); const { data } = await cdp.cmd('Page.captureScreenshot', { format: 'png', clip: { ...r, scale: 1 } }); if (process.env.SAVE) { fs.mkdirSync(path.dirname(`${OUT}/${name}`), { recursive: true }); fs.writeFileSync(`${OUT}/${name}.png`, Buffer.from(data, 'base64')) } return createHash('sha256').update(data).digest('hex').slice(0, 16) }
async function content(label, dir) {
  wipe(); const h = await start(dir), res = {}
  log('##', label, 'visibility', await cdp.ev('document.visibilityState'), 'size', await cdp.ev('__t.cols+"x"+__t.rows+" scrollback "+__t.options.scrollback'))
  const cases = { narrower: [[900, 820]], wider: [[1400, 820]], shorter: [[1300, 520]], 'narrow then wide': [[850, 700], [1380, 820]], direct: null, ...(process.env.EXPLAIN ? { 'skip narrow': [[1380, 820]] } : {}) }
  let i = 0
  for (const [name, sizes] of Object.entries(cases)) for (const round of [1, 2]) {
    if (process.env.ONLY && !process.env.ONLY.split('|').includes(name)) continue
    i++; await size(1300, 820); await settle(); s = name === 'skip narrow' ? 508 : 500 + i; const f = `${TMP}/c${i}.txt`; fs.writeFileSync(f, lines(9000)); const mark = `END${i}${i}`
    const armed = cdp.ev(`new Promise((res) => { const t0 = performance.now(); const d = __t.onWriteParsed(() => { const b = __t.buffer.active; let hit = false; for (let y = Math.max(0, b.baseY + b.cursorY - 3); y <= b.baseY + b.cursorY; y++) if (b.getLine(y)?.translateToString(true).startsWith('${mark}')) hit = true; if (!hit) return; d.dispose(); const loose = ${LOOSE}; window.__done = performance.now(); window.__rs = null; window.__cols = []; const e2 = __t.onResize((q) => __cols.push(q.cols + 'x' + q.rows)); setTimeout(() => e2.dispose(), 4000); const e = __t.onResize(() => { window.__rs ??= [Math.round(performance.now() - __done), ${LOOSE}]; e.dispose() }); if (${!sizes}) { const c = __t.cols, r = __t.rows; __t.resize(c - 37, r); __t.resize(c + 11, r - 3); __t.resize(c, r) } res(loose) }) })`)
    armed.catch(() => {}); await sleep(100)
    sendLater(h, `sh -c "cat ${f}; printf 'END%s\\n' ${i}${i}; read x"`)
    const loose = await Promise.race([armed, sleep(90000).then(() => 'timeout')])
    if (loose === 'timeout') { ok(`${label} ${name} ${round}: burst finished`, false); send(h, 'x'); continue }
    for (const [w, hh] of sizes ?? []) { await size(w, hh); if (sizes.length > 1) await waitFor(() => cdp.ev(`!!window.__rs`), 5000, 5) }
    await sleep(1200); await settle(); const d = await cdp.ev(DUMP), shots = []; const hid = await cdp.ev(`(() => { __t.options.cursorBlink = false; const out = [], r = __t.element.getBoundingClientRect(); for (let x = r.x + 8; x < r.right - 8; x += 40) for (let y = r.y + 8; y < r.bottom - 8; y += 30) for (let k = 0; k < 6; k++) { const e = document.elementFromPoint(x, y); if (!e || __t.element.contains(e) || e.contains(__t.element)) break; let q = e; while (q.parentElement && !q.parentElement.contains(__t.element)) q = q.parentElement; out.push(q.innerText?.slice(0, 40)); q.style.setProperty('display', 'none', 'important') } return out })()`); if (hid.length) log('hid', JSON.stringify(hid))
    for (const p of [0, 0.25, 0.5, 0.75, 1]) { await cdp.ev(`new Promise((r) => { __t.scrollToLine(Math.round(__t.buffer.active.baseY * ${p})); setTimeout(r, 350) })`); shots.push(await shot(`${label}/${i}-${p * 100}`)) }
    const box = await cdp.ev(`(() => { const r = __t.element.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2] })()`), before = await cdp.ev('__t.buffer.active.viewportY')
    await cdp.cmd('Input.dispatchMouseEvent', { type: 'mouseWheel', x: box[0], y: box[1], deltaX: 0, deltaY: -1500 }); await sleep(500); const after = await cdp.ev('__t.buffer.active.viewportY')
    await cdp.ev('__t.scrollToBottom()'); const again = await cdp.ev(DUMP)
    res[`${name} ${round}`] = { ...d, shots, stable: JSON.stringify(again.lines) === JSON.stringify(d.lines) }
    log(name, round, `unpacked at end ${loose}, first resize ${JSON.stringify(await cdp.ev('window.__rs'))} (ms, unpacked), steps ${JSON.stringify(await cdp.ev('window.__cols'))}, ${d.cols}x${d.rows}, ${d.lines.length} lines, wheel ${before}->${after}`); if (after >= before) ok(`${label} wheel scrolls back`, false)
    send(h, 'x'); await sleep(400)
  }
  const m = await say(h, 'R1'); if (!m) log('no answer:', read(h).slice(-700)); await quit(); const h2 = await start(dir); ok(`${label}: shell survives quit and reopen`, (await say(h2, 'R2')) === m, m); if (bad) log('terminals', JSON.stringify(terms()).slice(0, 900), read(h2).slice(-500)); await quit(); await endDaemon(); return res
}
function footprint(pid) {
  if (!mac) return +/^Pss:\s+(\d+)/m.exec(fs.readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8'))[1] / 1024
  const o = execFileSync('sudo', ['-n', '/usr/bin/footprint', '-p', String(pid), '-f', 'bytes'], { encoding: 'utf8' }); const m = /phys_footprint:\s+(\d+)/.exec(o) ?? /Footprint:\s+(\d+)/.exec(o); if (!m) throw new Error('footprint: ' + o.slice(0, 500)); return +m[1] / 1048576
}
const rendererPid = () => { const all = execFileSync('ps', ['-axo', 'pid=,ppid=,rss=,command='], { encoding: 'utf8' }).split('\n').map((l) => /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(l)).filter(Boolean); const kids = new Set([app.pid]); for (let k = 0; k < 4; k++) for (const l of all) if (kids.has(+l[2])) kids.add(+l[1]); return +all.filter((l) => kids.has(+l[1]) && l[4].includes('--type=renderer')).sort((a, b) => b[3] - a[3])[0][1] }
async function memory(label, dir) {
  wipe(); const h = await start(dir); await sleep(30000); const r = rendererPid(), d = live().pid, take = () => ({ renderer: +footprint(r).toFixed(1), daemon: +footprint(d).toFixed(1) }), o = { idle: take() }
  send(h, `cat ${TMP}/flood.txt; printf 'END%s\\n' 77`); if (!(await waitFor(() => /END77/.test(read(h)), 240000, 100))) throw new Error('flood did not finish'); await waitFor(() => cdp.ev(`(() => { const b = __t.buffer.active; for (let y = Math.max(0, b.length - 60); y < b.length; y++) if (b.getLine(y).translateToString(true).startsWith('END77')) return true; return false })()`), 60000, 50)
  o.flood = take(); await sleep(60000); o.later = take(); if (process.env.LONG) { await sleep(120000); o.min3 = take(); await sleep(120000); o.min5 = take() } await cdp.cmd('HeapProfiler.collectGarbage'); await sleep(1500); o.collected = take(); o.heapMB = +((await cdp.cmd('Runtime.getHeapUsage')).usedSize / 1048576).toFixed(1); log(label, JSON.stringify(o)); await quit(); await endDaemon(); return o
}
const med = (a) => { const b = [...a].sort((x, y) => x - y), k = b.length >> 1; return b.length % 2 ? b[k] : (b[k - 1] + b[k]) / 2 }
const orcaMain = (bin) => execFileSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8' }).split('\n').map((l) => /^\s*(\d+)\s+(.*)$/.exec(l)).filter((l) => l && (l[2] === bin || l[2].startsWith(bin + ' ')) && !l[2].includes('--type=') && !/\.js(\s|$)/.test(l[2])).map((l) => +l[1])
try {
  log('platform', process.platform, process.arch, os.release(), MODE)
  if (MODE === 'content') {
    const all = {}; for (const a of apps) { const [label, dir] = a.split('='); all[label] = await content(label, dir) }
    const [A, B] = Object.values(all)
    for (const k of Object.keys(A)) { const a = A[k], b = B[k]; if (!b) { ok(k, false, 'missing'); continue } const at = a.lines.findIndex((l, i) => l !== b.lines[i]); ok(`${k}: same buffer`, a.cols === b.cols && a.rows === b.rows && a.lines.length === b.lines.length && at === -1 && a.x === b.x && a.y === b.y, `${a.cols}x${a.rows} ${b.cols}x${b.rows} lines ${a.lines.length}/${b.lines.length} first diff ${at}`); if (at !== -1) console.log(a.lines[at]?.slice(0, 300), '\n', b.lines[at]?.slice(0, 300)); ok(`${k}: unchanged by scrolling back`, a.stable && b.stable); const same = a.shots.filter((x, i) => x === b.shots[i]).length; ok(`${k}: screenshots while scrolled back match`, same === a.shots.length, `${same}/${a.shots.length}`) }
    ok('contents are the expected size', Object.values(B).every((x) => x.lines.length > 2500))
  } else if (MODE === 'memory') {
    s = 99; const chunk = lines(20000); let f = ''; while (f.length < 45e6) f += chunk; fs.writeFileSync(`${TMP}/flood.txt`, f); log('flood MB', (fs.statSync(`${TMP}/flood.txt`).size / 1e6).toFixed(1))
    const R = {}, reps = +(process.env.REPS ?? 4), L = apps.map((a) => a.split('=')); for (let i = 0; i < reps; i++) for (const [label, dir] of i % 2 ? [...L].reverse() : L) (R[label] ??= []).push(await memory(label, dir))
    fs.writeFileSync(`${OUT}/memory.json`, JSON.stringify(R)); const [o, w] = L.map((x) => x[0])
    // Rule written beforehand: the new median may exceed the old by at most 10% and 10 MB, whichever is larger.
    for (const who of ['renderer', 'daemon']) for (const when of ['idle', 'flood', 'later', ...(process.env.LONG ? ['min3', 'min5'] : [])]) { const g = (l) => R[l].map((x) => x[when][who]), a = med(g(o)), b = med(g(w)); ok(`memory ${who} ${when}`, b <= Math.max(a * 1.1, a + 10), `${o} ${a.toFixed(1)} MB [${g(o)}] ${w} ${b.toFixed(1)} MB [${g(w)}] ratio ${(b / a).toFixed(2)}`) }
    for (const l of [o, w]) log('after a forced collection (information only)', l, 'renderer', R[l].map((x) => x.collected.renderer).join(), 'JS heap', R[l].map((x) => x.heapMB).join())
  } else if (MODE === 'update') {
    const [, dir] = apps[0].split('='), target = process.env.TARGET_TAG, want = target.slice(1); if (mac) for (const k of ['ORCA_TELEMETRY_DISABLED', 'DO_NOT_TRACK']) execFileSync('launchctl', ['setenv', k, '1'])
    wipe(); const h = await start(dir); const from = await cdp.ev('window.api.updater.getVersion()'); log('running', from)
    s = 42; fs.writeFileSync(`${TMP}/u.txt`, lines(3000)); send(h, 'export KEEP=survivor'); send(h, `clear; cat ${TMP}/u.txt`); await sleep(3000); const m1 = await say(h, 'U1')
    let live2; const two = cli('terminal', 'create', '--title', 'ticker').result?.terminal?.handle; await sleep(3000); const cmd = 'i=0; while :; do echo tick-$i; i=$((i+1)); sleep 1; done'; const tk = () => terms().find((x) => x.title === 'ticker' || x.handle === two); await waitFor(() => tk()?.writable, 20000); live2 = tk()?.handle; log('created', two, 'listed as', live2); send(live2, cmd)
    ok('second terminal opened', !!two); const last = (t) => Math.max(-1, ...[...read(t).matchAll(/tick-(\d+)/g)].map((x) => +x[1])); ok('program is running before the update', !!(await waitFor(() => last(live2) > 2, 20000)), `tick ${last(live2)}`); const k0 = await kept(); log('kept before', k0.ids.length, 'history rows', k0.history, k0.ids[0], k0.ids.at(-1), 'cols', k0.cols, 'pid', k0.pid); const d0 = live().pid
    const st = () => cdp.ev('window.api.updater.getStatus()')
    await cdp.ev(`void window.api.updater.check({ channel: 'adhoc', targetTag: '${target}' })`); let v = await waitFor(async () => { const x = await st(); return ['available', 'downloaded', 'error', 'not-available'].includes(x.state) && x }, 90000, 500); log('check', JSON.stringify(v).slice(0, 300)); ok('update offered', v?.state === 'available' || v?.state === 'downloaded')
    if (v?.state === 'available') { await cdp.ev('void window.api.updater.download()'); v = await waitFor(async () => { const x = await st(); return ['downloaded', 'error'].includes(x.state) && x }, 600000, 1000) } log('download', JSON.stringify(v).slice(0, 300)); ok('update downloaded', v?.state === 'downloaded')
    const oldPid = app.pid; const adm = await Promise.race([cdp.ev('window.api.updater.quitAndInstall()').catch((e) => 'closed: ' + e.message), sleep(120000).then(() => 'no answer')]); log('install', JSON.stringify(adm))
    ok('old app quit', !!(await waitFor(() => app.gone, 120000))); const next = await waitFor(() => orcaMain(binOf(dir)).find((p) => p !== oldPid), 300000, 1000); ok('new app started by the updater', !!next, String(next))
    const ver = execFileSync('/usr/bin/defaults', ['read', `${dir}/Contents/Info`, 'CFBundleShortVersionString'], { encoding: 'utf8' }).trim(); ok('installed version', ver === want, ver)
    const v1 = spawnSync('codesign', ['--verify', '--deep', '--strict', dir], { encoding: 'utf8' }); ok('updated app signature', v1.status === 0, v1.stderr)
    await waitFor(live, 60000); const got = await waitFor(() => { const x = terms(); return x.length >= 2 && x.every((y) => y.connected) && x }, 90000, 1000); ok('both terminals are back', !!got, JSON.stringify(terms().map((x) => [x.handle, x.connected, x.title]))); log('daemon', d0, '->', live()?.pid)
    const tick = (got ?? []).find((x) => /ticker/.test(x.title))?.handle, shell = (got ?? []).find((x) => x.handle !== tick)?.handle; log('titles', JSON.stringify((got ?? []).map((x) => x.title)))
    const s2 = shell && (await say(shell, 'U2')); ok('same shell with its variables', s2 === m1, `${m1} ${s2}`); const a = tick ? last(tick) : -1; await sleep(4000); const z = tick ? last(tick) : -1; ok('running program kept going', z > a && a > 5, `tick ${a} -> ${z}`); if (!(z > a)) log('ticker says', tick && read(tick).slice(-900))
    const k1 = await kept(); ok('earlier output kept', k1.ids.at(-1) === 2999 && k1.ids.every((x, i) => i === 0 || x === k1.ids[i - 1] + 1) && (k1.ids.length >= k0.ids.length - 5 || (k1.cols < k0.cols && k1.history >= 990)), `${k0.ids.length} lines ${k0.ids[0]}-${k0.ids.at(-1)} -> ${k1.ids.length} lines ${k1.ids[0]}-${k1.ids.at(-1)}, cols ${k0.cols} -> ${k1.cols}, history rows ${k0.history} -> ${k1.history}`)
    if (next) { process.kill(next, 'SIGTERM'); await waitFor(() => !alive(next), 30000); await sleep(2000) }
    const h3 = await start(dir); ok('version seen by the app', (await cdp.ev('window.api.updater.getVersion()')) === want); ok('terminals work after another restart', (await waitFor(async () => { for (const x of terms()) if (!/ticker/.test(x.title) && (await say(x.handle, 'U3')) === m1) return true }, 60000)) === true)
    await quit(); await endDaemon()
  }
} catch (e) { bad++; log('ERROR', e.stack) } finally { try { if (app && !app.gone) await quit() } catch {} try { await endDaemon() } catch {} }
if (bad) for (const f of fs.readdirSync(TMP).filter((x) => x.startsWith('app-')).slice(-2)) console.log('app log', fs.readFileSync(`${TMP}/${f}`, 'utf8').split('\n').filter((x) => /error|fail|updater/i.test(x) && !/dbus/.test(x)).slice(-12).join('\n').slice(0, 2500))
fs.rmSync(TMP, { recursive: true, force: true }); log(bad ? `DONE with ${bad} failures` : 'DONE all passed'); process.exit(bad ? 1 : 0)
