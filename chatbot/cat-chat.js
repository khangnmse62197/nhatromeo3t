(function () {
    'use strict';

    // =========================================================================
    // CONFIGURATION
    // Override at runtime via window.NHATROMEO3T_CHAT_API if needed.
    // =========================================================================
    const DEFAULT_API_ENDPOINT = 'https://nhatromeo3t-cat-chat.mahkhang.workers.dev/api/chat';
    const API_ENDPOINT = (typeof window.NHATROMEO3T_CHAT_API === 'string' && window.NHATROMEO3T_CHAT_API.trim())
        ? window.NHATROMEO3T_CHAT_API.trim()
        : DEFAULT_API_ENDPOINT;

    const IS_WIKI_PAGE = /\/wiki-meo(\/|$)/i.test(window.location.pathname);
    const STORAGE_KEY = 'nhatromeo3t_cat_chat_v1';
    const MAX_STORED_MESSAGES = 16;
    const MAX_IMAGE_EDGE = 768;
    const IMAGE_JPEG_QUALITY = 0.78;
    const MAX_INPUT_FILE_BYTES = 12 * 1024 * 1024; // 12 MB raw before client resize

    // Resolve site root from this script's URL so paths work on /, /cam-nang/, /wiki-meo/, /goc-anh-thuc-te/
    const SCRIPT_EL = document.currentScript || document.querySelector('script[src*="cat-chat.js"]');
    const SITE_ROOT = (function () {
        try {
            if (SCRIPT_EL && SCRIPT_EL.src) {
                return new URL('../', SCRIPT_EL.src).href;
            }
        } catch {
            // fallback below
        }
        return window.location.origin + '/';
    })();

    const CAM_INDEX_URL = new URL('cam-nang/search-index.json', SITE_ROOT).href;
    const WIKI_INDEX_URL = new URL('wiki-meo/search-index.json', SITE_ROOT).href;
    const CSS_URL = new URL('chatbot/cat-chat.css', SITE_ROOT).href;
    const MASCOT_IMG_URL = new URL('chatbot/cat-mascot-3d.png', SITE_ROOT).href;

    const SHOP_MEDIA = {
        rooms: [
            {
                src: '/images/phong/toan-canh-khong-gian-nha-tro-meo-3t.jpg',
                alt: 'Toàn cảnh không gian Nhà Trọ Mèo 3T với dãy phòng gỗ và sàn gỗ rộng thoáng'
            },
            {
                src: '/images/phong/phong-go-day-du-tien-nghi.jpg',
                alt: 'Bên trong phòng gỗ riêng biệt có trụ cào móng, kệ mây, bát ăn inox và nệm êm'
            },
            {
                src: '/images/phong/phong-go-cua-kinh-rong-rai.jpg',
                alt: 'Phòng gỗ cửa kính rộng rãi có nhà ngủ tai mèo và khu vệ sinh tách biệt'
            },
            {
                src: '/images/phong/he-phong-go-nhieu-tang-thong-thoang.jpg',
                alt: 'Hệ phòng gỗ nhiều tầng thông thoáng với lỗ thoáng khí hình bàn chân mèo'
            },
            {
                src: '/images/phong/phong-go-va-cay-leo-treo.jpg',
                alt: 'Khu phòng gỗ cạnh trụ cây leo trèo gỗ tự nhiên cho bé mèo vui chơi'
            }
        ],
        garden: [
            {
                src: '/images/garden-play.jpg',
                alt: 'Khu vườn sân chơi và tắm nắng dành cho mèo tại Nhà Trọ Mèo 3T'
            },
            {
                src: '/images/phong/toan-canh-khong-gian-nha-tro-meo-3t.jpg',
                alt: 'Không gian sàn gỗ rộng thoáng cho các bé mèo dạo chơi'
            },
            {
                src: '/images/phong/phong-go-va-cay-leo-treo.jpg',
                alt: 'Trụ cây leo trèo gỗ tự nhiên tại Nhà Trọ Mèo 3T'
            }
        ],
        pricing: [
            {
                src: '/images/pricing.jpg',
                alt: 'Bảng giá 3 gói Combo gửi mèo tại Nhà Trọ Mèo 3T'
            }
        ],
        schedule: [
            {
                src: '/images/schedule.jpg',
                alt: 'Lịch sinh hoạt hằng ngày của các bé mèo tại Nhà Trọ Mèo 3T'
            }
        ],
        map: [
            {
                src: '/images/map.jpg',
                alt: 'Bản đồ đường đi tới Nhà Trọ Mèo 3T — 46/18 Nguyễn Công Hoan, Phú Nhuận'
            }
        ]
    };

    const STOPWORDS = new Set([
        'la', 'gi', 'co', 'khong', 'ko', 'sao', 'cho', 'cua', 'va', 'voi',
        'bi', 'khi', 'de', 'nhu', 'the', 'nao', 'o', 'dau', 'tai', 'bao',
        'nhieu', 'phai', 'lam', 'duoc', 'nen', 'hay', 'thi', 'ma', 'cac',
        'nhung', 'mot', 've', 'trong', 'ra', 'vao', 'len', 'xuong', 'be',
        'nha', 'toi', 'minh', 'em', 'anh', 'chi', 'hoi', 'xin', 'giup'
    ]);

    let knowledgeCache = null;
    let knowledgePromise = null;
    let isOpen = false;
    let isBusy = false;
    let messages = [];
    let pendingAttachment = null; // { dataUrl, name, sizeKB }

    // ===== VIETNAMESE TEXT NORMALIZATION & LIGHTWEIGHT RAG =====
    function normalizeVi(str) {
        if (!str) return '';
        return String(str)
            .toLowerCase()
            .replace(/đ/g, 'd')
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/[^a-z0-9]+/g, ' ')
            .trim();
    }

    function tokenize(normStr) {
        if (!normStr) return [];
        const seen = new Set();
        const tokens = [];
        normStr.split(' ').forEach(function (part) {
            if (part && part.length >= 2 && !STOPWORDS.has(part) && !seen.has(part)) {
                seen.add(part);
                tokens.push(part);
            }
        });
        return tokens;
    }

    function getCurrentPageTarget() {
        const match = window.location.pathname.match(/\/(cam-nang|wiki-meo)\/([a-z0-9-]+?)(?:\.html)?\/?$/i);
        if (!match) return { section: '', slug: '' };
        const section = match[1].toLowerCase();
        const slug = match[2];
        if (slug === 'index' || slug.startsWith('_')) return { section: section, slug: '' };
        return { section: section, slug: slug };
    }

    function normalizeIndexItem(raw, section) {
        return {
            section: section,
            slug: raw.slug || '',
            title: raw.title || '',
            description: raw.description || '',
            categoryLabel: raw.categoryLabel || '',
            keywords: raw.keywords || '',
            headings: Array.isArray(raw.headings) ? raw.headings : [],
            content: raw.content || '',
            _normTitle: normalizeVi(raw.title || ''),
            _normKeywords: normalizeVi(raw.keywords || ''),
            _normHeadings: normalizeVi((raw.headings || []).join(' ')),
            _normDesc: normalizeVi(raw.description || ''),
            _normContent: normalizeVi(raw.content || '')
        };
    }

    function loadKnowledge() {
        if (knowledgeCache) return Promise.resolve(knowledgeCache);
        if (knowledgePromise) return knowledgePromise;

        const fetchJson = function (url) {
            return fetch(url)
                .then(function (res) {
                    if (!res.ok) throw new Error('HTTP ' + res.status);
                    return res.json();
                })
                .catch(function () {
                    return null;
                });
        };

        knowledgePromise = Promise.all([fetchJson(CAM_INDEX_URL), fetchJson(WIKI_INDEX_URL)])
            .then(function (results) {
                const camData = results[0];
                const wikiData = results[1];
                const camList = Array.isArray(camData && camData.articles)
                    ? camData.articles.map(function (a) { return normalizeIndexItem(a, 'cam-nang'); })
                    : [];
                const wikiList = Array.isArray(wikiData && wikiData.entries)
                    ? wikiData.entries.map(function (e) { return normalizeIndexItem(e, 'wiki-meo'); })
                    : [];

                knowledgeCache = {
                    all: wikiList.concat(camList),
                    wikiCatalog: wikiList.map(function (e) {
                        return { slug: e.slug, title: e.title };
                    })
                };
                return knowledgeCache;
            });

        return knowledgePromise;
    }

    function extractRelevantExcerpt(article, tokens, maxChars) {
        const text = article.content || article.description || '';
        if (text.length <= maxChars) return text;
        if (!tokens.length) return text.slice(0, maxChars);

        const norm = article._normContent;
        let bestPos = -1;
        for (let i = 0; i < tokens.length; i += 1) {
            const idx = norm.indexOf(tokens[i]);
            if (idx !== -1 && (bestPos === -1 || idx < bestPos)) {
                bestPos = idx;
            }
        }

        const intro = text.slice(0, 620);
        if (bestPos < 420) {
            return text.slice(0, maxChars);
        }

        const ratio = bestPos / Math.max(1, norm.length);
        const approxStart = Math.max(620, Math.floor(ratio * text.length) - 240);
        const remaining = maxChars - intro.length - 5;
        const bodySlice = text.slice(approxStart, approxStart + remaining);
        return intro + ' ... ' + bodySlice;
    }

    function retrieveContextArticles(query, allItems) {
        if (!Array.isArray(allItems) || !allItems.length) return [];

        const normQuery = normalizeVi(query);
        const tokens = tokenize(normQuery);
        const current = getCurrentPageTarget();

        const scored = allItems.map(function (a) {
            let score = 0;

            if (current.slug && a.section === current.section && a.slug === current.slug) {
                score += 20;
            }
            if (IS_WIKI_PAGE && a.section === 'wiki-meo') {
                score += 2;
            }

            if (normQuery.length >= 4) {
                if (a._normTitle.includes(normQuery)) score += 35;
                if (a._normKeywords.includes(normQuery)) score += 25;
                if (a._normHeadings.includes(normQuery)) score += 18;
            }

            tokens.forEach(function (tok) {
                if (a._normTitle.includes(tok)) score += 10;
                if (a._normKeywords.includes(tok)) score += 8;
                if (a._normHeadings.includes(tok)) score += 6;
                if (a._normDesc.includes(tok)) score += 4;
                if (a._normContent.includes(tok)) score += 2;
            });

            return { article: a, score: score };
        });

        scored.sort(function (x, y) {
            return y.score - x.score;
        });

        const top = scored
            .filter(function (item) {
                return item.score >= 5;
            })
            .slice(0, 3);

        return top.map(function (item) {
            return {
                section: item.article.section,
                slug: item.article.slug,
                title: item.article.title,
                excerpt: extractRelevantExcerpt(item.article, tokens, 1700)
            };
        });
    }

    // ===== CLIENT-SIDE IMAGE RESIZE & COMPRESSION =====
    function compressImageFile(file) {
        return new Promise(function (resolve, reject) {
            if (!file || !file.type || !file.type.startsWith('image/')) {
                reject(new Error('Vui lòng chọn tệp hình ảnh (JPG, PNG hoặc WebP).'));
                return;
            }
            if (file.size > MAX_INPUT_FILE_BYTES) {
                reject(new Error('Ảnh gốc quá lớn (>12MB). Vui lòng chọn ảnh nhẹ hơn nhé.'));
                return;
            }

            const reader = new FileReader();
            reader.onerror = function () {
                reject(new Error('Không thể đọc tệp ảnh này.'));
            };
            reader.onload = function () {
                const img = new Image();
                img.onerror = function () {
                    reject(new Error('Không thể giải mã hình ảnh. Hãy thử ảnh JPG hoặc PNG khác nhé.'));
                };
                img.onload = function () {
                    let w = img.naturalWidth || img.width;
                    let h = img.naturalHeight || img.height;
                    if (!w || !h) {
                        reject(new Error('Kích thước ảnh không hợp lệ.'));
                        return;
                    }
                    if (w > MAX_IMAGE_EDGE || h > MAX_IMAGE_EDGE) {
                        const scale = MAX_IMAGE_EDGE / Math.max(w, h);
                        w = Math.max(1, Math.round(w * scale));
                        h = Math.max(1, Math.round(h * scale));
                    }

                    const canvas = document.createElement('canvas');
                    canvas.width = w;
                    canvas.height = h;
                    const ctx = canvas.getContext('2d');
                    if (!ctx) {
                        reject(new Error('Trình duyệt không hỗ trợ xử lý ảnh.'));
                        return;
                    }
                    ctx.fillStyle = '#FFFFFF';
                    ctx.fillRect(0, 0, w, h);
                    ctx.drawImage(img, 0, 0, w, h);

                    let quality = IMAGE_JPEG_QUALITY;
                    let dataUrl = canvas.toDataURL('image/jpeg', quality);
                    while (dataUrl.length > 420 * 1024 && quality > 0.45) {
                        quality -= 0.1;
                        dataUrl = canvas.toDataURL('image/jpeg', quality);
                    }
                    if (dataUrl.length > 460 * 1024) {
                        reject(new Error('Ảnh vẫn quá nặng sau khi nén. Hãy thử ảnh nhỏ hơn nhé.'));
                        return;
                    }

                    resolve({
                        dataUrl: dataUrl,
                        name: file.name || 'anh-meo.jpg',
                        sizeKB: Math.max(1, Math.round((dataUrl.length * 3) / 4 / 1024))
                    });
                };
                img.src = reader.result;
            };
            reader.readAsDataURL(file);
        });
    }

    // ===== SAFE MARKDOWN RENDERER =====
    function escapeHtml(str) {
        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function resolveSafeHref(rawHref) {
        const href = String(rawHref || '').trim();
        if (href.startsWith('/cam-nang/') || href.startsWith('/wiki-meo/') || href.startsWith('/goc-anh-thuc-te')) {
            return new URL(href.replace(/^\//, ''), SITE_ROOT).href;
        }
        if (/^https:\/\/(nhatromeo3t\.com|m\.me\/NhaTroMeo3T|www\.facebook\.com\/NhaTroMeo3T|zalo\.me\/0949527629)/i.test(href)) {
            return href;
        }
        if (href.startsWith('tel:0949527629')) {
            return href;
        }
        return null;
    }

    function resolveSafeImageSrc(rawSrc) {
        const src = String(rawSrc || '').trim();
        if (!src || src.includes('..')) return null;
        if (/^\/images\/[a-z0-9/_-]+\.(?:jpg|jpeg|png|webp)$/i.test(src)) {
            return new URL(src.replace(/^\//, ''), SITE_ROOT).href;
        }
        if (/^https:\/\/nhatromeo3t\.com\/images\/[a-z0-9/_-]+\.(?:jpg|jpeg|png|webp)$/i.test(src)) {
            const pathOnly = src.replace(/^https:\/\/nhatromeo3t\.com\//i, '');
            return new URL(pathOnly, SITE_ROOT).href;
        }
        return null;
    }

    function buildGalleryHtml(images, labelText, showMoreLink) {
        if (!Array.isArray(images) || !images.length) return '';
        const valid = [];
        const seen = new Set();
        for (let i = 0; i < images.length; i += 1) {
            const item = images[i];
            if (!item || !item.src) continue;
            const resolved = resolveSafeImageSrc(item.src);
            if (!resolved || seen.has(resolved)) continue;
            seen.add(resolved);
            valid.push({
                src: resolved,
                alt: String(item.alt || 'Hình ảnh thực tế tại Nhà Trọ Mèo 3T').trim()
            });
        }
        if (!valid.length) return '';

        const gridClass = valid.length === 1
            ? 'meo-chat-gallery-grid is-single'
            : 'meo-chat-gallery-grid';

        const cardsHtml = valid.map(function (img, idx) {
            const safeSrc = escapeHtml(img.src);
            const safeAlt = escapeHtml(img.alt);
            return [
                '<button type="button" class="meo-chat-gallery-item" data-chat-zoom="1" data-zoom-index="' + idx + '" data-zoom-src="' + safeSrc + '" data-zoom-alt="' + safeAlt + '" aria-label="Phóng to: ' + safeAlt + '">',
                '  <img src="' + safeSrc + '" alt="' + safeAlt + '" loading="lazy" decoding="async">',
                '  <span class="meo-chat-gallery-caption">' + safeAlt + '</span>',
                '</button>'
            ].join('');
        }).join('');

        const parts = ['<div class="meo-chat-gallery">'];
        if (labelText) {
            parts.push('<div class="meo-chat-gallery-head"><span class="meo-chat-gallery-label">' + escapeHtml(labelText) + '</span>');
            if (showMoreLink) {
                const moreHref = escapeHtml(new URL('goc-anh-thuc-te/', SITE_ROOT).href);
                parts.push('<a class="meo-chat-gallery-more" href="' + moreHref + '">Xem thêm ảnh &rarr;</a>');
            }
            parts.push('</div>');
        }
        parts.push('<div class="' + gridClass + '">' + cardsHtml + '</div>');
        parts.push('</div>');
        return parts.join('');
    }

    function detectFallbackMedia(rawQuery) {
        const norm = normalizeVi(rawQuery);
        if (!norm) return null;

        const mentionsShop = /(nha tro meo|3t|tiem|khach san|gui meo|dat phong|phong gui|bang gia|dia chi|ban do)/.test(norm);
        if (IS_WIKI_PAGE && !mentionsShop) {
            return null;
        }

        const asksPhoto = /(hinh|anh|xem|photo|picture|pic|thuc te|trong nhu|ra sao|the nao|review|quay|chup)/.test(norm);
        const asksRoom = /(phong|chuong|co so vat chat|khong gian|noi that|phong go|cua kinh|phong rieng)/.test(norm);
        const asksGarden = /(san choi|tam nang|khu vuon|vuon|leo treo|cat tree)/.test(norm);
        const asksPricing = /(bang gia|gia gui|combo|bao nhieu tien)/.test(norm);
        const asksSchedule = /(lich sinh hoat|gio an|lich cham)/.test(norm);
        const asksMap = /(ban do|duong di|dia chi|o dau|chi duong)/.test(norm);

        if (asksRoom) {
            return {
                label: 'Hình ảnh phòng thực tế tại Nhà Trọ Mèo 3T:',
                items: SHOP_MEDIA.rooms,
                showMoreLink: true
            };
        }
        if (asksGarden && (asksPhoto || mentionsShop)) {
            return {
                label: 'Không gian vui chơi & tắm nắng:',
                items: SHOP_MEDIA.garden,
                showMoreLink: true
            };
        }
        if (asksPricing && asksPhoto) {
            return {
                label: 'Bảng giá dịch vụ Nhà Trọ Mèo 3T:',
                items: SHOP_MEDIA.pricing,
                showMoreLink: false
            };
        }
        if (asksSchedule && asksPhoto) {
            return {
                label: 'Lịch sinh hoạt của các bé tại tiệm:',
                items: SHOP_MEDIA.schedule,
                showMoreLink: false
            };
        }
        if (asksMap && (asksPhoto || /ban do|chi duong/.test(norm))) {
            return {
                label: 'Bản đồ đường đi tới Nhà Trọ Mèo 3T:',
                items: SHOP_MEDIA.map,
                showMoreLink: false
            };
        }
        return null;
    }

    function formatInlineMarkdown(escapedLine) {
        // Strip any incomplete trailing markdown image syntax during streaming (e.g. "![Phòng gỗ](/images/...")
        let out = escapedLine.replace(/!\[[^\]]*\]\([^)]*$/, '').replace(/!\[[^\]]*$/, '');
        // Remove already-handled or inline markdown images (they are extracted into gallery blocks)
        out = out.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, '');
        out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, function (_m, label, rawUrl) {
            const safe = resolveSafeHref(rawUrl);
            if (!safe) return label;
            const external = safe.startsWith('https://') && !safe.startsWith(window.location.origin);
            const attrs = external ? ' target="_blank" rel="noopener noreferrer"' : '';
            return '<a href="' + escapeHtml(safe) + '"' + attrs + '>' + label + '</a>';
        });
        out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
        return out.trim();
    }

    function extractImagesFromLine(rawLine) {
        const found = [];
        const imgRe = /!\[([^\]]*)\]\(([^)\s]+)\)/g;
        let match;
        while ((match = imgRe.exec(rawLine)) !== null) {
            const safeSrc = resolveSafeImageSrc(match[2]);
            if (safeSrc) {
                found.push({ src: match[2].trim(), alt: match[1].trim() });
            }
        }
        return found;
    }

    function renderMarkdown(rawText) {
        const rawLines = String(rawText || '').split(/\r?\n/);
        const htmlParts = [];
        let inList = false;
        let pendingGallery = [];

        function flushGallery() {
            if (!pendingGallery.length) return;
            htmlParts.push(buildGalleryHtml(pendingGallery, '', false));
            pendingGallery = [];
        }

        for (let i = 0; i < rawLines.length; i += 1) {
            const rawLine = rawLines[i].trim();
            if (!rawLine) {
                if (inList) {
                    htmlParts.push('</ul>');
                    inList = false;
                }
                continue;
            }

            const lineImages = extractImagesFromLine(rawLine);
            const textWithoutImages = rawLine
                .replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, '')
                .replace(/!\[[^\]]*\]\([^)]*$/, '')
                .replace(/!\[[^\]]*$/, '')
                .trim();

            if (lineImages.length > 0 && !textWithoutImages) {
                if (inList) {
                    htmlParts.push('</ul>');
                    inList = false;
                }
                pendingGallery = pendingGallery.concat(lineImages);
                continue;
            }

            if (lineImages.length > 0) {
                pendingGallery = pendingGallery.concat(lineImages);
            }

            if (!textWithoutImages) {
                continue;
            }

            flushGallery();

            const escapedLine = escapeHtml(textWithoutImages);
            const bulletMatch = escapedLine.match(/^[-*•+]\s+(.*)$/);
            if (bulletMatch) {
                if (!inList) {
                    htmlParts.push('<ul>');
                    inList = true;
                }
                const formattedItem = formatInlineMarkdown(bulletMatch[1]);
                if (formattedItem) {
                    htmlParts.push('<li>' + formattedItem + '</li>');
                }
            } else {
                if (inList) {
                    htmlParts.push('</ul>');
                    inList = false;
                }
                const formattedPara = formatInlineMarkdown(escapedLine);
                if (formattedPara) {
                    htmlParts.push('<p>' + formattedPara + '</p>');
                }
            }
        }

        if (inList) {
            htmlParts.push('</ul>');
        }
        flushGallery();

        return htmlParts.join('') || '<p></p>';
    }

    // ===== STORAGE (NEVER PERSIST BASE64 IMAGES) =====
    function loadStoredMessages() {
        try {
            const raw = sessionStorage.getItem(STORAGE_KEY);
            if (!raw) return [];
            const parsed = JSON.parse(raw);
            if (!Array.isArray(parsed)) return [];
            return parsed.slice(-MAX_STORED_MESSAGES);
        } catch {
            return [];
        }
    }

    function saveStoredMessages() {
        try {
            const lightweight = messages.slice(-MAX_STORED_MESSAGES).map(function (m) {
                return {
                    role: m.role,
                    content: m.content,
                    sources: m.sources,
                    media: m.media
                };
            });
            sessionStorage.setItem(STORAGE_KEY, JSON.stringify(lightweight));
        } catch {
            // ignore storage quota errors
        }
    }

    // ===== UI CONSTRUCTION =====
    function ensureStylesheet() {
        if (document.querySelector('link[data-meo-chat-css]')) return;
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = CSS_URL;
        link.setAttribute('data-meo-chat-css', '1');
        document.head.appendChild(link);
    }

    function getStarterSuggestions() {
        const current = getCurrentPageTarget();
        if (IS_WIKI_PAGE) {
            return [
                { label: '📷 Tải ảnh nhận diện giống mèo', action: 'photo' },
                { label: 'Phân biệt Anh Lông Ngắn và Scottish Fold' },
                { label: 'Giống mèo nào ít rụng lông, dễ nuôi?' },
                { label: 'Mèo ta có những màu lông phổ biến nào?' }
            ];
        }
        if (current.section === 'cam-nang' && current.slug) {
            return [
                { label: 'Tóm tắt nhanh bài này giúp mình' },
                { label: '📷 Tải ảnh nhận diện giống mèo', action: 'photo' },
                { label: 'Giá gửi mèo tại Nhà Trọ Mèo 3T?' },
                { label: 'Mèo chưa tiêm phòng có gửi được không?' }
            ];
        }
        return [
            { label: '📷 Nhận diện giống mèo qua ảnh', action: 'photo' },
            { label: 'Xem hình ảnh phòng của tiệm' },
            { label: 'Giá gửi mèo tại Nhà Trọ Mèo 3T?' },
            { label: 'Mèo chưa tiêm phòng có gửi được không?' }
        ];
    }

    function createWidget() {
        ensureStylesheet();

        const fabLabel = IS_WIKI_PAGE ? 'Hỏi Wiki Mèo nhé!' : 'Hỏi Trợ lý 3T nhé!';
        const titleText = IS_WIKI_PAGE ? 'Trợ lý Wiki Mèo' : 'Trợ lý Mèo 3T';
        const subtitleText = IS_WIKI_PAGE
            ? 'Kiến thức mèo &amp; nhận diện ảnh'
            : 'Chăm sóc, gửi mèo &amp; nhận diện ảnh';
        const placeholderText = IS_WIKI_PAGE
            ? 'Hỏi Wiki Mèo hoặc gửi ảnh...'
            : 'Hỏi về mèo hoặc gửi ảnh...';

        const contactBarHtml = IS_WIKI_PAGE
            ? ''
            : [
                  '  <div class="meo-chat-contact-bar">',
                  '    <span>Cần đặt phòng nhanh?</span>',
                  '    <div class="meo-chat-contact-links">',
                  '      <a class="meo-chat-contact-pill fb" href="https://m.me/NhaTroMeo3T" target="_blank" rel="noopener noreferrer">Facebook</a>',
                  '      <a class="meo-chat-contact-pill zalo" href="https://zalo.me/0949527629" target="_blank" rel="noopener noreferrer">Zalo</a>',
                  '    </div>',
                  '  </div>'
              ].join('\n');

        const root = document.createElement('div');
        root.className = 'meo-chat-root';
        root.innerHTML = [
            '<button type="button" class="meo-chat-fab" id="meoChatFab" aria-label="Mở ' + titleText + '" aria-expanded="false" aria-controls="meoChatPanel">',
            '  <span class="meo-chat-fab-bubble" aria-hidden="true">',
            '    <span class="meo-chat-fab-dot"></span>',
            '    <span class="meo-chat-fab-label">' + fabLabel + '</span>',
            '  </span>',
            '  <span class="meo-chat-fab-mascot" aria-hidden="true">',
            '    <img class="meo-chat-fab-img" src="' + MASCOT_IMG_URL + '" width="78" height="106" alt="" loading="lazy" decoding="async">',
            '    <span class="meo-chat-fab-glint"></span>',
            '  </span>',
            '</button>',
            '<section class="meo-chat-panel" id="meoChatPanel" role="dialog" aria-label="' + titleText + '" aria-hidden="true">',
            '  <header class="meo-chat-header">',
            '    <div class="meo-chat-header-info">',
            '      <div class="meo-chat-avatar" aria-hidden="true"><img src="' + MASCOT_IMG_URL + '" width="38" height="51" alt="" loading="lazy" decoding="async"></div>',
            '      <div style="min-width:0">',
            '        <h2 class="meo-chat-title">' + titleText + '</h2>',
            '        <p class="meo-chat-subtitle">' + subtitleText + '</p>',
            '      </div>',
            '    </div>',
            '    <div class="meo-chat-header-actions">',
            '      <button type="button" class="meo-chat-icon-btn" id="meoChatReset" title="Cuộc trò chuyện mới" aria-label="Bắt đầu cuộc trò chuyện mới">',
            '        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>',
            '      </button>',
            '      <button type="button" class="meo-chat-icon-btn" id="meoChatClose" title="Đóng" aria-label="Đóng khung chat">',
            '        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>',
            '      </button>',
            '    </div>',
            '  </header>',
            '  <div class="meo-chat-messages" id="meoChatMessages" aria-live="polite"></div>',
            '  <div class="meo-chat-suggestions" id="meoChatSuggestions"></div>',
            contactBarHtml,
            '  <div class="meo-chat-attachment-preview" id="meoChatPreview" hidden>',
            '    <img class="meo-chat-preview-thumb" id="meoChatPreviewImg" alt="Ảnh mèo đã chọn">',
            '    <div class="meo-chat-preview-meta">',
            '      <span class="meo-chat-preview-name" id="meoChatPreviewName"></span>',
            '      <span class="meo-chat-preview-hint" id="meoChatPreviewHint">Sẵn sàng gửi để AI nhận diện</span>',
            '    </div>',
            '    <button type="button" class="meo-chat-preview-remove" id="meoChatPreviewRemove" aria-label="Gỡ ảnh đã chọn">&times;</button>',
            '  </div>',
            '  <form class="meo-chat-form" id="meoChatForm">',
            '    <input type="file" id="meoChatFileInput" accept="image/*" hidden aria-label="Tải ảnh bé mèo">',
            '    <button type="button" class="meo-chat-attach" id="meoChatAttach" title="Tải ảnh mèo để hỏi AI" aria-label="Tải ảnh mèo để hỏi AI">',
            '      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"/><circle cx="12" cy="13" r="3"/></svg>',
            '    </button>',
            '    <textarea class="meo-chat-input" id="meoChatInput" rows="1" maxlength="600" placeholder="' + placeholderText + '" aria-label="Nhập câu hỏi về mèo"></textarea>',
            '    <button type="submit" class="meo-chat-send" id="meoChatSend" aria-label="Gửi câu hỏi">',
            '      <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3.4 20.4 20.85 12.92c.81-.35.81-1.49 0-1.84L3.4 3.6c-.66-.29-1.39.2-1.39.91L2 9.12c0 .5.37.93.87.99L17 12 2.87 13.88c-.5.07-.87.5-.87 1l.01 4.61c0 .71.73 1.2 1.39.91z"/></svg>',
            '    </button>',
            '  </form>',
            '</section>',
            '<div class="meo-chat-lightbox" id="meoChatLightbox" role="dialog" aria-modal="true" aria-label="Xem ảnh phóng to" hidden>',
            '  <div class="meo-chat-lightbox-backdrop" data-lightbox-close="1"></div>',
            '  <div class="meo-chat-lightbox-dialog">',
            '    <button type="button" class="meo-chat-lightbox-close" id="meoChatLightboxClose" aria-label="Đóng ảnh">&times;</button>',
            '    <button type="button" class="meo-chat-lightbox-nav prev" id="meoChatLightboxPrev" aria-label="Ảnh trước">&#8249;</button>',
            '    <figure class="meo-chat-lightbox-figure">',
            '      <img id="meoChatLightboxImg" src="" alt="">',
            '      <figcaption id="meoChatLightboxCaption"></figcaption>',
            '    </figure>',
            '    <button type="button" class="meo-chat-lightbox-nav next" id="meoChatLightboxNext" aria-label="Ảnh tiếp theo">&#8250;</button>',
            '  </div>',
            '</div>'
        ].join('\n');

        document.body.appendChild(root);
        return {
            fab: document.getElementById('meoChatFab'),
            panel: document.getElementById('meoChatPanel'),
            closeBtn: document.getElementById('meoChatClose'),
            resetBtn: document.getElementById('meoChatReset'),
            messagesEl: document.getElementById('meoChatMessages'),
            suggestionsEl: document.getElementById('meoChatSuggestions'),
            previewEl: document.getElementById('meoChatPreview'),
            previewImg: document.getElementById('meoChatPreviewImg'),
            previewName: document.getElementById('meoChatPreviewName'),
            previewHint: document.getElementById('meoChatPreviewHint'),
            previewRemove: document.getElementById('meoChatPreviewRemove'),
            fileInput: document.getElementById('meoChatFileInput'),
            attachBtn: document.getElementById('meoChatAttach'),
            form: document.getElementById('meoChatForm'),
            input: document.getElementById('meoChatInput'),
            sendBtn: document.getElementById('meoChatSend'),
            lightbox: document.getElementById('meoChatLightbox'),
            lightboxImg: document.getElementById('meoChatLightboxImg'),
            lightboxCaption: document.getElementById('meoChatLightboxCaption'),
            lightboxClose: document.getElementById('meoChatLightboxClose'),
            lightboxPrev: document.getElementById('meoChatLightboxPrev'),
            lightboxNext: document.getElementById('meoChatLightboxNext')
        };
    }

    function appendFallbackMedia(bubble, mediaPack) {
        if (!mediaPack || !Array.isArray(mediaPack.items) || !mediaPack.items.length) return;
        // Skip fallback gallery if the AI response already rendered inline images
        if (bubble.querySelector('.meo-chat-gallery')) return;
        const galleryHtml = buildGalleryHtml(mediaPack.items, mediaPack.label, mediaPack.showMoreLink);
        if (!galleryHtml) return;
        const holder = document.createElement('div');
        holder.innerHTML = galleryHtml;
        const galleryEl = holder.firstElementChild;
        if (galleryEl) {
            const sourcesEl = bubble.querySelector('.meo-chat-sources');
            if (sourcesEl) {
                bubble.insertBefore(galleryEl, sourcesEl);
            } else {
                bubble.appendChild(galleryEl);
            }
        }
    }

    function appendMessageElement(messagesEl, role, text, sources, imageDataUrl, mediaPack) {
        const bubble = document.createElement('div');
        bubble.className = 'meo-chat-msg ' + (role === 'user' ? 'meo-chat-msg-user' : 'meo-chat-msg-bot');

        if (role === 'user') {
            if (imageDataUrl) {
                const img = document.createElement('img');
                img.className = 'meo-chat-msg-photo';
                img.src = imageDataUrl;
                img.alt = 'Ảnh bé mèo người dùng gửi';
                bubble.appendChild(img);
            }
            if (text) {
                const p = document.createElement('p');
                p.textContent = text;
                bubble.appendChild(p);
            }
        } else {
            bubble.innerHTML = renderMarkdown(text);
            appendFallbackMedia(bubble, mediaPack);
            appendSources(bubble, sources);
        }

        messagesEl.appendChild(bubble);
        messagesEl.scrollTop = messagesEl.scrollHeight;
        return bubble;
    }

    function appendSources(bubble, sources) {
        if (!Array.isArray(sources) || !sources.length) return;
        const existing = bubble.querySelector('.meo-chat-sources');
        if (existing) existing.remove();

        const wrap = document.createElement('div');
        wrap.className = 'meo-chat-sources';

        const label = document.createElement('span');
        label.className = 'meo-chat-sources-label';
        label.textContent = 'Trang tham khảo:';
        wrap.appendChild(label);

        sources.slice(0, 3).forEach(function (src) {
            if (!src || !src.slug || !src.title) return;
            const section = src.section === 'wiki-meo' ? 'wiki-meo' : 'cam-nang';
            const icon = section === 'wiki-meo' ? '🐱 ' : '📖 ';
            const a = document.createElement('a');
            a.className = 'meo-chat-source-link';
            a.href = new URL(section + '/' + src.slug, SITE_ROOT).href;
            a.textContent = icon + src.title;
            wrap.appendChild(a);
        });

        if (wrap.children.length > 1) {
            bubble.appendChild(wrap);
        }
    }

    function renderWelcome(ui) {
        ui.messagesEl.innerHTML = '';
        const welcomeText = IS_WIKI_PAGE
            ? 'Xin chào! 🐾 Mình là **Trợ lý Wiki Mèo**.\nBạn có thể **tải ảnh bé mèo** (nhấn nút máy ảnh bên dưới) để AI nhận diện giống, màu lông & tập tính, hoặc hỏi bất kỳ kiến thức nào về các giống mèo nhé!'
            : 'Xin chào Sen! 🐾 Mình là **Trợ lý Mèo 3T**.\nBạn có thể hỏi về chăm sóc, giống mèo, bảng giá gửi mèo hoặc **tải ảnh bé mèo** lên để AI nhận diện giống nhé!';
        appendMessageElement(ui.messagesEl, 'assistant', welcomeText);
    }

    function renderSuggestions(ui, onPick, onPhoto) {
        ui.suggestionsEl.innerHTML = '';
        if (messages.length > 0) {
            ui.suggestionsEl.style.display = 'none';
            return;
        }
        ui.suggestionsEl.style.display = 'flex';
        getStarterSuggestions().forEach(function (item) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'meo-chat-chip';
            btn.textContent = item.label;
            btn.addEventListener('click', function () {
                if (item.action === 'photo') {
                    onPhoto();
                } else {
                    onPick(item.label);
                }
            });
            ui.suggestionsEl.appendChild(btn);
        });
    }

    function buildOfflineFallbackReply(contextArticles) {
        const lines = [];
        if (IS_WIKI_PAGE) {
            lines.push('Trợ lý AI hiện đang tạm bận hoặc mất kết nối. Bạn có thể tra cứu trực tiếp trong [Danh mục Wiki Mèo](/wiki-meo/) hoặc [Cẩm nang nuôi mèo](/cam-nang/) bên dưới nhé!');
        } else {
            lines.push('Trợ lý AI hiện đang tạm bận hoặc mất kết nối. Bạn có thể xem nhanh tài liệu liên quan bên dưới hoặc nhắn trực tiếp [Facebook Nhà Trọ Mèo 3T](https://m.me/NhaTroMeo3T) / [Zalo 094 952 7629](https://zalo.me/0949527629) để được hỗ trợ ngay nhé!');
        }
        if (!contextArticles.length && !IS_WIKI_PAGE) {
            lines.push('- Xem [Wiki Mèo](/wiki-meo/) hoặc [Cẩm nang chăm sóc mèo](/cam-nang/)');
        }
        return lines.join('\n');
    }

    async function streamChatResponse(payload, onChunk) {
        const response = await fetch(API_ENDPOINT, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });

        const contentType = response.headers.get('Content-Type') || '';
        if (!response.ok) {
            let errMsg = '';
            try {
                const errJson = await response.json();
                errMsg = errJson && errJson.error ? errJson.error : '';
            } catch {
                // ignore parse errors
            }
            throw new Error(errMsg || ('HTTP ' + response.status));
        }

        if (contentType.includes('text/event-stream') && response.body) {
            const reader = response.body.getReader();
            const decoder = new TextDecoder('utf-8');
            let buffer = '';
            let fullText = '';

            while (true) {
                const { value, done } = await reader.read();
                if (done) break;
                buffer += decoder.decode(value, { stream: true });

                const lines = buffer.split(/\r?\n/);
                buffer = lines.pop() || '';

                for (let i = 0; i < lines.length; i += 1) {
                    const line = lines[i].trim();
                    if (!line.startsWith('data:')) continue;
                    const dataStr = line.slice(5).trim();
                    if (!dataStr || dataStr === '[DONE]') continue;
                    try {
                        const parsed = JSON.parse(dataStr);
                        const delta = parsed && parsed.choices && parsed.choices[0] && parsed.choices[0].delta;
                        if (delta && typeof delta.content === 'string') {
                            fullText += delta.content;
                            onChunk(fullText);
                        }
                    } catch {
                        // ignore partial/keepalive JSON lines
                    }
                }
            }
            return fullText;
        }

        const data = await response.json();
        const text = (data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content)
            || (data && data.reply)
            || '';
        onChunk(text);
        return text;
    }

    function autoResizeTextarea(el) {
        el.style.height = 'auto';
        const nextHeight = Math.min(el.scrollHeight, 112);
        el.style.height = nextHeight + 'px';
        el.style.overflowY = el.scrollHeight > 112 ? 'auto' : 'hidden';
    }

    function init() {
        if (document.getElementById('meoChatFab')) return;

        const ui = createWidget();
        messages = loadStoredMessages();
        let lightboxItems = [];
        let lightboxIndex = 0;

        function renderLightbox() {
            const current = lightboxItems[lightboxIndex];
            if (!current) return;
            ui.lightboxImg.src = current.src;
            ui.lightboxImg.alt = current.alt;
            ui.lightboxCaption.textContent = lightboxItems.length > 1
                ? (lightboxIndex + 1) + '/' + lightboxItems.length + ' • ' + current.alt
                : current.alt;
            const hasMultiple = lightboxItems.length > 1;
            ui.lightboxPrev.hidden = !hasMultiple;
            ui.lightboxNext.hidden = !hasMultiple;
        }

        function openLightbox(items, startIndex) {
            if (!Array.isArray(items) || !items.length) return;
            lightboxItems = items;
            lightboxIndex = Math.max(0, Math.min(startIndex || 0, items.length - 1));
            renderLightbox();
            ui.lightbox.hidden = false;
        }

        function closeLightbox() {
            ui.lightbox.hidden = true;
            ui.lightboxImg.removeAttribute('src');
            lightboxItems = [];
            lightboxIndex = 0;
        }

        function stepLightbox(delta) {
            if (lightboxItems.length < 2) return;
            lightboxIndex = (lightboxIndex + delta + lightboxItems.length) % lightboxItems.length;
            renderLightbox();
        }

        function clearPendingAttachment() {
            pendingAttachment = null;
            ui.previewEl.hidden = true;
            ui.previewImg.removeAttribute('src');
            ui.previewName.textContent = '';
            ui.fileInput.value = '';
        }

        function setPendingAttachment(att) {
            pendingAttachment = att;
            ui.previewImg.src = att.dataUrl;
            ui.previewName.textContent = att.name;
            ui.previewHint.textContent = 'Đã nén ~' + att.sizeKB + ' KB • Nhấn gửi để AI nhận diện';
            ui.previewEl.hidden = false;
        }

        function setOpen(nextState) {
            isOpen = nextState;
            ui.panel.classList.toggle('is-open', isOpen);
            ui.panel.setAttribute('aria-hidden', String(!isOpen));
            ui.fab.classList.toggle('is-open', isOpen);
            ui.fab.setAttribute('aria-expanded', String(isOpen));

            const isMobile = window.matchMedia('(max-width: 600px)').matches;
            document.body.classList.toggle('meo-chat-scroll-lock', isOpen && isMobile);

            if (isOpen) {
                loadKnowledge();
                ui.messagesEl.scrollTop = ui.messagesEl.scrollHeight;
                if (!isMobile) {
                    setTimeout(function () {
                        ui.input.focus();
                    }, 120);
                }
            }
        }

        function hydrateConversation() {
            renderWelcome(ui);
            messages.forEach(function (m) {
                appendMessageElement(ui.messagesEl, m.role, m.content, m.sources, '', m.media);
            });
            renderSuggestions(ui, handleSend, function () {
                ui.fileInput.click();
            });
        }

        async function attachFile(file, suggestedPrompt, autoSend) {
            if (!file) return;
            if (!isOpen) setOpen(true);

            try {
                const compressed = await compressImageFile(file);
                setPendingAttachment(compressed);
                if (suggestedPrompt && !ui.input.value.trim()) {
                    ui.input.value = suggestedPrompt;
                    autoResizeTextarea(ui.input);
                }
                if (autoSend && !isBusy) {
                    handleSend(ui.input.value);
                } else {
                    ui.input.focus();
                }
            } catch (err) {
                appendMessageElement(
                    ui.messagesEl,
                    'assistant',
                    err instanceof Error ? err.message : 'Không thể xử lý tệp ảnh này, bạn thử chọn ảnh khác nhé.'
                );
            }
        }

        async function handleSend(rawText) {
            const typedText = String(rawText || '').trim();
            const attachment = pendingAttachment;
            if ((!typedText && !attachment) || isBusy) return;

            const effectivePrompt = typedText || 'Hãy nhận diện giống mèo, màu lông và đặc điểm nổi bật của bé mèo trong ảnh này giúp mình nhé.';
            const historyLabel = attachment
                ? '[Đã gửi 1 ảnh mèo] ' + effectivePrompt
                : effectivePrompt;

            isBusy = true;
            ui.sendBtn.disabled = true;
            ui.attachBtn.disabled = true;
            ui.input.value = '';
            autoResizeTextarea(ui.input);
            clearPendingAttachment();

            const historyBefore = messages.slice(-6).map(function (m) {
                return { role: m.role, content: m.content };
            });

            messages.push({ role: 'user', content: historyLabel });
            saveStoredMessages();
            appendMessageElement(
                ui.messagesEl,
                'user',
                typedText || 'Nhận diện giống mèo trong ảnh giúp mình nhé!',
                null,
                attachment ? attachment.dataUrl : ''
            );
            renderSuggestions(ui, handleSend, function () {
                ui.fileInput.click();
            });

            const botBubble = document.createElement('div');
            botBubble.className = 'meo-chat-msg meo-chat-msg-bot';
            botBubble.innerHTML = '<div class="meo-chat-typing" aria-label="Đang trả lời"><span></span><span></span><span></span></div>';
            ui.messagesEl.appendChild(botBubble);
            ui.messagesEl.scrollTop = ui.messagesEl.scrollHeight;

            const knowledge = await loadKnowledge();
            const contextArticles = retrieveContextArticles(effectivePrompt, knowledge.all);
            const fallbackMedia = attachment ? null : detectFallbackMedia(effectivePrompt);

            if (!API_ENDPOINT) {
                const fallbackText = buildOfflineFallbackReply(contextArticles);
                botBubble.innerHTML = renderMarkdown(fallbackText);
                appendFallbackMedia(botBubble, fallbackMedia);
                appendSources(botBubble, contextArticles);
                messages.push({ role: 'assistant', content: fallbackText, sources: contextArticles, media: fallbackMedia });
                saveStoredMessages();
                isBusy = false;
                ui.sendBtn.disabled = false;
                ui.attachBtn.disabled = false;
                ui.messagesEl.scrollTop = ui.messagesEl.scrollHeight;
                return;
            }

            try {
                const requestBody = {
                    message: effectivePrompt,
                    history: historyBefore,
                    contextArticles: contextArticles,
                    wikiCatalog: knowledge.wikiCatalog,
                    currentPage: document.title || window.location.pathname,
                    mode: IS_WIKI_PAGE ? 'wiki' : 'default',
                    stream: true
                };
                if (attachment) {
                    requestBody.image = attachment.dataUrl;
                }

                const replyText = await streamChatResponse(requestBody, function (partial) {
                    botBubble.innerHTML = renderMarkdown(partial);
                    ui.messagesEl.scrollTop = ui.messagesEl.scrollHeight;
                });

                const finalReply = (replyText || '').trim() || buildOfflineFallbackReply(contextArticles);
                botBubble.innerHTML = renderMarkdown(finalReply);
                const usedFallbackMedia = !botBubble.querySelector('.meo-chat-gallery') ? fallbackMedia : null;
                if (usedFallbackMedia) {
                    appendFallbackMedia(botBubble, usedFallbackMedia);
                }
                // Only attach automatic RAG source cards on text queries (for photo queries, AI cites exact Wiki links inline)
                if (!attachment) {
                    appendSources(botBubble, contextArticles);
                }
                messages.push({
                    role: 'assistant',
                    content: finalReply,
                    sources: attachment ? [] : contextArticles,
                    media: usedFallbackMedia
                });
                saveStoredMessages();
            } catch (err) {
                const customErr = err instanceof Error && err.message && !err.message.startsWith('HTTP ')
                    ? err.message
                    : buildOfflineFallbackReply(contextArticles);
                botBubble.innerHTML = renderMarkdown(customErr);
                if (fallbackMedia) {
                    appendFallbackMedia(botBubble, fallbackMedia);
                }
                if (!attachment) {
                    appendSources(botBubble, contextArticles);
                }
                messages.push({ role: 'assistant', content: customErr, sources: [], media: fallbackMedia });
                saveStoredMessages();
            } finally {
                isBusy = false;
                ui.sendBtn.disabled = false;
                ui.attachBtn.disabled = false;
                ui.messagesEl.scrollTop = ui.messagesEl.scrollHeight;
            }
        }

        ui.fab.addEventListener('click', function () {
            setOpen(!isOpen);
        });

        ui.closeBtn.addEventListener('click', function () {
            setOpen(false);
        });

        ui.resetBtn.addEventListener('click', function () {
            messages = [];
            clearPendingAttachment();
            saveStoredMessages();
            hydrateConversation();
        });

        ui.attachBtn.addEventListener('click', function () {
            if (!isBusy) ui.fileInput.click();
        });

        ui.fileInput.addEventListener('change', function () {
            const file = ui.fileInput.files && ui.fileInput.files[0];
            if (file) {
                attachFile(file, '', false);
            }
        });

        ui.previewRemove.addEventListener('click', clearPendingAttachment);

        // Allow pasting an image directly into the chat input
        ui.input.addEventListener('paste', function (e) {
            const items = e.clipboardData && e.clipboardData.items;
            if (!items) return;
            for (let i = 0; i < items.length; i += 1) {
                if (items[i].type && items[i].type.startsWith('image/')) {
                    const file = items[i].getAsFile();
                    if (file) {
                        e.preventDefault();
                        attachFile(file, '', false);
                        return;
                    }
                }
            }
        });

        ui.form.addEventListener('submit', function (e) {
            e.preventDefault();
            handleSend(ui.input.value);
        });

        ui.input.addEventListener('input', function () {
            autoResizeTextarea(ui.input);
        });

        ui.input.addEventListener('keydown', function (e) {
            if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleSend(ui.input.value);
            }
        });

        ui.messagesEl.addEventListener('click', function (e) {
            const btn = e.target && e.target.closest ? e.target.closest('[data-chat-zoom="1"]') : null;
            if (!btn) return;
            const gallery = btn.closest('.meo-chat-gallery');
            const buttons = gallery ? Array.prototype.slice.call(gallery.querySelectorAll('[data-chat-zoom="1"]')) : [btn];
            const items = buttons.map(function (b) {
                return {
                    src: b.getAttribute('data-zoom-src') || '',
                    alt: b.getAttribute('data-zoom-alt') || ''
                };
            }).filter(function (item) { return Boolean(item.src); });
            const startIdx = Math.max(0, buttons.indexOf(btn));
            openLightbox(items, startIdx);
        });

        ui.lightboxClose.addEventListener('click', closeLightbox);
        ui.lightboxPrev.addEventListener('click', function () { stepLightbox(-1); });
        ui.lightboxNext.addEventListener('click', function () { stepLightbox(1); });
        ui.lightbox.addEventListener('click', function (e) {
            if (e.target && e.target.getAttribute && e.target.getAttribute('data-lightbox-close') === '1') {
                closeLightbox();
            }
        });

        document.addEventListener('keydown', function (e) {
            if (!ui.lightbox.hidden) {
                if (e.key === 'Escape') {
                    closeLightbox();
                } else if (e.key === 'ArrowLeft') {
                    stepLightbox(-1);
                } else if (e.key === 'ArrowRight') {
                    stepLightbox(1);
                }
                return;
            }
            if (e.key === 'Escape' && isOpen) {
                setOpen(false);
            }
        });

        // Public API for Wiki Mèo inline photo triggers
        window.NhaTroMeo3TChat = {
            open: function () {
                setOpen(true);
            },
            openPhotoPicker: function (suggestedPrompt) {
                setOpen(true);
                if (suggestedPrompt && !ui.input.value.trim()) {
                    ui.input.value = suggestedPrompt;
                    autoResizeTextarea(ui.input);
                }
                ui.fileInput.click();
            },
            openWithFile: function (file, suggestedPrompt) {
                attachFile(file, suggestedPrompt || '', true);
            }
        };

        hydrateConversation();

        // Process any photo selected from Wiki Mèo before script finished booting
        if (window.__NHATROMEO3T_PENDING_PHOTO && window.__NHATROMEO3T_PENDING_PHOTO.file) {
            const pending = window.__NHATROMEO3T_PENDING_PHOTO;
            window.__NHATROMEO3T_PENDING_PHOTO = null;
            attachFile(pending.file, pending.prompt || '', true);
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
