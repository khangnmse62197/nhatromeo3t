import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const BLOG_DIR = path.join(ROOT_DIR, 'cam-nang');
const WIKI_DIR = path.join(ROOT_DIR, 'wiki-meo');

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
        .replace(/<\/?(p|div|li|ul|ol|h[1-6]|tr|td|th|blockquote|figure|figcaption|section|article|header|footer|table|thead|tbody|dl|dt|dd)[^>]*>/gi, ' ')
        .replace(/<[^>]+>/g, ' ');
    return decodeEntities(withSpaces).replace(/\s+/g, ' ').trim();
}

function removeElementByClass(html, tagName, className) {
    const openRegex = new RegExp(
        `<${tagName}\\b[^>]*\\bclass\\s*=\\s*(?:"[^"]*\\b${className}\\b[^"]*"|'[^']*\\b${className}\\b[^']*')[^>]*>`,
        'gi'
    );
    const tokenRegex = new RegExp(`</?${tagName}\\b[^>]*>`, 'gi');

    let result = html;
    let guard = 0;

    while (guard < 100) {
        guard += 1;
        openRegex.lastIndex = 0;
        const match = openRegex.exec(result);
        if (!match) break;

        const startIdx = match.index;
        let depth = 1;
        let endIdx = -1;

        tokenRegex.lastIndex = openRegex.lastIndex;
        let token;
        while ((token = tokenRegex.exec(result)) !== null) {
            if (token[0].startsWith('</')) {
                depth -= 1;
                if (depth === 0) {
                    endIdx = tokenRegex.lastIndex;
                    break;
                }
            } else if (!token[0].endsWith('/>')) {
                depth += 1;
            }
        }

        if (endIdx === -1) {
            result = result.slice(0, startIdx) + result.slice(openRegex.lastIndex);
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

function parseHubCards(indexHtml, cardClass, attrName) {
    const cardMap = new Map();
    const cardRegex = new RegExp(
        `<article\\b[^>]*\\bclass\\s*=\\s*"[^"]*\\b${cardClass}\\b[^"]*"[^>]*>([\\s\\S]*?)<\\/article>`,
        'gi'
    );
    const attrRegex = new RegExp(`\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i');
    let order = 0;
    let match;

    while ((match = cardRegex.exec(indexHtml)) !== null) {
        const openTag = match[0].slice(0, match[0].indexOf('>') + 1);
        const inner = match[1];
        const attrMatch = openTag.match(attrRegex);
        const hrefMatch = inner.match(/<a\b[^>]*\bhref\s*=\s*(?:"([^"]+)"|'([^']+)')/i);
        if (!hrefMatch) continue;

        const rawHref = (hrefMatch[1] ?? hrefMatch[2] ?? '').trim();
        const slug = path.basename(rawHref.split(/[?#]/)[0]).replace(/\.html$/i, '');
        const attrVal = (attrMatch ? (attrMatch[1] ?? attrMatch[2] ?? '') : '').trim();

        if (!cardMap.has(slug)) {
            cardMap.set(slug, { attrVal, order });
            order += 1;
        }
    }

    return cardMap;
}

function extractArticleBody(html) {
    const primaryMatch = html.match(
        /<article\b[^>]*\bclass\s*=\s*"[^"]*\b(?:article-card|wiki-main)\b[^"]*"[^>]*>([\s\S]*?)<\/article>/i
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

function buildCamNangIndex() {
    const indexHtmlPath = path.join(BLOG_DIR, 'index.html');
    const outputPath = path.join(BLOG_DIR, 'search-index.json');
    if (!fs.existsSync(indexHtmlPath)) {
        throw new Error(`Missing hub page: ${indexHtmlPath}`);
    }

    const indexHtml = fs.readFileSync(indexHtmlPath, 'utf8');
    const hubCards = parseHubCards(indexHtml, 'blog-card', 'data-category');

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
        if (isNoindex(html)) continue;

        const h1Match = html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i);
        const title = h1Match ? stripTagsToText(h1Match[1]) : '';
        const description = getMetaContent(html, 'description');
        const keywords = getMetaContent(html, 'keywords');

        const badgeMatch = html.match(/<span\b[^>]*\bclass\s*=\s*"[^"]*\bblog-badge\b[^"]*"[^>]*>([\s\S]*?)<\/span>/i);
        const categoryLabel = badgeMatch ? stripTagsToText(badgeMatch[1]) : '';

        const slug = file.replace(/\.html$/i, '');
        const hubEntry = hubCards.get(slug);
        const category = (hubEntry && hubEntry.attrVal) || inferCategoryFromLabel(categoryLabel);

        let bodyHtml = extractArticleBody(html);
        bodyHtml = bodyHtml
            .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
            .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ');
        bodyHtml = removeElementByClass(bodyHtml, 'div', 'toc-box');
        bodyHtml = removeElementByClass(bodyHtml, 'div', 'article-cta');

        const headings = extractHeadings(bodyHtml);
        const content = stripTagsToText(bodyHtml);

        if (!title) warnings.push(`cam-nang/${file} is missing an <h1> title.`);
        if (!hubEntry) warnings.push(`cam-nang/${file} is not linked from cam-nang/index.html.`);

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

    const json = JSON.stringify({ version: 1, articles }, null, 2) + '\n';
    fs.writeFileSync(outputPath, json, 'utf8');
    const sizeKB = (Buffer.byteLength(json, 'utf8') / 1024).toFixed(1);
    console.log(`Generated ${path.relative(ROOT_DIR, outputPath)} (${articles.length} articles, ${sizeKB} KB).`);
    return { warnings, articles };
}

function buildWikiIndex() {
    if (!fs.existsSync(WIKI_DIR)) return [];
    const indexHtmlPath = path.join(WIKI_DIR, 'index.html');
    const outputPath = path.join(WIKI_DIR, 'search-index.json');
    if (!fs.existsSync(indexHtmlPath)) {
        throw new Error(`Missing wiki hub page: ${indexHtmlPath}`);
    }

    const indexHtml = fs.readFileSync(indexHtmlPath, 'utf8');
    const hubCards = parseHubCards(indexHtml, 'breed-card', 'data-tags');

    const files = fs.readdirSync(WIKI_DIR)
        .filter((f) => f.endsWith('.html'))
        .filter((f) => f !== 'index.html' && !f.startsWith('_'))
        .sort();

    const warnings = [];
    const entries = [];
    const indexedSlugs = new Set();

    for (const file of files) {
        const filePath = path.join(WIKI_DIR, file);
        const html = fs.readFileSync(filePath, 'utf8');
        if (isNoindex(html)) continue;

        const h1Match = html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i);
        const title = h1Match ? stripTagsToText(h1Match[1]) : '';
        const description = getMetaContent(html, 'description');
        const keywords = getMetaContent(html, 'keywords');

        const slug = file.replace(/\.html$/i, '');
        const hubEntry = hubCards.get(slug);
        const tags = (hubEntry && hubEntry.attrVal ? hubEntry.attrVal.split(/\s+/).filter(Boolean) : []);

        let bodyHtml = extractArticleBody(html);
        bodyHtml = bodyHtml
            .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
            .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ');
        bodyHtml = removeElementByClass(bodyHtml, 'div', 'toc-box');
        bodyHtml = removeElementByClass(bodyHtml, 'section', 'wiki-related-section');

        const headings = extractHeadings(bodyHtml);
        const content = stripTagsToText(bodyHtml);

        if (!title) warnings.push(`wiki-meo/${file} is missing an <h1> title.`);
        if (!hubEntry) warnings.push(`wiki-meo/${file} is not linked from wiki-meo/index.html.`);

        indexedSlugs.add(slug);
        entries.push({
            slug,
            title,
            description,
            tags,
            keywords,
            headings,
            content
        });
    }

    for (const slug of hubCards.keys()) {
        if (!indexedSlugs.has(slug)) {
            const targetPath = path.join(WIKI_DIR, `${slug}.html`);
            if (!fs.existsSync(targetPath)) {
                warnings.push(`Hub card in wiki-meo/index.html points to missing file "${slug}".`);
            } else {
                warnings.push(`Wiki hub card "${slug}" exists on disk but was skipped (noindex or underscore prefix).`);
            }
        }
    }

    entries.sort((a, b) => {
        const orderA = hubCards.has(a.slug) ? hubCards.get(a.slug).order : Number.MAX_SAFE_INTEGER;
        const orderB = hubCards.has(b.slug) ? hubCards.get(b.slug).order : Number.MAX_SAFE_INTEGER;
        if (orderA !== orderB) return orderA - orderB;
        return a.slug.localeCompare(b.slug);
    });

    const json = JSON.stringify({ version: 1, entries }, null, 2) + '\n';
    fs.writeFileSync(outputPath, json, 'utf8');
    const sizeKB = (Buffer.byteLength(json, 'utf8') / 1024).toFixed(1);
    console.log(`Generated ${path.relative(ROOT_DIR, outputPath)} (${entries.length} wiki entries, ${sizeKB} KB).`);
    return { warnings, entries };
}

function buildLlmsTxt(articles, entries) {
    const BASE_URL = 'https://nhatromeo3t.com';
    const outputPath = path.join(ROOT_DIR, 'llms.txt');

    const categoryOrder = [
        { key: 'cham-soc', heading: 'Chăm sóc & Sức khỏe Mèo' },
        { key: 'dinh-duong', heading: 'Dinh dưỡng & Thức ăn cho Mèo' },
        { key: 'hanh-vi', heading: 'Hành vi & Tâm lý Mèo' },
        { key: 'gui-meo', heading: 'Gửi Mèo & Khách sạn Mèo TP.HCM' }
    ];

    const grouped = new Map(categoryOrder.map((c) => [c.key, []]));
    const otherArticles = [];
    for (const a of articles) {
        if (grouped.has(a.category)) {
            grouped.get(a.category).push(a);
        } else {
            otherArticles.push(a);
        }
    }

    const lines = [
        '# Nhà Trọ Mèo 3T (nhatromeo3t.com)',
        '',
        '> Website tiếng Việt chuyên về kiến thức nuôi mèo, bách khoa giống mèo không quảng cáo (Wiki Mèo), cẩm nang chăm sóc sức khỏe - dinh dưỡng - hành vi mèo, và dịch vụ khách sạn trông giữ mèo tại Quận Phú Nhuận, TP.HCM.',
        '',
        'Nội dung trên nhatromeo3t.com được biên soạn theo kinh nghiệm thực tế chăm sóc mèo tại Việt Nam (khí hậu nóng ẩm, thói quen nuôi trong nhà/chung cư). Các bài viết sức khỏe mang tính tham khảo giáo dục và luôn khuyến nghị đưa mèo khám bác sĩ thú y khi có dấu hiệu bất thường.',
        '',
        '## Trang Chính',
        '',
        `- [Trang chủ Nhà Trọ Mèo 3T](${BASE_URL}/): Dịch vụ khách sạn & trông giữ mèo tại 46/18 Nguyễn Công Hoan, P.7, Phú Nhuận, TP.HCM (phòng gỗ riêng, camera 24/7, từ 88.000đ/ngày).`,
        `- [Wiki Mèo — Bách Khoa Giống Mèo](${BASE_URL}/wiki-meo/): Bách khoa giống mèo tiếng Việt hoàn toàn không quảng cáo (nguồn gốc, ngoại hình, tập tính, chăm sóc theo khí hậu Việt Nam, sức khỏe & FAQ).`,
        `- [Cẩm Nang Nuôi Mèo](${BASE_URL}/cam-nang/): Tổng hợp hướng dẫn chăm sóc mèo con, dinh dưỡng, xử lý bệnh thường gặp, hành vi mèo và kinh nghiệm gửi mèo.`,
        `- [Góc Ảnh Thực Tế](${BASE_URL}/goc-anh-thuc-te/): Hình ảnh thực tế phòng ở và các bé mèo lưu trú tại Nhà Trọ Mèo 3T.`,
        ''
    ];

    if (entries.length > 0) {
        lines.push('## Wiki Mèo — Bách Khoa Giống Mèo (Không Quảng Cáo)', '');
        for (const e of entries) {
            const desc = e.description ? `: ${e.description}` : '';
            lines.push(`- [${e.title}](${BASE_URL}/wiki-meo/${e.slug})${desc}`);
        }
        lines.push('');
    }

    for (const cat of categoryOrder) {
        const list = grouped.get(cat.key) || [];
        if (list.length === 0) continue;
        lines.push(`## Cẩm Nang: ${cat.heading}`, '');
        for (const a of list) {
            const desc = a.description ? `: ${a.description}` : '';
            lines.push(`- [${a.title}](${BASE_URL}/cam-nang/${a.slug})${desc}`);
        }
        lines.push('');
    }

    if (otherArticles.length > 0) {
        lines.push('## Cẩm Nang Khác', '');
        for (const a of otherArticles) {
            const desc = a.description ? `: ${a.description}` : '';
            lines.push(`- [${a.title}](${BASE_URL}/cam-nang/${a.slug})${desc}`);
        }
        lines.push('');
    }

    lines.push(
        '## Thông Tin Cơ Sở & Liên Hệ',
        '',
        '- Tên cơ sở: Nhà Trọ Mèo 3T',
        '- Địa chỉ: 46/18 Nguyễn Công Hoan, Phường 7, Quận Phú Nhuận, TP.HCM',
        '- Giờ mở cửa: 09:00 – 19:00 hằng ngày (Thứ 2 – Chủ Nhật)',
        '- Hotline / Zalo: 094 952 7629 (https://zalo.me/0949527629)',
        '- Facebook: https://www.facebook.com/NhaTroMeo3T/',
        `- Sitemap XML: ${BASE_URL}/sitemap.xml`,
        ''
    );

    const content = lines.join('\n');
    fs.writeFileSync(outputPath, content, 'utf8');
    const sizeKB = (Buffer.byteLength(content, 'utf8') / 1024).toFixed(1);
    console.log(`Generated ${path.relative(ROOT_DIR, outputPath)} (${entries.length} wiki + ${articles.length} guides, ${sizeKB} KB).`);
}

function main() {
    const camResult = buildCamNangIndex();
    const wikiResult = fs.existsSync(WIKI_DIR) ? buildWikiIndex() : { warnings: [], entries: [] };
    buildLlmsTxt(camResult.articles, wikiResult.entries);

    const warnings = [...camResult.warnings, ...wikiResult.warnings];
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
