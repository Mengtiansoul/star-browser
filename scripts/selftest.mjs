#!/usr/bin/env node
// ============================================================
// star-browser 自检脚本（2026-12-30 第二轮）
// 用法: node scripts/selftest.mjs [--port 9443] [--no-human]
// 流程: health → config → 打开本地测试页 → 拟人点击/打字/滚动断言
//       → 反检测探针 → 截图 → 资源列表 → 登录态导出
// 退出码 0 = 全过，1 = 有失败。
// 依赖: 只需要管家在跑（会自动触发一次懒启动）。
// ============================================================
import fs from 'node:fs';
import path from 'node:path';
import { DATA_ROOT, PORT, HEADLESS, HUMANIZE } from '../lib/config.mjs';

const argv = process.argv.slice(2);
const argOf = (name, dflt) => { const i = argv.indexOf(name); return i >= 0 && argv[i + 1] ? argv[i + 1] : dflt; };
const port = Number(argOf('--port', PORT));
const base = `http://127.0.0.1:${port}`;
const sid = 'selftest-' + Math.random().toString(36).slice(2, 8);
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? '  ' + detail : '')); };

async function rpc(op, body = {}, timeoutMs = 90000) {
  const res = await fetch(base + '/rpc', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ op, sessionId: sid, ...body }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  let j = null; try { j = await res.json(); } catch { /* ignore */ }
  return j || { ok: false, error: 'bad json HTTP ' + res.status };
}

const html = `<!doctype html><meta charset="utf-8"><title>selftest</title>
<style>body{margin:0}#q{position:absolute;left:120px;top:80px;width:420px;height:36px;font-size:18px}
#b{position:absolute;left:120px;top:160px;width:160px;height:48px}#tall{position:absolute;top:300px;width:800px;height:4000px}</style>
<body data-clicks="0" data-moves="0"><input id="q"><button id="b">click me</button><div id="tall"></div>
<script>
var d=document.body.dataset;
addEventListener('mousemove',function(e){d.moves=String((+d.moves||0)+1)});
document.getElementById('b').addEventListener('click',function(){d.clicks=String((+d.clicks||0)+1)});
document.getElementById('b').addEventListener('mousedown',function(){d.downAt=String(Math.round(performance.now()))});
document.getElementById('b').addEventListener('mouseup',function(){d.upAt=String(Math.round(performance.now()))});
</script></body>`;

async function main() {
  // 1. health
  try {
    const h = await (await fetch(base + '/health', { signal: AbortSignal.timeout(5000) })).json();
    check('health', h && h.ok === true, JSON.stringify(h));
  } catch (e) { check('health', false, String(e.message || e)); return finish(); }

  // 2. config
  const cfg = await rpc('config', {}, 10000);
  check('config', cfg.ok === true, `humanize=${cfg.humanize} proxy=${cfg.proxy || '(none)'} tz=${cfg.timezone} locale=${cfg.locale}`);
  console.log(`     host: headless=${HEADLESS} humanize=${HUMANIZE} port=${port}`);

  // 3. 本地测试页
  const tmpDir = path.join(DATA_ROOT, 'tmp');
  fs.mkdirSync(tmpDir, { recursive: true });
  const pageFile = path.join(tmpDir, 'selftest.html');
  fs.writeFileSync(pageFile, html, 'utf8');
  const url = 'file:///' + pageFile.replace(/\\/g, '/');
  const g = await rpc('goto', { url, timeout: 30000 });
  check('goto local test page', g.ok === true, g.title || g.error || '');

  // 4. 拟人点击
  const t0 = Date.now();
  const c = await rpc('click', { selector: '#b' });
  const clickMs = Date.now() - t0;
  const d1 = await rpc('eval', { expression: 'JSON.stringify(document.body.dataset)' });
  let ds = {}; try { ds = JSON.parse(d1.result || '{}'); } catch {}
  check('click registers', c.ok === true && ds.clicks === '1', `took ${clickMs}ms dataset=${JSON.stringify(ds)}`);
  if (HUMANIZE) {
    check('humanized mouse moves', Number(ds.moves) >= 3, `moves=${ds.moves}`);
    const gap = Number(ds.upAt || 0) - Number(ds.downAt || 0);
    check('humanized button hold', gap >= 30 && gap <= 500, `down→up ${gap}ms`);
  }
  check('snapshot has items', Array.isArray(c.items) ? c.items.length > 0 : true, '');

  // 5. 打字
  const t1 = Date.now();
  const ty = await rpc('type', { selector: '#q', text: 'hello selftest 你好', replace: true });
  const typeMs = Date.now() - t1;
  const v = await rpc('eval', { expression: "document.querySelector('#q').value" });
  check('type into input', ty.ok === true && v.result === 'hello selftest 你好', `value=${JSON.stringify(v.result)} took=${typeMs}ms`);

  // 6. 滚动
  const s = await rpc('scroll', { direction: 'down', amount: 600 });
  const sy = await rpc('eval', { expression: 'String(window.scrollY)' });
  check('scroll', s.ok === true && Math.abs(Number(sy.result) - 600) <= 2, `scrollY=${sy.result}`);

  // 7. 反检测探针（isolated world：只用 DOM/全局原生对象，不依赖页面自定义变量）
  const expr = `(() => {
    let leak = false;
    try { const p = new Proxy({}, { get() { leak = true; return 1; } }); console.debug(p); } catch (e) {}
    return JSON.stringify({
      webdriver: navigator.webdriver,
      headlessUA: /Headless/i.test(navigator.userAgent),
      runtimeLeak: leak,
      plugins: navigator.plugins.length,
      chrome: typeof window.chrome,
      ua: navigator.userAgent,
      tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
      lang: navigator.language,
    });
  })()`;
  const pr = await rpc('eval', { expression: expr });
  let p = {}; try { p = JSON.parse(pr.result || '{}'); } catch {}
  check('navigator.webdriver falsy', p.webdriver === false || p.webdriver === undefined, String(p.webdriver));
  check('UA not Headless', p.headlessUA === false, (p.ua || '').slice(-40));
  check('no Runtime.enable leak', p.runtimeLeak === false, String(p.runtimeLeak));
  check('plugins present', Number(p.plugins) > 0, String(p.plugins));
  console.log(`     tz=${p.tz} lang=${p.lang}`);

  // 8. 截图
  const shotName = 'selftest-' + Date.now();
  const sc = await rpc('screenshot', { name: shotName });
  check('screenshot', sc.ok === true && sc.path && fs.existsSync(sc.path), sc.path || sc.error || '');

  // 9. 资源列表
  const rs = await rpc('resources', { limit: 5 });
  check('resources op', rs.ok === true && Array.isArray(rs.items), `total=${rs.total}`);

  // 10. 登录态导出
  const es = await rpc('export_state', { filename: 'selftest-' + Date.now() + '.json' });
  check('export_state', es.ok === true && fs.existsSync(es.path), `cookies=${es.cookies} origins=${es.origins} bytes=${es.bytes}`);

  // 收尾：关掉本会话页面（释放）
  await rpc('closesession', {}, 10000).catch(() => {});
  return finish();
}

function finish() {
  const bad = results.filter((r) => !r.ok);
  console.log('\n' + (bad.length ? `❌ ${bad.length} failed / ${results.length} checks` : `✅ all ${results.length} checks passed`));
  process.exit(bad.length ? 1 : 0);
}

main().catch((e) => { console.error('selftest crashed:', e && e.stack || e); process.exit(1); });
