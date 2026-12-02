// Temporary public-origin diagnostics, excluded from navigation and indexing. Remove after the mobile investigation.
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
if (process.env.VERCEL_ENV === 'production') {
  const home = readFileSync('dist/index.html', 'utf8');
  const tag = /<script async src="https:\/\/www\.googletagmanager\.com\/gtag\/js\?id=G-BT3BZQBFS5"><\/script>/;
  const video = /<video class="ambient hero__video"[\s\S]*?<\/video>/;
  if (!tag.test(home) || !video.test(home)) throw new Error('Performance diagnostic source did not match the live layout');
  const dir = 'dist/_performance'; mkdirSync(dir, { recursive: true });
  for (const [name, html] of [['control', home], ['without-google-library', home.replace(tag, '')], ['poster-layer-only', home.replace(video, '')]]) {
    writeFileSync(`${dir}/${name}.html`, html.replace('</head>', '<meta name="robots" content="noindex,nofollow">\n</head>'));
  }
  console.log('Prepared three temporary, noindex public-origin diagnostics; root page unchanged.');
}
