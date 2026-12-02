// Temporary public-origin diagnostics, excluded from navigation and indexing. Remove after the mobile investigation.
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
if (process.env.VERCEL_ENV === 'production') {
  const home = readFileSync('dist/index.html', 'utf8');
  const tag = /<script async src="https:\/\/www\.googletagmanager\.com\/gtag\/js\?id=G-BT3BZQBFS5"><\/script>/;
  const video = /<video class="ambient hero__video"[\s\S]*?<\/video>/;
  if (!tag.test(home) || !video.test(home)) throw new Error('Performance diagnostic source did not match the live layout');
  const paintLayer = `<style>@media(max-width:700px){.js:not(.has-first-paint) .hero__media video.hero__video,.js:not(.has-first-paint) .page-hero__media video.hero__video{display:none}}</style>
<script>(function(){function ready(){document.documentElement.classList.add('has-first-paint')}if(performance.getEntriesByType('paint').some(e=>e.name==='first-contentful-paint'))ready();else if(window.PerformanceObserver&&PerformanceObserver.supportedEntryTypes.includes('paint')){const o=new PerformanceObserver(l=>{if(l.getEntries().some(e=>e.name==='first-contentful-paint')){o.disconnect();ready()}});o.observe({type:'paint',buffered:true})}else requestAnimationFrame(()=>requestAnimationFrame(ready))})();</script>`;
  const sourceLate = `<script>(function(){function ready(){document.querySelectorAll('.hero__video').forEach(v=>{v.querySelectorAll('source[data-src]').forEach(s=>{s.src=s.dataset.src});v.load()})}if(performance.getEntriesByType('paint').some(e=>e.name==='first-contentful-paint'))ready();else if(window.PerformanceObserver&&PerformanceObserver.supportedEntryTypes.includes('paint')){const o=new PerformanceObserver(l=>{if(l.getEntries().some(e=>e.name==='first-contentful-paint')){o.disconnect();ready()}});o.observe({type:'paint',buffered:true})}else requestAnimationFrame(()=>requestAnimationFrame(ready))})();</script>`;
  const afterFrame = home.replace(video, v => '<script type="application/json" data-ambient-template>' + JSON.stringify(v).replaceAll('<', String.fromCharCode(92) + 'u003c') + '</script>').replace(/src="\/assets\/site\.js\?v=[^"]+"/, 'src="/_performance/site-after-frame.js"');
  const gaPair = /<script async src="https:\/\/www\.googletagmanager\.com\/gtag\/js\?id=G-BT3BZQBFS5"><\/script>\s*<script>[\s\S]*?<\/script>/;
  const boot = readFileSync('static/_performance/partytown/snippet.txt', 'utf8');
  const workerTag = '<script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments)}</script><script>' + boot + '</script><script type="text/partytown" src="https://www.googletagmanager.com/gtag/js?id=G-BT3BZQBFS5"></script><script type="text/partytown">window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments)}gtag("js",new Date());gtag("config","G-BT3BZQBFS5");</script>';
  if (!gaPair.test(home)) throw new Error('Original analytics pair did not match');
  const workerPage = home.replace(gaPair, workerTag);
  const dir = 'dist/_performance'; mkdirSync(dir, { recursive: true });
  for (const [name, html] of [['after-frame', afterFrame], ['worker-ga', workerPage], ['control', home], ['without-google-library', home.replace(tag, '')], ['poster-layer-only', home.replace(video, '')], ['paint-layer', home.replace('</head>', paintLayer + '</head>')], ['source-late', home.replace(video, v => v.replace(/<source src=/g, '<source data-src=')).replace('</head>', sourceLate + '</head>')], ['template-late', home.replace(video, v => '<template data-ambient-template>' + v + '</template>').replace(/src="\/assets\/site\.js\?v=[^"]+"/, 'src="/_performance/site-template.js"')]]) {
    writeFileSync(`${dir}/${name}.html`, html.replace('</head>', '<meta name="robots" content="noindex,nofollow">\n</head>'));
  }
  console.log('Prepared eight temporary, noindex public-origin diagnostics; root page unchanged.');
}
