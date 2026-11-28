import type { Report } from './types.js';

const money = (n: number) => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]!));
const iso = (d: Date) => d.toISOString().slice(0, 10);

/** Halloween-themed, dependency-free, offline-safe static report page. */
export function renderHtml(r: Report): string {
  const maxCost = Math.max(1, ...r.subscriptions.map((s) => s.annualCost));
  const cards = r.subscriptions.map((s, i) => `
      <article class="card" style="--delay:${i * 60}ms">
        <div class="fangs">🦇</div>
        <h3>${esc(s.merchant)}</h3>
        <div class="cadence">${esc(s.cadence.label)} · every ${s.cadence.medianIntervalDays}d</div>
        <div class="cost">${money(s.annualCost)}<small>/yr</small></div>
        <div class="meter"><div class="fill" style="width:${Math.max(4, (s.annualCost / maxCost) * 100)}%"></div></div>
        <div class="conf">confidence ${(s.score * 100).toFixed(0)}% · §3</div>
      </article>`).join('');

  const flags = [
    ...r.hikes.map((h) => `<li class="flag hike">📈 <b>${esc(h.merchant)}</b> crept up ${money(h.delta)} (+${h.percent}%) — §6</li>`),
    ...r.duplicates.map((d) => `<li class="flag dup">👯 <b>${esc(d.merchant)}</b> billed twice — ${money(d.combinedAnnualCost)}/yr — §5</li>`),
    ...r.trials.map((t) => `<li class="flag trial">⏳ <b>${esc(t.merchant)}</b> ${t.status === 'already-converted' ? 'already converted' : `converts in ${t.daysUntil}d`} on ${iso(t.estimatedConversion)} — §7</li>`),
  ].join('');

  const checklist = r.actions.map((a, i) => `
      <li><span class="num">${i + 1}</span><div><b>${esc(a.merchant)}</b><p>${esc(a.reason)}</p><small>${esc(a.nextStep)} · ${esc(a.rule)}</small></div></li>`).join('');

  const verdictNumber = Math.round(r.annualLeak).toLocaleString('en-US');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>SubLeak — Annual Leak Report</title>
<style>
  :root { --bg:#120a1c; --panel:#1c1030; --ink:#f6e9ff; --dim:#b39ac9; --pumpkin:#ff7518; --blood:#c8203f; --mist:#7b4fa8; }
  * { box-sizing:border-box; }
  body { margin:0; min-height:100vh; background:
      radial-gradient(900px 500px at 12% -10%, #5a1b6b 0%, transparent 60%),
      radial-gradient(700px 400px at 90% 0%, #7a2408 0%, transparent 55%),
      var(--bg); color:var(--ink);
      font:15px/1.6 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif; }
  body::before { content:""; position:fixed; inset:0; pointer-events:none; opacity:.12;
      background-image:repeating-linear-gradient(45deg,transparent 0 9px,#fff 9px 10px); }
  .wrap { max-width:1040px; margin:0 auto; padding:48px 22px 90px; position:relative; z-index:1; }
  .sky { position:absolute; top:18px; right:6%; font-size:46px; letter-spacing:-12px; opacity:.55; filter:drop-shadow(0 0 8px #ff7518); }
  header { text-align:center; margin-bottom:40px; }
  .brand { font-size:13px; letter-spacing:.42em; text-transform:uppercase; color:var(--pumpkin); margin-bottom:12px; }
  h1 { margin:0; font-size:clamp(38px,7vw,78px); line-height:.97; letter-spacing:-3px;
      text-shadow:0 0 28px #c8203f88, 3px 3px 0 #4a0d2e; }
  h1 .drip { color:var(--blood); display:inline-block; animation:drip 4s ease-in-out infinite; }
  @keyframes drip { 0%,100%{transform:translateY(0)} 50%{transform:translateY(5px)} }
  .verdict { margin:22px auto 8px; max-width:780px; font-size:clamp(17px,2.4vw,23px); color:#ffd8ad; }
  .verdict b { color:var(--pumpkin); font-size:1.3em; text-shadow:0 0 14px #ff751888; }
  .meta { color:var(--dim); font-size:12px; letter-spacing:.08em; }
  .cobweb { position:absolute; top:0; left:0; width:180px; height:180px; opacity:.16; pointer-events:none;
      background:repeating-radial-gradient(circle at 0 0, transparent 0 17px, #fff 17px 18px); }
  section { margin-top:44px; }
  h2 { font-size:13px; letter-spacing:.32em; text-transform:uppercase; color:var(--pumpkin);
      border-bottom:1px solid #6b3b8a88; padding-bottom:10px; margin-bottom:20px; }
  .cards { display:grid; grid-template-columns:repeat(auto-fill,minmax(215px,1fr)); gap:16px; }
  .card { background:linear-gradient(160deg,#2a1642,#170d25); border:1px solid #703f9a55;
      border-radius:14px; padding:20px 18px 16px; position:relative; overflow:hidden;
      box-shadow:0 12px 30px #0007; animation:rise .5s backwards; animation-delay:var(--delay); }
  @keyframes rise { from{opacity:0;transform:translateY(14px)} to{opacity:1;transform:none} }
  .card::after { content:""; position:absolute; inset:0; border-radius:14px; pointer-events:none;
      box-shadow:inset 0 0 40px #c8203f18; }
  .fangs { position:absolute; top:8px; right:14px; font-size:22px; opacity:.75; }
  .card h3 { margin:0 0 4px; font-size:17px; padding-right:26px; }
  .cadence { color:var(--dim); font-size:12px; text-transform:capitalize; }
  .cost { font-size:30px; font-weight:800; color:var(--pumpkin); margin:14px 0 8px; }
  .cost small { font-size:12px; color:var(--dim); font-weight:500; }
  .meter { height:7px; border-radius:9px; background:#0d0616; overflow:hidden; }
  .fill { height:100%; background:linear-gradient(90deg,var(--blood),var(--pumpkin)); box-shadow:0 0 12px var(--pumpkin); }
  .conf { font-size:11px; color:#8e74a8; margin-top:8px; }
  .flags { list-style:none; padding:0; margin:0; display:grid; gap:10px; }
  .flag { background:#26123988; border-left:3px solid var(--blood); padding:11px 15px; border-radius:0 8px 8px 0; }
  .flag.dup { border-color:var(--mist); } .flag.trial { border-color:var(--pumpkin); }
  ol.check { list-style:none; padding:0; counter-reset:none; display:grid; gap:12px; }
  ol.check li { display:flex; gap:14px; background:#1c1030aa; border:1px solid #64398a55;
      border-radius:10px; padding:14px 16px; }
  ol.check .num { flex:0 0 30px; height:30px; border-radius:50%; display:grid; place-items:center;
      background:var(--blood); font-weight:800; font-size:13px; }
  ol.check p { margin:3px 0; color:#e7cff5; }
  ol.check small { color:var(--dim); }
  footer { margin-top:60px; text-align:center; color:#7d6494; font-size:12px; border-top:1px solid #4a2b6644; padding-top:20px; }
  .pumpkin { display:inline-block; animation:bob 3s ease-in-out infinite; }
  @keyframes bob { 50%{transform:rotate(8deg)} }
  @media (prefers-reduced-motion:reduce) { *{animation:none!important} }
</style>
</head>
<body>
<div class="wrap">
  <div class="cobweb"></div>
  <div class="sky">🦇🦇🦇</div>
  <header>
    <div class="brand">Track · Subscription Vampire Detector</div>
    <h1>Sub<span class="drip">Leak</span></h1>
    <p class="verdict">${r.annualLeak > 0
      ? `You're on track to silently lose <b>$${verdictNumber}</b> this year — ${Math.min(r.actions.filter((a) => a.kind !== 'subscription').length, 3)} charges to kill first.`
      : 'No leaks detected. <b>The vampires are starving.</b>'}</p>
    <div class="meta">ANNUAL LEAK REPORT · AS OF ${iso(r.asOf)} · ${r.subscriptions.length} SUBSCRIPTIONS · ${r.parsed.totalRows} ROWS</div>
  </header>

  <section>
    <h2>The Bloodsuckers <span class="pumpkin">🎃</span></h2>
    <div class="cards">${cards || '<p>No recurring charges found. The night is clean.</p>'}</div>
  </section>

  ${flags ? `<section><h2>Suspicious Activity</h2><ul class="flags">${flags}</ul></section>` : ''}

  <section>
    <h2>Cancellation Checklist</h2>
    <ol class="check">${checklist || '<li><div><b>Nothing to cancel.</b><p>Stay vigilant, dear mortal.</p></div></li>'}</ol>
  </section>

  <footer>🦇 SubLeak · sandbox data only · no credentials, no transfers, no financial advice · every flag traceable to SPEC.md</footer>
</div>
</body>
</html>
`;
}
