import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const BLOG_DIR = path.join(ROOT_DIR, 'cam-nang');
const INDEX_HTML_PATH = path.join(BLOG_DIR, 'index.html');
const OUTPUT_PATH = path.join(BLOG_DIR, 'search-index.json');

const NAMED_ENTITIES = {
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
    nbsp: ' ',
    hellip: '…',
    ndash: '–',
    mdash: '—',
    lsquo: '‘',
    rsquo: '’',
    ldquo: '“',
    rdquo: '”',
    bull: '•',
    rsaquo: '›',
    lsaquo: '‹',
    rarr: '→',
    larr: '←',
    times: '×'
};

function decodeEntities(str) {
    if (!str) return '';
    return str.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (match, entity) => {
        if (entity[0] === '#') {
            const isHex = entity[1] === 'x' || entity[1] === 'X';
            const codePoint = parseInt(entity.slice(isHex ? 2 : 1), isHex ? 16 : 10);
            if (!Number.isNaN(codePoint) && codePoint >= 0 && codePoint <= 0x10ffff) {
                return String.fromCodePoint(codePoint);
            }
            return match;
        }
        return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, entity)
            ? NAMED_ENTITIES[entity]
            : match;
    });
}

function normalizeForCategory(str) {
    return (str || '')
        .toLowerCase()
        .replace(/đ/g, 'd')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();
}

function inferCategoryFromLabel(label) {
    const norm = normalizeForCategory(label);
    if (norm.includes('cham soc') || norm.includes('suc khoe')) return 'cham-soc';
    if (norm.includes('dinh duong')) return 'dinh-duong';
    if (norm.includes('hanh vi') || norm.includes('tam ly')) return 'hanh-vi';
    if (norm.includes('gui meo') || norm.includes('khach san')) return 'gui-meo';
    return norm.replace(/\s+/g, '-') || 'khac';
}

function stripTagsToText(html) {
    if (!html) return '';
    const withSpaces = html
        .replace(/<br\s*\/?>/gi, ' ')
        .replace(/<\/?(p|div|li|ul|ol|h[1-6]|tr|td|th|blockquote|figure|figcaption|section|article|header|footer|table|thead|tbody)[^>]*>/gi, ' ')
        .replace(/<[^>]+>/g, ' ');
    return decodeEntities(withSpaces).replace(/\s+/g, ' ').trim();
}

/**
 * Remove every <div ... class="...className..." ...>...</div> element using
 * balanced tag depth tracking so nested <div> children (like .article-cta-actions)
 * are removed completely instead of leaking trailing boilerplate text.
 */
function removeDivByClass(html, className) {
    const openDivRegex = new RegExp(
        `<div\\b[^>]*\\bclass\\s*=\\s*(?:"[^"]*\\b${className}\\b[^"]*"|'[^']*\\b${className}\\b[^']*')[^>]*>`,
        'gi'
    );
    const divTokenRegex = /<\/?div\b[^>]*>/gi;

    let result = html;
    let guard = 0;

    while (guard < 100) {
        guard += 1;
        openDivRegex.lastIndex = 0;
        const match = openDivRegex.exec(result);
        if (!match) break;

        const startIdx = match.index;
        let depth = 1;
        let endIdx = -1;

        divTokenRegex.lastIndex = openDivRegex.lastIndex;
        let token;
        while ((token = divTokenRegex.exec(result)) !== null) {
            if (token[0].startsWith('</')) {
                depth -= 1;
                if (depth === 0) {
                    endIdx = divTokenRegex.lastIndex;
                    break;
                }
            } else if (!token[0].endsWith('/>')) {
                depth += 1;
            }
        }

        if (endIdx === -1) {
            // Unclosed div; strip only the opening tag to avoid infinite loop.
            result = result.slice(0, startIdx) + result.slice(openDivRegex.lastIndex);
        } else {
            result = result.slice(0, startIdx) + ' ' + result.slice(endIdx);
        }
    }

    return result;
}

function getMetaContent(html, metaName) {
    const tagRegex = /<meta\b[^>]*>/gi;
    let tagMatch;
    while ((tagMatch = tagRegex.exec(html)) !== null) {
        const tag = tagMatch[0];
        const nameMatch = tag.match(/\bname\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
        if (!nameMatch) continue;
        const name = (nameMatch[1] ?? nameMatch[2] ?? '').trim().toLowerCase();
        if (name !== metaName.toLowerCase()) continue;
        const contentMatch = tag.match(/\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
        if (contentMatch) {
            return decodeEntities(contentMatch[1] ?? contentMatch[2] ?? '').trim();
        }
    }
    return '';
}

function parseHubCards(indexHtml) {
    const cardMap = new Map();
    const cardRegex = /<article\b[^>]*\bclass\s*=\s*"[^"]*\bblog-card\b[^"]*"[^>]*>([\s\S]*?)<\/article>/gi;
    let order = 0;
    let match;

    while ((match = cardRegex.exec(indexHtml)) !== null) {
        const openTag = match[0].slice(0, match[0].indexOf('>') + 1);
        const inner = match[1];
        const catMatch = openTag.match(/\bdata-category\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
        const hrefMatch = inner.match(/<a\b[^>]*\bhref\s*=\s*(?:"([^"]+)"|'([^']+)')/i);
        if (!hrefMatch) continue;

        const rawHref = (hrefMatch[1] ?? hrefMatch[2] ?? '').trim();
        const slug = path.basename(rawHref.split(/[?#]/)[0]).replace(/\.html$/i, '');
        const category = (catMatch ? (catMatch[1] ?? catMatch[2] ?? '') : '').trim();

        if (!cardMap.has(slug)) {
            cardMap.set(slug, { category, order });
            order += 1;
        }
    }

    return cardMap;
}

function extractArticleBody(html) {
    const primaryMatch = html.match(
        /<article\b[^>]*\bclass\s*=\s*"[^"]*\barticle-card\b[^"]*\barticle-content\b[^"]*"[^>]*>([\s\S]*?)<\/article>/i
    );
    if (primaryMatch) return primaryMatch[1];

    const fallbackMatch = html.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i);
    if (fallbackMatch) return fallbackMatch[1];

    return '';
}

function extractHeadings(bodyHtml) {
    const headings = [];
    const headingRegex = /<h[23]\b[^>]*>([\s\S]*?)<\/h[23]>/gi;
    let match;
    while ((match = headingRegex.exec(bodyHtml)) !== null) {
        const text = stripTagsToText(match[1]);
        if (text) headings.push(text);
    }
    return headings;
}

function isNoindex(html) {
    const robots = getMetaContent(html, 'robots').toLowerCase();
    return robots.includes('noindex');
}

function main() {
    if (!fs.existsSync(INDEX_HTML_PATH)) {
        throw new Error(`Missing hub page: ${INDEX_HTML_PATH}`);
    }

    const indexHtml = fs.readFileSync(INDEX_HTML_PATH, 'utf8');
    const hubCards = parseHubCards(indexHtml);

    const files = fs.readdirSync(BLOG_DIR)
        .filter((f) => f.endsWith('.html'))
        .filter((f) => f !== 'index.html' && !f.startsWith('_'))
        .sort();

    const warnings = [];
    const articles = [];
    const indexedSlugs = new Set();

    for (const file of files) {
        const filePath = path.join(BLOG_DIR, file);
        const html = fs.readFileSync(filePath, 'utf8');

        if (isNoindex(html)) {
            continue;
        }

        const h1Match = html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i);
        const title = h1Match ? stripTagsToText(h1Match[1]) : '';
        const description = getMetaContent(html, 'description');
        const keywords = getMetaContent(html, 'keywords');

        const badgeMatch = html.match(/<span\b[^>]*\bclass\s*=\s*"[^"]*\bblog-badge\b[^"]*"[^>]*>([\s\S]*?)<\/span>/i);
        const categoryLabel = badgeMatch ? stripTagsToText(badgeMatch[1]) : '';

        const slug = file.replace(/\.html$/i, '');
        const hubEntry = hubCards.get(slug);
        const category = (hubEntry && hubEntry.category) || inferCategoryFromLabel(categoryLabel);

        let bodyHtml = extractArticleBody(html);
        bodyHtml = bodyHtml
            .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
            .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ');
        bodyHtml = removeDivByClass(bodyHtml, 'toc-box');
        bodyHtml = removeDivByClass(bodyHtml, 'article-cta');

        const headings = extractHeadings(bodyHtml);
        const content = stripTagsToText(bodyHtml);

        if (!title) {
            warnings.push(`Article "${file}" is missing an <h1> title.`);
        }
        if (!hubEntry) {
            warnings.push(`Article "${file}" is not linked from cam-nang/index.html.`);
        }

        indexedSlugs.add(slug);
        articles.push({
            slug,
            title,
            description,
            category,
            categoryLabel,
            keywords,
            headings,
            content
        });
    }

    for (const slug of hubCards.keys()) {
        if (!indexedSlugs.has(slug)) {
            const targetPath = path.join(BLOG_DIR, `${slug}.html`);
            if (!fs.existsSync(targetPath)) {
                warnings.push(`Hub card in cam-nang/index.html points to missing file "${slug}".`);
            } else {
                warnings.push(`Hub card "${slug}" exists on disk but was skipped (noindex or underscore prefix).`);
            }
        }
    }

    articles.sort((a, b) => {
        const orderA = hubCards.has(a.slug) ? hubCards.get(a.slug).order : Number.MAX_SAFE_INTEGER;
        const orderB = hubCards.has(b.slug) ? hubCards.get(b.slug).order : Number.MAX_SAFE_INTEGER;
        if (orderA !== orderB) return orderA - orderB;
        return a.slug.localeCompare(b.slug);
    });

    const payload = {
        version: 1,
        articles
    };

    const json = JSON.stringify(payload, null, 2) + '\n';
    fs.writeFileSync(OUTPUT_PATH, json, 'utf8');

    const sizeKB = (Buffer.byteLength(json, 'utf8') / 1024).toFixed(1);
    console.log(`Generated ${path.relative(ROOT_DIR, OUTPUT_PATH)} (${articles.length} articles, ${sizeKB} KB).`);
    if (warnings.length > 0) {
        console.warn(`Warnings (${warnings.length}):`);
        for (const w of warnings) {
            console.warn(`  - ${w}`);
        }
    } else {
        console.log('Warnings: 0');
    }
}

main();
