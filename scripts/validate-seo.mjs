import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const CAM_DIR = path.join(ROOT_DIR, 'cam-nang');
const WIKI_DIR = path.join(ROOT_DIR, 'wiki-meo');

const decode = (s) =>
    (s || '')
        .replace(/&amp;/g, '&')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>');

const WIKI_AD_PATTERNS = [
    { re: /\barticle-cta\b/i, label: 'promotional .article-cta block' },
    { re: /\bbtn-facebook\b|\bbtn-zalo\b/i, label: 'promotional Facebook/Zalo CTA button' },
    { re: /m\.me\/NhaTroMeo3T/i, label: 'Facebook Messenger sales link' },
    { re: /zalo\.me\/0949527629/i, label: 'Zalo booking link' },
    { re: /88k\/ngày|120k\/ngày|152k\/ngày/i, label: 'boarding price promotion' }
];

function listSectionFiles(dir) {
    if (!fs.existsSync(dir)) return [];
    return fs
        .readdirSync(dir)
        .filter((f) => f.endsWith('.html') && f !== 'index.html' && !f.startsWith('_'))
        .sort();
}

function main() {
    const errors = [];
    const warnings = [];

    const camFiles = listSectionFiles(CAM_DIR);
    const camSlugs = new Set(camFiles.map((f) => f.replace(/\.html$/, '')));
    const camInbound = Object.fromEntries([...camSlugs].map((s) => [s, new Set()]));

    const wikiFiles = listSectionFiles(WIKI_DIR);
    const wikiSlugs = new Set(wikiFiles.map((f) => f.replace(/\.html$/, '')));
    const wikiInbound = Object.fromEntries([...wikiSlugs].map((s) => [s, new Set()]));

    const NAV_LINKS = new Set([
        '..',
        '../',
        './',
        'goc-anh-thuc-te/',
        '../goc-anh-thuc-te/',
        'cam-nang/',
        '../cam-nang/',
        'wiki-meo/',
        '../wiki-meo/'
    ]);

    function checkLinks(html, sourceLabel, currentSection) {
        const re = /<a\b[^>]*\bhref\s*=\s*"([^"]+)"/gi;
        let m;
        while ((m = re.exec(html)) !== null) {
            const href = m[1];
            if (
                href.startsWith('http') ||
                href.startsWith('tel:') ||
                href.startsWith('#') ||
                href.startsWith('mailto:')
            ) {
                continue;
            }
            if (href.includes('.html')) {
                errors.push(`${sourceLabel}: .html link found -> ${href}`);
            }
            if (href.includes('_template')) {
                errors.push(`${sourceLabel}: links to _template -> ${href}`);
            }
            const clean = href.split('#')[0].split('?')[0];
            if (!clean) continue;
            if (NAV_LINKS.has(clean)) continue;

            if (clean.startsWith('cam-nang/') || clean.startsWith('../cam-nang/')) {
                const slug = clean.replace(/^(\.\.\/)?cam-nang\//, '').replace(/\/$/, '');
                if (camSlugs.has(slug)) {
                    camInbound[slug].add(sourceLabel);
                } else {
                    errors.push(`${sourceLabel}: unrecognized cam-nang link -> ${href}`);
                }
                continue;
            }

            if (clean.startsWith('wiki-meo/') || clean.startsWith('../wiki-meo/')) {
                const slug = clean.replace(/^(\.\.\/)?wiki-meo\//, '').replace(/\/$/, '');
                if (wikiSlugs.has(slug)) {
                    wikiInbound[slug].add(sourceLabel);
                } else {
                    errors.push(`${sourceLabel}: unrecognized wiki-meo link -> ${href}`);
                }
                continue;
            }

            const bareSlug = clean.replace(/\/$/, '');
            if (currentSection === 'cam-nang' && camSlugs.has(bareSlug)) {
                camInbound[bareSlug].add(sourceLabel);
            } else if (currentSection === 'wiki-meo' && wikiSlugs.has(bareSlug)) {
                wikiInbound[bareSlug].add(sourceLabel);
            } else {
                errors.push(`${sourceLabel}: unrecognized internal link -> ${href}`);
            }
        }
    }

    const indexHtml = fs.readFileSync(path.join(ROOT_DIR, 'index.html'), 'utf8');
    const camHubHtml = fs.readFileSync(path.join(CAM_DIR, 'index.html'), 'utf8');
    checkLinks(indexHtml, 'index.html', 'root');
    checkLinks(camHubHtml, 'cam-nang/index.html', 'cam-nang');

    const wikiHubPath = path.join(WIKI_DIR, 'index.html');
    const wikiHubHtml = fs.existsSync(wikiHubPath) ? fs.readFileSync(wikiHubPath, 'utf8') : '';
    if (wikiHubHtml) {
        checkLinks(wikiHubHtml, 'wiki-meo/index.html', 'wiki-meo');
        for (const rule of WIKI_AD_PATTERNS) {
            if (rule.re.test(wikiHubHtml)) {
                errors.push(`wiki-meo/index.html: violates Wiki ad-free policy (${rule.label})`);
            }
        }
    }

    const sitemapXml = fs.readFileSync(path.join(ROOT_DIR, 'sitemap.xml'), 'utf8');
    if (sitemapXml.includes('_template')) {
        errors.push('sitemap.xml includes _template');
    }
    if (wikiHubHtml && !sitemapXml.includes('<loc>https://nhatromeo3t.com/wiki-meo/</loc>')) {
        errors.push('wiki-meo/: hub missing from sitemap.xml');
    }

    function validateSectionPages({ dir, section, files, hubHtml, requireFaq, enforceAdFree }) {
        for (const file of files) {
            const slug = file.replace(/\.html$/, '');
            const label = `${section}/${slug}`;
            const html = fs.readFileSync(path.join(dir, file), 'utf8');
            checkLinks(html, `${section}/${file}`, section);

            if (/<meta\b[^>]*name\s*=\s*"robots"[^>]*noindex/i.test(html)) {
                errors.push(`${label}: has noindex robots meta`);
            }

            if (enforceAdFree) {
                for (const rule of WIKI_AD_PATTERNS) {
                    if (rule.re.test(html)) {
                        errors.push(`${label}: violates Wiki ad-free policy (${rule.label})`);
                    }
                }
            }

            const title = decode((html.match(/<title>([\s\S]*?)<\/title>/i) || [])[1] || '').trim();
            const desc = decode(
                (html.match(/<meta\s+name="description"\s+content="([^"]*)"/i) || [])[1] || ''
            ).trim();
            const canon = (html.match(/<link\s+rel="canonical"\s+href="([^"]*)"/i) || [])[1] || '';
            const ogUrl = (html.match(/<meta\s+property="og:url"\s+content="([^"]*)"/i) || [])[1] || '';
            const ogImg = (html.match(/<meta\s+property="og:image"\s+content="([^"]*)"/i) || [])[1] || '';
            const h1s = [...html.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi)].map((x) =>
                decode(x[1].replace(/<[^>]+>/g, '').trim())
            );

            const expectedCanon = `https://nhatromeo3t.com/${section}/${slug}`;
            if (h1s.length !== 1) errors.push(`${label}: expected 1 <h1>, found ${h1s.length}`);
            if (!title) errors.push(`${label}: missing <title>`);
            else if (title.length > 65) warnings.push(`${label}: <title> is ${title.length} chars (>65)`);
            if (!desc) errors.push(`${label}: missing meta description`);
            else if (desc.length > 160) warnings.push(`${label}: meta description is ${desc.length} chars (>160)`);
            if (canon !== expectedCanon) errors.push(`${label}: canonical "${canon}" != "${expectedCanon}"`);
            if (ogUrl !== expectedCanon) errors.push(`${label}: og:url "${ogUrl}" != "${expectedCanon}"`);
            if (!ogImg.startsWith('https://nhatromeo3t.com/images/')) {
                errors.push(`${label}: invalid og:image "${ogImg}"`);
            }

            const ldBlocks = [...html.matchAll(/<script\s+type="application\/ld\+json">([\s\S]*?)<\/script>/gi)];
            if (ldBlocks.length === 0) {
                errors.push(`${label}: missing JSON-LD structured data`);
            }
            let foundArticle = false;
            let foundBreadcrumb = false;
            let foundFaq = false;
            for (const b of ldBlocks) {
                try {
                    const parsed = JSON.parse(b[1]);
                    const nodes = Array.isArray(parsed['@graph']) ? parsed['@graph'] : [parsed];
                    for (const node of nodes) {
                        if (node['@type'] === 'Article' || node['@type'] === 'BlogPosting') {
                            foundArticle = true;
                            if (node.mainEntityOfPage !== expectedCanon) {
                                errors.push(`${label}: JSON-LD mainEntityOfPage mismatch`);
                            }
                            if (h1s[0] && node.headline !== h1s[0]) {
                                errors.push(`${label}: JSON-LD headline != <h1>`);
                            }
                        }
                        if (node['@type'] === 'BreadcrumbList') {
                            foundBreadcrumb = true;
                        }
                        if (node['@type'] === 'FAQPage') {
                            foundFaq = true;
                        }
                    }
                } catch (err) {
                    errors.push(`${label}: JSON-LD parse error: ${err.message}`);
                }
            }
            if (!foundArticle) errors.push(`${label}: missing Article schema`);
            if (!foundBreadcrumb) errors.push(`${label}: missing BreadcrumbList schema`);
            if (requireFaq && !foundFaq) warnings.push(`${label}: missing FAQPage schema`);

            const imgs = [...html.matchAll(/<img\b[^>]*>/gi)];
            for (const im of imgs) {
                const src = (im[0].match(/\bsrc="([^"]+)"/) || [])[1] || '';
                const alt = (im[0].match(/\balt="([^"]*)"/) || [])[1] || '';
                if (!alt.trim()) errors.push(`${label}: empty alt on ${src}`);
                if (!src.startsWith('http')) {
                    const resolved = path.resolve(dir, src);
                    if (!fs.existsSync(resolved)) {
                        errors.push(`${label}: image file missing on disk -> ${src}`);
                    }
                }
            }

            const tocBox = (html.match(/<div class="toc-box">[\s\S]*?<\/div>/i) || [])[0] || '';
            const tocHrefs = [...tocBox.matchAll(/href="#([^"]+)"/g)].map((x) => x[1]);
            for (const id of tocHrefs) {
                if (!new RegExp(`id="${id}"`).test(html)) {
                    errors.push(`${label}: TOC anchor #${id} has no matching element id`);
                }
            }

            if (!sitemapXml.includes(`<loc>${expectedCanon}</loc>`)) {
                errors.push(`${label}: missing from sitemap.xml`);
            }
            if (!hubHtml.includes(`href="${slug}"`)) {
                errors.push(`${label}: missing card link in ${section}/index.html`);
            }
        }
    }

    validateSectionPages({
        dir: CAM_DIR,
        section: 'cam-nang',
        files: camFiles,
        hubHtml: camHubHtml,
        requireFaq: true,
        enforceAdFree: false
    });

    if (wikiFiles.length > 0) {
        validateSectionPages({
            dir: WIKI_DIR,
            section: 'wiki-meo',
            files: wikiFiles,
            hubHtml: wikiHubHtml,
            requireFaq: true,
            enforceAdFree: true
        });
    }

    // Validate cam-nang/search-index.json freshness
    const camSearchIndex = JSON.parse(fs.readFileSync(path.join(CAM_DIR, 'search-index.json'), 'utf8'));
    const camIndexedSlugs = new Set((camSearchIndex.articles || []).map((a) => a.slug));
    if (camIndexedSlugs.size !== camSlugs.size) {
        errors.push(`cam-nang/search-index.json has ${camIndexedSlugs.size} articles, expected ${camSlugs.size}`);
    }
    for (const s of camSlugs) {
        if (!camIndexedSlugs.has(s)) errors.push(`cam-nang/${s}: missing from cam-nang/search-index.json`);
        if (camInbound[s].size < 1) errors.push(`cam-nang/${s}: orphan page (0 inbound internal links)`);
    }

    // Validate wiki-meo/search-index.json freshness
    if (wikiFiles.length > 0) {
        const wikiIndexPath = path.join(WIKI_DIR, 'search-index.json');
        if (!fs.existsSync(wikiIndexPath)) {
            errors.push('wiki-meo/search-index.json is missing (run node scripts/build-search-index.mjs)');
        } else {
            const wikiSearchIndex = JSON.parse(fs.readFileSync(wikiIndexPath, 'utf8'));
            const wikiIndexedSlugs = new Set((wikiSearchIndex.entries || []).map((e) => e.slug));
            if (wikiIndexedSlugs.size !== wikiSlugs.size) {
                errors.push(`wiki-meo/search-index.json has ${wikiIndexedSlugs.size} entries, expected ${wikiSlugs.size}`);
            }
            for (const s of wikiSlugs) {
                if (!wikiIndexedSlugs.has(s)) errors.push(`wiki-meo/${s}: missing from wiki-meo/search-index.json`);
                if (wikiInbound[s].size < 1) errors.push(`wiki-meo/${s}: orphan page (0 inbound internal links)`);
            }
        }
    }

    // Validate llms.txt freshness
    const llmsPath = path.join(ROOT_DIR, 'llms.txt');
    if (!fs.existsSync(llmsPath)) {
        errors.push('llms.txt is missing (run node scripts/build-search-index.mjs)');
    } else {
        const llmsTxt = fs.readFileSync(llmsPath, 'utf8');
        for (const s of camSlugs) {
            if (!llmsTxt.includes(`https://nhatromeo3t.com/cam-nang/${s}`)) {
                errors.push(`cam-nang/${s}: missing from llms.txt (run node scripts/build-search-index.mjs)`);
            }
        }
        for (const s of wikiSlugs) {
            if (!llmsTxt.includes(`https://nhatromeo3t.com/wiki-meo/${s}`)) {
                errors.push(`wiki-meo/${s}: missing from llms.txt (run node scripts/build-search-index.mjs)`);
            }
        }
    }

    console.log(`Validated ${camSlugs.size} articles in cam-nang/ and ${wikiSlugs.size} entries in wiki-meo/.`);
    if (warnings.length) {
        console.warn(`Warnings (${warnings.length}):`);
        for (const w of warnings) console.warn(`  - ${w}`);
    }
    if (errors.length) {
        console.error(`Errors (${errors.length}):`);
        for (const e of errors) console.error(`  - ${e}`);
        process.exit(1);
    }
    console.log('SEO validation PASSED (0 errors).');
}

main();
