import { describe, expect, it } from 'vitest';
import {
  accentFromPixels, chooseAccent, contrastRatio, extractPageMeta, githubFileToRaw, headerColors, imageSize, isBadge, isDeniedHost, isMakerHosted, mediaCredit,
  mediaUrlRefusal, parseCssColor, parseRobots, readmeForDisplay, readmeImages, readmeTagline, robotsAllows, robotsFromResponse, sanitizeSvg, sniffImage, svgPalette,
} from './media';

const enc = (s: string) => new TextEncoder().encode(s);

describe('host rules', () => {
  it('refuses the hub\'s mirrors and pages, denied hosts, credentials and non-http schemes; allows maker hosts', () => {
    expect(mediaUrlRefusal('https://thefirmwarehub.com/fw/cards/felucca.webp')).toMatch(/catalog\.json only/);
    expect(mediaUrlRefusal('https://thefirmwarehub.com/src/x.tar.gz')).toMatch(/catalog\.json only/);
    expect(mediaUrlRefusal('https://thefirmwarehub.com/img/w0/zp12.webp')).toMatch(/catalog\.json only/);
    expect(mediaUrlRefusal('https://www.baudgirl.com/logo.png')).toMatch(/robots\.txt/);
    expect(isDeniedHost('https://baudgirl.com/fm1')).toBe(true);
    expect(mediaUrlRefusal('https://user:pw@example.com/a.png')).toMatch(/credentials/);
    expect(mediaUrlRefusal('ftp://example.com/a.png')).toMatch(/scheme/);
    expect(mediaUrlRefusal('javascript:alert(1)')).not.toBeNull();
    expect(mediaUrlRefusal('https://raw.githubusercontent.com/hugelton/Felucca/HEAD/card.png')).toBeNull();
  });

  it('knows which hosts are the maker\'s own', () => {
    const m = { owner: 'illuminus5', repo: 'illuminus5/skiff', siteHosts: ['skiff.example'] };
    expect(isMakerHosted('https://raw.githubusercontent.com/illuminus5/skiff/HEAD/a.png', m)).toBe(true);
    expect(isMakerHosted('https://raw.githubusercontent.com/someoneelse/x/HEAD/a.png', m)).toBe(false);
    expect(isMakerHosted('https://github.com/user-attachments/assets/1234', m)).toBe(true);
    expect(isMakerHosted('https://illuminus5.github.io/skiff/logo.svg', m)).toBe(true);
    expect(isMakerHosted('https://cdn.skiff.example/hero.jpg', m)).toBe(true);
    expect(isMakerHosted('https://i.imgur.com/a.png', m)).toBe(false);
    expect(githubFileToRaw('https://github.com/a/b/blob/main/docs/x.png?raw=true')).toBe('https://raw.githubusercontent.com/a/b/main/docs/x.png');
    expect(isBadge('https://img.shields.io/badge/licence-GPL-blue')).toBe(true);
    expect(isBadge('https://github.com/a/b/actions/workflows/ci.yml/badge.svg')).toBe(true);
    expect(isBadge('https://raw.githubusercontent.com/a/b/HEAD/shot.png', 'Screenshot')).toBe(false);
    expect(mediaCredit('Hügelton Instruments', 'https://github.com/hugelton/Felucca')).toBe('© Hügelton Instruments · github.com');
  });
});

describe('robots.txt (RFC 9309)', () => {
  const gh = parseRobots([
    'User-agent: ClaudeBot', 'User-agent: GPTBot', 'Crawl-delay: 1', 'Disallow: /', '',
    'User-agent: *', 'Allow: /*?tab=achievements&achievement=*', 'Disallow: /*/raw/', 'Disallow: /*/tree/', 'Disallow: /search$', 'Disallow: /*.atom$', '# comment', 'Content-Signal: ai-train=no',
  ].join('\n'));
  it('uses the * group for FM1box, longest match, $ anchors and wildcards', () => {
    expect(robotsAllows(gh, 'FM1box', '/hugelton/Felucca').allowed).toBe(true);
    expect(robotsAllows(gh, 'FM1box', '/hugelton/Felucca/raw/main/a.png')).toMatchObject({ allowed: false, rule: 'Disallow: /*/raw/' });
    expect(robotsAllows(gh, 'FM1box', '/search').allowed).toBe(false);
    expect(robotsAllows(gh, 'FM1box', '/search?q=x').allowed).toBe(true);
    expect(robotsAllows(gh, 'FM1box', '/a/b/releases.atom').allowed).toBe(false);
    expect(robotsAllows(gh, 'ClaudeBot', '/hugelton/Felucca')).toMatchObject({ allowed: false, crawlDelay: 1 });
    expect(gh.contentSignal).toBe('ai-train=no');
  });
  it('a group naming the product token wins; Allow wins a tie; empty Disallow allows', () => {
    const r = parseRobots('User-agent: *\nDisallow: /\n\nUser-agent: fm1box\nDisallow: /p\nAllow: /p\nCrawl-delay: 3\n\nUser-agent: other\nDisallow:\n');
    expect(robotsAllows(r, 'FM1box', '/p/x')).toMatchObject({ allowed: true, crawlDelay: 3 });
    expect(robotsAllows(r, 'Somebot', '/anything').allowed).toBe(false);
    expect(robotsAllows(r, 'other', '/anything').allowed).toBe(true);
  });
  it('maps answers: 4xx and non-text 200 = no restrictions, 5xx / no answer = unreachable', () => {
    expect(robotsFromResponse(404, enc('Not found'))).toEqual({ groups: [], contentSignal: null });
    expect(robotsFromResponse(403, null)).toEqual({ groups: [], contentSignal: null });
    expect(robotsFromResponse(200, new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 13, 1, 2, 3]))).toEqual({ groups: [], contentSignal: null });
    expect(robotsFromResponse(200, enc('<!DOCTYPE html><title>404</title>'))).toEqual({ groups: [], contentSignal: null });
    expect(robotsFromResponse(503, null)).toBe('unreachable');
    expect(robotsFromResponse(null, null)).toBe('unreachable');
    const ok = robotsFromResponse(200, enc('User-agent: *\nDisallow: /private/'));
    expect(ok !== 'unreachable' && robotsAllows(ok, 'FM1box', '/private/a.png').allowed).toBe(false);
  });
});

describe('content sniffing and sizes', () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 2, 0, 0, 0, 1, 0, 8, 6, 0, 0, 0]);
  it('recognises images by bytes only', () => {
    expect(sniffImage(png)).toBe('png');
    expect(imageSize(png, 'png')).toEqual({ width: 512, height: 256 });
    expect(sniffImage(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('jpeg');
    const gif = enc('GIF89a\x10\x00\x08\x00');
    expect(sniffImage(gif)).toBe('gif');
    expect(imageSize(gif, 'gif')).toEqual({ width: 16, height: 8 });
    expect(sniffImage(enc('RIFF\0\0\0\0WEBPVP8 '))).toBe('webp');
    expect(sniffImage(enc('<?xml version="1.0"?>\n<!-- logo -->\n<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBe('svg');
    expect(sniffImage(enc('<!DOCTYPE html><html><svg></svg></html>'))).toBeNull();
    expect(sniffImage(enc('GIF87 not really'))).toBeNull();
    expect(sniffImage(enc('%PDF-1.7'))).toBeNull();
    expect(sniffImage(new Uint8Array([0x4d, 0x5a, 0x90, 0]))).toBeNull(); // an executable named .png
  });
  it('reads a JPEG size from its SOF marker', () => {
    const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 17, 8, 0, 120, 0, 200, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(imageSize(jpg, 'jpeg')).toEqual({ width: 200, height: 120 });
  });
});

describe('SVG sanitizing', () => {
  it('keeps static shapes and gradients, removes scripts, handlers, links, foreignObject, external references and entities', () => {
    const dirty = `<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY lol "lol">]>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10" onload="alert(1)">
  <script>alert(1)</script><style>@import url(https://evil.example/x.css); rect{fill:url(https://evil.example/a)}</style>
  <defs><linearGradient id="g"><stop offset="0" stop-color="#ff6600"/></linearGradient></defs>
  <rect width="10" height="10" fill="url(#g)" style="fill:url(https://evil.example/p)"/>
  <circle r="3" fill="#123456" onclick="steal()"/>
  <a href="javascript:alert(1)"><path d="M0 0L1 1"/></a>
  <foreignObject><iframe src="https://evil.example"/></foreignObject>
  <image href="https://evil.example/track.png"/>
  <use href="#g"/><use href="https://evil.example/s.svg#x"/>
  <text x="1">FM &lol; <tspan>1</tspan></text>
  <animate attributeName="fill" to="red"/>
</svg>`;
    const clean = sanitizeSvg(dirty)!;
    expect(clean).toMatch(/^<svg /);
    expect(clean).toContain('viewBox="0 0 10 10"');
    expect(clean).toContain('<linearGradient id="g">');
    expect(clean).toContain('fill="url(#g)"');
    expect(clean).toContain('<circle r="3" fill="#123456"/>');
    expect(clean).toContain('<use href="#g"/>');
    for (const bad of ['script', 'onload', 'onclick', 'evil.example', 'javascript', 'foreignObject', 'iframe', '<image', '<style', '<a ', 'animate', 'ENTITY', '&lol;']) expect(clean).not.toContain(bad);
    expect(clean).toContain('&amp;lol;');
  });
  it('refuses input without an svg root and oversized input', () => {
    expect(sanitizeSvg('<html><script>x</script></html>')).toBeNull();
    expect(sanitizeSvg('<svg' + ' '.repeat(600_000) + '/>')).toBeNull();
    expect(sanitizeSvg('<svg><path d="M0 0" style="fill:red;behavior:url(x.htc)"/></svg>')).toBe('<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0"></path></svg>'.replace('></path>', '/>'));
  });
  it('reads a static logo\'s palette', () => {
    expect(svgPalette('<svg><path fill="#FF6600"/><path fill="#ff6600"/><rect stroke="#000"/></svg>')[0]).toBe('#ff6600');
  });
});

describe('maker pages and READMEs', () => {
  it('reads og:image, logos, theme colour and description from a page (relative URLs resolved, scripts ignored)', () => {
    const html = `<html><head><base href="/skiff/"><meta property="og:image" content="img/hero.jpg"><meta name="theme-color" content="#1e88e5">
      <meta name="description" content="A  tiny   sampler for the FM-1."><meta property="og:site_name" content="Skiff">
      <link rel="icon" href="favicon.ico"><link rel="icon" type="image/svg+xml" href="logo.svg"><link rel="apple-touch-icon" sizes="180x180" href="touch.png">
      <script>document.write('<img class="logo" src="evil.png">')</script></head><body><img class="site-logo" src="/skiff/brand.png" alt=""></body></html>`;
    const m = extractPageMeta(html, 'https://illuminus5.github.io/skiff/');
    expect(m.ogImage).toBe('https://illuminus5.github.io/skiff/img/hero.jpg');
    expect(m.logos).toEqual(['https://illuminus5.github.io/skiff/brand.png', 'https://illuminus5.github.io/skiff/logo.svg', 'https://illuminus5.github.io/skiff/touch.png']);
    expect(m.themeColor).toBe('#1e88e5');
    expect(m.description).toBe('A tiny sampler for the FM-1.');
    expect(m.siteName).toBe('Skiff');
  });
  it('lists README pictures, flags badges and logos, and resolves relative paths against the raw file', () => {
    const md = `<p align="center"><img src="docs/logo.svg" alt="Skiff logo" width="200"></p>\n\n[![CI](https://github.com/a/b/actions/workflows/ci.yml/badge.svg)](x)\n![Licence](https://img.shields.io/badge/licence-GPL-blue)\n\nSkiff is a **tiny** sampler for the [FM-1](https://m-vave.com).\n\n![Screen](./docs/screen.png "the screen")\n\n\`\`\`\n![not an image](code.png)\n\`\`\`\n![blob](https://github.com/a/b/blob/main/x.png)`;
    const imgs = readmeImages(md, 'https://raw.githubusercontent.com/a/b/HEAD/');
    expect(imgs.map((i) => [i.url, i.logo, i.badge])).toEqual([
      ['https://raw.githubusercontent.com/a/b/HEAD/docs/screen.png', false, false],
      ['https://raw.githubusercontent.com/a/b/main/x.png', false, false],
      ['https://github.com/a/b/actions/workflows/ci.yml/badge.svg', false, true],
      ['https://img.shields.io/badge/licence-GPL-blue', false, true],
      ['https://raw.githubusercontent.com/a/b/HEAD/docs/logo.svg', true, false],
    ].sort((x, y) => imgs.findIndex((i) => i.url === x[0]) - imgs.findIndex((i) => i.url === y[0])));
    expect(imgs.find((i) => i.logo)?.ref).toBe('docs/logo.svg');
    const display = readmeForDisplay(md);
    expect(display).toContain('![Skiff logo](docs/logo.svg)');
    expect(display).not.toMatch(/<p|<img|shields\.io|badge\.svg/);
    expect(display).toContain('![not an image](code.png)'); // code stays code
    expect(readmeTagline(md)).toBe('Skiff is a tiny sampler for the FM-1.');
    expect(readmeTagline('# Title\n\n> A drum machine you can hold in one hand and play.\n')).toBe('A drum machine you can hold in one hand and play.');
  });
});

describe('accent colour', () => {
  const pixels = (spec: Array<[number, [number, number, number, number]]>) => {
    const out: number[] = [];
    for (const [n, c] of spec) for (let i = 0; i < n; i++) out.push(...c);
    return out;
  };
  it('picks the brand colour of a logo over its white / black / grey background and ignores transparency', () => {
    const logo = pixels([[6000, [255, 255, 255, 255]], [2000, [20, 20, 20, 255]], [1500, [128, 128, 128, 255]], [900, [230, 80, 20, 255]], [100, [40, 90, 200, 255]], [5000, [0, 200, 0, 0]]]);
    const accent = accentFromPixels(logo)!;
    const [r, g, b] = parseCssColor(accent)!;
    expect(r).toBeGreaterThan(200); expect(g).toBeLessThan(110); expect(b).toBeLessThan(60);
    expect(accentFromPixels(pixels([[100, [255, 255, 255, 255]], [100, [128, 128, 128, 255]]]))).toBeNull();
    expect(accentFromPixels(pixels([[100, [255, 0, 0, 0]]]))).toBeNull();
  });
  it('makes the header readable (WCAG AA 4.5:1) by adjusting the accent, and prefers a coloured theme-color', () => {
    for (const c of ['#ffeb3b', '#e65014', '#1e88e5', '#00ff00', '#222222', '#f0f0f0']) {
      const h = headerColors(c);
      expect(contrastRatio(parseCssColor(h.background)!, parseCssColor(h.text)!)).toBeGreaterThanOrEqual(4.5);
    }
    expect(headerColors('#1a237e')).toMatchObject({ background: '#1a237e', text: '#ffffff', adjusted: false });
    expect(chooseAccent('#ff6600', '#123456')).toBe('#ff6600');
    expect(chooseAccent('#ffffff', '#123456')).toBe('#123456');
    expect(chooseAccent('not a colour', null)).toBeNull();
  });
});
