// real-app.mjs APP_BINARY CLI USERDATA : same screens with xterm's fast path on, off and changed under a live daemon.
import { spawn, spawnSync, execFileSync } from 'node:child_process'
import fs from 'node:fs'; import net from 'node:net'; import path from 'node:path'; import os from 'node:os'
const [, , BIN, CLI, UD] = process.argv, mac = process.platform === 'darwin', TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'fpath-'))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), t0 = Date.now(); let bad = 0
const log = (...a) => console.log(((Date.now() - t0) / 1000).toFixed(1).padStart(6), ...a), ok = (n, c, x = '') => { if (!c) bad++; log(c ? 'PASS' : 'FAIL', n, x) }
const env = { HOME: process.env.HOME, PATH: '/usr/bin:/bin:/usr/sbin:/sbin', LANG: 'en_US.UTF-8', SHELL: mac ? '/bin/zsh' : '/bin/bash', USER: os.userInfo().username, TMPDIR: process.env.TMPDIR ?? '/tmp', ORCA_BACKGROUND_LAUNCH: '1', ORCA_TELEMETRY_DISABLED: '1', DO_NOT_TRACK: '1', ...(mac ? {} : { DISPLAY: ':187', XDG_RUNTIME_DIR: process.env.XDG_RUNTIME_DIR }) }
const alive = (p) => { try { process.kill(p, 0); return true } catch { return false } }
const waitFor = async (f, ms = 30000) => { const e = Date.now() + ms; for (;;) { const v = await f(); if (v) return v; if (Date.now() > e) return null; await sleep(150) } }
const cli = (...a) => { const r = spawnSync(CLI, [...a, '--json'], { env, encoding: 'utf8', timeout: 20000 }); try { return JSON.parse(r.stdout) } catch { return { raw: (r.stdout + r.stderr).slice(0, 300) } } }
const rec = () => { try { const d = UD + '/daemon', f = fs.readdirSync(d).filter((x) => /^daemon-v\d+\.pid$/.test(x)).sort().at(-1); return { ...JSON.parse(fs.readFileSync(`${d}/${f}`)), v: +/\d+/.exec(f)[0] } } catch { return null } }
const live = () => { const r = rec(); return r && alive(r.pid) ? r : null }
const command = (p) => execFileSync('ps', ['-o', 'command=', '-p', String(p)], { encoding: 'utf8' }).trim()
const cpu = (p) => { if (!mac) { const f = fs.readFileSync(`/proc/${p}/stat`, 'utf8').split(') ')[1].split(' '); return (+f[11] + +f[12]) * 10 } const [m, s] = execFileSync('ps', ['-o', 'utime=', '-p', String(p)], { encoding: 'utf8' }).trim().split(':').slice(-2); return Math.round((+m * 60 + +s) * 1000) }
async function rpc(type, payload) {
  const r = live(), d = UD + '/daemon'
  const token = fs.readFileSync(`${d}/daemon-v${r.v}.token`, 'utf8').trim(), sockPath = r.socketPath ?? `${d}/daemon-v${r.v}.sock`
  return new Promise((res, rej) => { const s = net.connect(sockPath); let b = ''; const t = setTimeout(() => { s.destroy(); rej(new Error('rpc timeout ' + type)) }, 15000); s.setEncoding('utf8'); s.on('error', rej)
    s.on('connect', () => s.write(JSON.stringify({ type: 'hello', version: r.v, token, clientId: 'check-' + Math.random(), role: 'control' }) + '\n'))
    s.on('data', (c) => { b += c; let i; while ((i = b.indexOf('\n')) >= 0) { const m = JSON.parse(b.slice(0, i)); b = b.slice(i + 1); if (m.type === 'hello') { if (!m.ok) return rej(new Error(m.error)); s.write(JSON.stringify({ id: 'q1', type, payload }) + '\n') } else if (m.id === 'q1') { clearTimeout(t); s.destroy(); m.ok === false ? rej(new Error(JSON.stringify(m))) : res(m.payload) } } }) })
}
const policy = (o) => { fs.mkdirSync(UD, { recursive: true }); for (const c of ['stable', 'next']) fs.writeFileSync(`${UD}/bun-aot-staged-helpers-policy-${c}.json`, JSON.stringify({ revision: 999, helpers: o })) }
const ON = { 'node-terminal-fast-path': { rolloutPercent: 100 } }, KILL = { 'node-terminal-fast-path': { killSwitch: true, rolloutPercent: 100 } }
let app = null
async function start(extra = {}) { const fd = fs.openSync(`${TMP}/app-${Date.now()}.log`, 'w'); app = spawn(BIN, ['--disable-gpu', ...(mac ? [] : ['--no-sandbox', '--ozone-platform=x11'])], { env: { ...env, ...extra }, detached: true, stdio: ['ignore', fd, fd] }); app.on('exit', () => (app.gone = true)); if (!(await waitFor(live, 60000))) throw new Error('no daemon') }
const terms = () => cli('terminal', 'list').result?.terminals ?? [], ready = () => waitFor(() => terms().find((x) => x.connected && x.writable), 40000)
async function quit() { app.kill('SIGTERM'); if (!(await waitFor(() => app.gone, 20000))) log('app did not quit in 20s') ; await sleep(1500) }
async function endDaemon() { const r = live(); if (!r) return; await rpc('shutdown', { killSessions: true }).catch(() => {}); if (!(await waitFor(() => !alive(r.pid), 10000))) { process.kill(r.pid, 'SIGTERM'); await waitFor(() => !alive(r.pid), 10000) } await sleep(500) }
const send = (t, s) => cli('terminal', 'send', '--terminal', t.handle, '--text', s, '--enter')
async function say(t, m) { send(t, `echo ${m}-$((6*7))-$$-$KEEP`); return waitFor(() => new RegExp(m + '-42-(\\d+)-(\\w*)').exec(JSON.stringify(cli('terminal', 'read', '--terminal', t.handle)))?.slice(1).join(':'), 15000) }
// seeded streams
let s = 1; const r = () => { s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296 }, n = (k) => Math.floor(r() * k), p = (a) => a[n(a.length)], E = '\x1b['
const words = ['hello ', 'x', 'the quick brown fox ', '日本語', 'é', '✓', '─│┌┐', '😀', 'e\u0301', '0123456789'.repeat(12)]
const col = () => p([`${30 + n(8)}`, `${40 + n(8)}`, `${90 + n(8)}`, `38;5;${n(256)}`, `48;2;${n(256)};${n(256)};${n(256)}`, '1', '2', '3', '4', '4:3', '7', '9', '22', '24', '27', '39', '49', '0', ''])
const seq = () => p([() => p(words), () => p(words), () => p(['\r\n', '\n', '\r', '\t', '\b']), () => E + col() + (n(2) ? ';' + col() : '') + 'm', () => E + n(30) + ';' + n(100) + 'H', () => E + (n(2) ? n(9) : '') + p([...'ABCDEFGKJXPL@MST']), () => E + `${1 + n(5)};${10 + n(14)}r`, () => E + 'r', () => '\x1b' + p(['7', '8', 'M', 'D', '(0', '(B'])])()
const files = []; for (let i = 0; i < 6; i++) { s = 1000 + i; let d = '\x1bc'; for (let k = 0; k < 6000; k++) d += seq(); d += '\x1b[0m\x1b(B\x1b[r\r\n'; const f = `${TMP}/s${i}.txt`; fs.writeFileSync(f, d); files.push(f) }
const big = `${TMP}/big.txt`; fs.writeFileSync(big, ('hello world, some words here\r' + '\x1b[9@\x1b[9P'.repeat(12) + '\n').repeat(60000))
const sid = async () => (await rpc('listSessions', {})).sessions?.find((x) => x.isAlive !== false)
const clean = (o) => JSON.stringify(o, (k, v) => (/pid|cwd|seq|historySeedShellPosition|time|epoch|nonce|title|startedAt/i.test(k) ? undefined : v))
async function screens(t) { const out = [], id = (await sid()).sessionId; await rpc('getSize', { sessionId: id }).then((x) => log('size', JSON.stringify(x))); for (let i = 0; i < files.length; i++) { send(t, `clear; cat ${files[i]}; printf 'END%s\\n' ${i}${i}`); let prev = '', got = null; await waitFor(async () => { const g = (await rpc('getSnapshot', { sessionId: id })).snapshot, c = clean(g); const done = c.includes(`END${i}${i}`) && c === prev; prev = c; if (done) got = g; return done }, 30000); out.push(got) } return out }
const same = (a, b) => a.every((x, i) => x && b[i] && clean(x) === clean(b[i]))
const why = (a, b) => a.map((x, i) => (!x || !b[i] ? 'missing' : [...new Set([...Object.keys(x), ...Object.keys(b[i])])].filter((k) => !/outputSequence|historySeedShellPosition/.test(k)).filter((k) => clean({ v: x[k] }) !== clean({ v: b[i][k] })).join())).join(' | ')
async function load(t) { const all = []; for (let i = 0; i < 6; i++) all.push(await load1(t, i)); log('cpu ms', all.map((x) => x?.cpu).join()); return all.map((x) => x?.cpu ?? NaN) }
async function load1(t, i) { const pid = live().pid, c = cpu(pid), w = Date.now(); send(t, `clear; cat ${big}; echo BIG$((1+1))-${i}-$KEEP`); const d = await waitFor(() => new RegExp(`BIG2-${i}`).test(JSON.stringify(cli('terminal', 'read', '--terminal', t.handle))), 120000); return d ? { cpu: cpu(pid) - c, wall: Date.now() - w } : null }
try {
  log('platform', process.platform, process.arch, os.release()); fs.rmSync(UD, { recursive: true, force: true })
  policy({}); await start(); let t = await ready()
  if (!t) { log('no terminal yet', JSON.stringify(cli('terminal', 'list')).slice(0, 300)); cli('terminal', 'create', '--worktree', 'active'); t = await ready() }
  ok('opens a terminal', !!t && !!(await say(t, 'A1')), command(live().pid).slice(0, 260))
  log('## switch absent'); const off = await screens(t); log('snapshot keys', Object.keys(off[0] ?? {}).join(), clean(off[0]).length); ok('6 screens read', off.every(Boolean)); const again = await screens(t); ok('reading twice agrees', same(off, again), why(off, again)); const l0 = await load(t)
  send(t, 'export KEEP=survivor'); await sleep(500); const m = await say(t, 'A2'), pid = live().pid
  log('## policy on, same daemon'); await quit(); ok('daemon outlives the app', alive(pid)); policy(ON); await start(); t = await ready(); ok('same daemon and shell', live().pid === pid && (await say(t, 'A3')) === m, m)
  const on = await screens(t); ok('changed to on while running: same screens', same(off, on), why(off, on)); const l1 = await load(t)
  log('## kill switch, same daemon'); await quit(); policy(KILL); await start(); t = await ready(); ok('same daemon and shell after going off', live().pid === pid && (await say(t, 'A4')) === m); const off2 = await screens(t); ok('changed back to off: same screens', same(off, off2), why(off, off2)); const l2 = await load(t)
  log('## fresh daemon, on from the start'); await quit(); await endDaemon(); policy(ON); await start(); t = await ready(); ok('new daemon', live().pid !== pid); const on2 = await screens(t); ok('on from the start: same screens', same(off, on2), why(off, on2)); const l3 = await load(t)
  log('## environment 0 beats the policy'); await quit(); await endDaemon(); await start({ ORCA_XTERM_FAST_PATH: '0' }); t = await ready(); const e0 = await screens(t); ok('env 0: same screens', same(off, e0), why(off, e0)); const l4 = await load(t)
  log('daemon CPU ms for 7 MB of insert/delete, user time on macOS: absent', JSON.stringify(l0), 'live on', JSON.stringify(l1), 'live killed', JSON.stringify(l2), 'fresh on', JSON.stringify(l3), 'env 0', JSON.stringify(l4))
  const med = (a) => [...a].sort((x, y) => x - y)[a.length >> 1], off_ = med([...l0, ...l2, ...l4]), on_ = med([...l1, ...l3])
  ok('the switch really changes the path (median CPU on < 0.8 x off; rule written beforehand)', on_ < off_ * 0.8, `on ${on_} ms, off ${off_} ms, ratio ${(on_ / off_).toFixed(2)}`)
} catch (e) { bad++; log('ERROR', e.stack) } finally { try { await quit() } catch {} try { await endDaemon() } catch {} }
for (const f of fs.readdirSync(TMP).filter((x) => x.startsWith('app-'))) { const l = fs.readFileSync(`${TMP}/${f}`, 'utf8').split('\n').filter((x) => /error|fail/i.test(x)).slice(0, 5); if (bad && mac && l.length) console.log(f, l.join('\n').slice(0, 1500)) }
fs.rmSync(TMP, { recursive: true, force: true }); log(bad ? `DONE with ${bad} failures` : 'DONE all passed'); process.exit(bad ? 1 : 0)
