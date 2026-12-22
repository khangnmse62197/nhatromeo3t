import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const CAM_DIR = path.join(ROOT_DIR, 'cam-nang');

const decode = (s) =>
    (s || '')
        .replace(/&amp;/g, '&')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>');

function main() {
    const errors = [];
    const warnings = [];

    const allFiles = fs
        .readdirSync(CAM_DIR)
        .filter((f) => f.endsWith('.html') && f !== 'index.html' && !f.startsWith('_'))
        .sort();
    const allSlugs = new Set(allFiles.map((f) => f.replace(/\.html$/, '')));
    const inbound = Object.fromEntries([...allSlugs].map((s) => [s, new Set()]));

    function checkLinks(html, sourceLabel) {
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
            const slug = clean.replace(/^cam-nang\//, '').replace(/\/$/, '');
            if (allSlugs.has(slug)) {
                inbound[slug].add(sourceLabel);
            } else if (
                ['..', '../', './', 'goc-anh-thuc-te/', '../goc-anh-thuc-te/', 'cam-nang/'].includes(clean)
            ) {
                // valid site navigation link
            } else {
                errors.push(`${sourceLabel}: unrecognized internal link -> ${href}`);
            }
        }
    }

    const indexHtml = fs.readFileSync(path.join(ROOT_DIR, 'index.html'), 'utf8');
    const hubHtml = fs.readFileSync(path.join(CAM_DIR, 'index.html'), 'utf8');
    checkLinks(indexHtml, 'index.html');
    checkLinks(hubHtml, 'cam-nang/index.html');

    const sitemapXml = fs.readFileSync(path.join(ROOT_DIR, 'sitemap.xml'), 'utf8');
    if (sitemapXml.includes('_template')) {
        errors.push('sitemap.xml includes _template');
    }

    for (const file of allFiles) {
        const slug = file.replace(/\.html$/, '');
        const html = fs.readFileSync(path.join(CAM_DIR, file), 'utf8');
        checkLinks(html, `cam-nang/${file}`);

        if (/<meta\b[^>]*name\s*=\s*"robots"[^>]*noindex/i.test(html)) {
            errors.push(`${slug}: has noindex robots meta`);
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

        const expectedCanon = `https://nhatromeo3t.com/cam-nang/${slug}`;
        if (h1s.length !== 1) errors.push(`${slug}: expected 1 <h1>, found ${h1s.length}`);
        if (!title) errors.push(`${slug}: missing <title>`);
        else if (title.length > 65) warnings.push(`${slug}: <title> is ${title.length} chars (>65)`);
        if (!desc) errors.push(`${slug}: missing meta description`);
        else if (desc.length > 160) warnings.push(`${slug}: meta description is ${desc.length} chars (>160)`);
        if (canon !== expectedCanon) errors.push(`${slug}: canonical "${canon}" != "${expectedCanon}"`);
        if (ogUrl !== expectedCanon) errors.push(`${slug}: og:url "${ogUrl}" != "${expectedCanon}"`);
        if (!ogImg.startsWith('https://nhatromeo3t.com/images/')) {
            errors.push(`${slug}: invalid og:image "${ogImg}"`);
        }

        // Validate JSON-LD blocks
        const ldBlocks = [...html.matchAll(/<script\s+type="application\/ld\+json">([\s\S]*?)<\/script>/gi)];
        if (ldBlocks.length === 0) {
            errors.push(`${slug}: missing JSON-LD structured data`);
        }
        let foundArticle = false;
        let foundBreadcrumb = false;
        for (const b of ldBlocks) {
            try {
                const parsed = JSON.parse(b[1]);
                const nodes = Array.isArray(parsed['@graph']) ? parsed['@graph'] : [parsed];
                for (const node of nodes) {
                    if (node['@type'] === 'Article' || node['@type'] === 'BlogPosting') {
                        foundArticle = true;
                        if (node.mainEntityOfPage !== expectedCanon) {
                            errors.push(`${slug}: JSON-LD mainEntityOfPage mismatch`);
                        }
                        if (h1s[0] && node.headline !== h1s[0]) {
                            errors.push(`${slug}: JSON-LD headline != <h1>`);
                        }
                    }
                    if (node['@type'] === 'BreadcrumbList') {
                        foundBreadcrumb = true;
                    }
                }
            } catch (err) {
                errors.push(`${slug}: JSON-LD parse error: ${err.message}`);
            }
        }
        if (!foundArticle) errors.push(`${slug}: missing Article schema`);
        if (!foundBreadcrumb) errors.push(`${slug}: missing BreadcrumbList schema`);

        // Validate images exist and have alt + dimensions
        const imgs = [...html.matchAll(/<img\b[^>]*>/gi)];
        for (const im of imgs) {
            const src = (im[0].match(/\bsrc="([^"]+)"/) || [])[1] || '';
            const alt = (im[0].match(/\balt="([^"]*)"/) || [])[1] || '';
            if (!alt.trim()) errors.push(`${slug}: empty alt on ${src}`);
            if (!src.startsWith('http')) {
                const resolved = path.resolve(CAM_DIR, src);
                if (!fs.existsSync(resolved)) {
                    errors.push(`${slug}: image file missing on disk -> ${src}`);
                }
            }
        }

        // Validate TOC anchors
        const tocBox = (html.match(/<div class="toc-box">[\s\S]*?<\/div>/i) || [])[0] || '';
        const tocHrefs = [...tocBox.matchAll(/href="#([^"]+)"/g)].map((x) => x[1]);
        for (const id of tocHrefs) {
            if (!new RegExp(`id="${id}"`).test(html)) {
                errors.push(`${slug}: TOC anchor #${id} has no matching element id`);
            }
        }

        // Validate sitemap inclusion
        if (!sitemapXml.includes(`<loc>${expectedCanon}</loc>`)) {
            errors.push(`${slug}: missing from sitemap.xml`);
        }

        // Validate hub linkage
        if (!hubHtml.includes(`href="${slug}"`)) {
            errors.push(`${slug}: missing card link in cam-nang/index.html`);
        }
    }

    // Validate search-index.json freshness
    const searchIndex = JSON.parse(fs.readFileSync(path.join(CAM_DIR, 'search-index.json'), 'utf8'));
    const indexedSlugs = new Set((searchIndex.articles || []).map((a) => a.slug));
    if (indexedSlugs.size !== allSlugs.size) {
        errors.push(`search-index.json has ${indexedSlugs.size} articles, expected ${allSlugs.size}`);
    }
    for (const s of allSlugs) {
        if (!indexedSlugs.has(s)) {
            errors.push(`${s}: missing from cam-nang/search-index.json`);
        }
        if (inbound[s].size < 1) {
            errors.push(`${s}: orphan page (0 inbound internal links)`);
        }
    }

    console.log(`Validated ${allSlugs.size} articles in cam-nang/.`);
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
