(function () {
    'use strict';

    // ===== MOBILE NAV TOGGLE =====
    const mobileToggle = document.getElementById('mobileToggle');
    const navLinks = document.getElementById('navLinks');
    if (mobileToggle && navLinks) {
        mobileToggle.addEventListener('click', function () {
            navLinks.classList.toggle('active');
        });
    }

    // ===== ELEMENTS =====
    const blogGrid = document.getElementById('blogGrid');
    const searchForm = document.getElementById('blogSearchForm');
    const searchInput = document.getElementById('blogSearchInput');
    const searchClear = document.getElementById('blogSearchClear');
    const searchStatus = document.getElementById('searchStatus');
    const searchEmpty = document.getElementById('searchEmpty');
    const searchEmptyText = document.getElementById('searchEmptyText');
    const searchEmptyActions = document.getElementById('searchEmptyActions');
    const filterButtons = Array.from(document.querySelectorAll('.filter-btn'));
    const suggestionChips = Array.from(document.querySelectorAll('.search-chip'));

    if (!blogGrid) return;

    const STOPWORDS = new Set([
        'la', 'gi', 'co', 'khong', 'ko', 'sao', 'cho', 'cua', 'va', 'voi',
        'bi', 'khi', 'de', 'nhu', 'the', 'nao', 'o', 'dau', 'tai', 'bao',
        'nhieu', 'phai', 'lam', 'duoc', 'nen', 'hay', 'thi', 'ma', 'cac',
        'nhung', 'mot', 've', 'trong', 'ra', 'vao', 'len', 'xuong', 'be', 'nha'
    ]);

    const categoryLabels = new Map();
    filterButtons.forEach(function (btn) {
        categoryLabels.set(btn.dataset.category, btn.textContent.trim());
    });

    // ===== VIETNAMESE NORMALIZATION & HIGHLIGHT MAPPING =====
    function normalizeChar(ch) {
        if (ch === 'đ' || ch === 'Đ') return 'd';
        return ch.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    }

    function normalizeVi(str) {
        if (!str) return '';
        return str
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
            if (part && !seen.has(part)) {
                seen.add(part);
                tokens.push(part);
            }
        });
        return tokens;
    }

    /**
     * Build a normalized string and parallel span array mapping each normalized
     * character back to [startIdx, endIdx) in the original string. Preserves
     * Vietnamese accents and handles combining marks cleanly.
     */
    function buildNormalizedMap(text) {
        const chars = [];
        const spans = [];
        let lastWasSpace = true;

        for (let i = 0; i < text.length; i += 1) {
            const raw = text[i];

            // Handle already-decomposed combining marks attached to the previous char.
            if (/[\u0300-\u036f]/.test(raw)) {
                if (spans.length > 0 && !lastWasSpace) {
                    spans[spans.length - 1][1] = i + 1;
                }
                continue;
            }

            const base = normalizeChar(raw);
            if (/^[a-z0-9]+$/.test(base)) {
                for (let j = 0; j < base.length; j += 1) {
                    chars.push(base[j]);
                    spans.push([i, i + 1]);
                }
                lastWasSpace = false;
            } else if (!lastWasSpace) {
                chars.push(' ');
                spans.push([i, i + 1]);
                lastWasSpace = true;
            }
        }

        while (chars.length > 0 && chars[chars.length - 1] === ' ') {
            chars.pop();
            spans.pop();
        }

        return {
            norm: chars.join(''),
            spans: spans
        };
    }

    function isWordChar(ch) {
        return ch !== undefined && ch !== '' && ch !== ' ';
    }

    function findTokenRangesInNorm(norm, tokens) {
        const ranges = [];
        if (!norm || !tokens || tokens.length === 0) return ranges;

        tokens.forEach(function (tok) {
            if (!tok) return;
            let fromIdx = 0;
            while (fromIdx < norm.length) {
                const idx = norm.indexOf(tok, fromIdx);
                if (idx === -1) break;
                const before = idx > 0 ? norm[idx - 1] : '';
                const isWordStart = !isWordChar(before);

                if (tok.length < 5) {
                    if (isWordStart) {
                        ranges.push([idx, idx + tok.length]);
                        fromIdx = idx + tok.length;
                    } else {
                        fromIdx = idx + 1;
                    }
                } else {
                    ranges.push([idx, idx + tok.length]);
                    fromIdx = idx + tok.length;
                }
            }
        });

        return ranges;
    }

    function mergeIntervals(intervals) {
        if (intervals.length <= 1) return intervals;
        intervals.sort(function (a, b) {
            return a[0] - b[0] || a[1] - b[1];
        });
        const merged = [intervals[0].slice()];
        for (let i = 1; i < intervals.length; i += 1) {
            const curr = intervals[i];
            const prev = merged[merged.length - 1];
            if (curr[0] <= prev[1]) {
                prev[1] = Math.max(prev[1], curr[1]);
            } else {
                merged.push(curr.slice());
            }
        }
        return merged;
    }

    function renderHighlighted(element, originalText, tokens) {
        if (!element) return;
        element.textContent = '';

        if (!originalText) return;
        if (!tokens || tokens.length === 0) {
            element.textContent = originalText;
            return;
        }

        const mapped = buildNormalizedMap(originalText);
        const normRanges = findTokenRangesInNorm(mapped.norm, tokens);
        if (normRanges.length === 0) {
            element.textContent = originalText;
            return;
        }

        const origRanges = normRanges.map(function (r) {
            return [mapped.spans[r[0]][0], mapped.spans[r[1] - 1][1]];
        });
        const merged = mergeIntervals(origRanges);

        const frag = document.createDocumentFragment();
        let cursor = 0;
        merged.forEach(function (range) {
            if (range[0] > cursor) {
                frag.appendChild(document.createTextNode(originalText.slice(cursor, range[0])));
            }
            const mark = document.createElement('mark');
            mark.className = 'search-highlight';
            mark.textContent = originalText.slice(range[0], range[1]);
            frag.appendChild(mark);
            cursor = range[1];
        });
        if (cursor < originalText.length) {
            frag.appendChild(document.createTextNode(originalText.slice(cursor)));
        }
        element.appendChild(frag);
    }

    function extractSnippet(content, tokens) {
        if (!content || !tokens || tokens.length === 0) return '';
        const mapped = buildNormalizedMap(content);
        const ranges = findTokenRangesInNorm(mapped.norm, tokens);
        if (ranges.length === 0) return '';

        ranges.sort(function (a, b) {
            return a[0] - b[0];
        });
        const firstRange = ranges[0];
        const matchStart = mapped.spans[firstRange[0]][0];
        const windowSize = 130;
        const lead = 42;

        let start = Math.max(0, matchStart - lead);
        let end = Math.min(content.length, start + windowSize);
        if (end === content.length) {
            start = Math.max(0, end - windowSize);
        }

        // Trim to word boundaries so words aren't cut in half.
        if (start > 0) {
            const nextSpace = content.indexOf(' ', start);
            if (nextSpace !== -1 && nextSpace < matchStart) {
                start = nextSpace + 1;
            }
        }
        if (end < content.length) {
            const prevSpace = content.lastIndexOf(' ', end);
            if (prevSpace > matchStart + 10) {
                end = prevSpace;
            }
        }

        const prefix = start > 0 ? '…' : '';
        const suffix = end < content.length ? '…' : '';
        return prefix + content.slice(start, end).trim() + suffix;
    }

    // ===== MATCHING & SCORING =====
    function evaluateToken(haystackNorm, tok) {
        if (!haystackNorm || !tok) return 0; // 0=miss, 1=substring, 2=word-start, 3=whole-word
        let best = 0;
        let fromIdx = 0;
        while (fromIdx < haystackNorm.length) {
            const idx = haystackNorm.indexOf(tok, fromIdx);
            if (idx === -1) break;
            const before = idx > 0 ? haystackNorm[idx - 1] : '';
            const after = idx + tok.length < haystackNorm.length ? haystackNorm[idx + tok.length] : '';
            const wordStart = !isWordChar(before);
            const wordEnd = !isWordChar(after);

            if (wordStart && wordEnd) {
                return 3;
            }
            if (wordStart) {
                best = Math.max(best, 2);
            } else if (tok.length >= 5) {
                best = Math.max(best, 1);
            }
            fromIdx = idx + 1;
        }
        return best;
    }

    function matchAndScore(item, normQuery, rawLower, tokens) {
        if (tokens.length === 0) return { matched: true, score: 0 };

        for (let i = 0; i < tokens.length; i += 1) {
            if (evaluateToken(item.allTextNorm, tokens[i]) === 0) {
                return { matched: false, score: 0 };
            }
        }

        let score = 0;

        if (normQuery && item.titleNorm.includes(normQuery)) {
            score += 100;
            if (rawLower && item.titleLower.includes(rawLower)) {
                score += 15;
            }
        }

        const allInTitle = tokens.every(function (t) {
            return evaluateToken(item.titleNorm, t) > 0;
        });
        if (allInTitle) score += 60;

        if (normQuery && (item.headingsNorm.includes(normQuery) || item.keywordsNorm.includes(normQuery))) {
            score += 50;
        }
        if (normQuery && item.descNorm.includes(normQuery)) {
            score += 40;
        }
        if (normQuery && item.contentNorm.includes(normQuery)) {
            score += 25;
        }

        // Reward how many distinct query tokens match in title (handles partial title matches
        // like conversational queries where a filler word like "phai" is still in the query).
        let titleTokenHits = 0;
        let headingTokenHits = 0;
        tokens.forEach(function (tok) {
            const mTitle = evaluateToken(item.titleNorm, tok);
            const mHeadings = evaluateToken(item.headingsNorm, tok);
            const mKeywords = evaluateToken(item.keywordsNorm, tok);
            const mDesc = evaluateToken(item.descNorm, tok);
            const mCat = evaluateToken(item.catNorm, tok);
            const mSlug = evaluateToken(item.slugNorm, tok);
            const mContent = evaluateToken(item.contentNorm, tok);

            if (mTitle) {
                titleTokenHits += 1;
                score += 18 + (mTitle === 3 ? 4 : 0);
            }
            if (mHeadings) {
                headingTokenHits += 1;
                score += 10 + (mHeadings === 3 ? 4 : 0);
            }
            if (mKeywords) score += 10 + (mKeywords === 3 ? 4 : 0);
            if (mDesc) score += 8 + (mDesc === 3 ? 4 : 0);
            if (mCat) score += 6 + (mCat === 3 ? 4 : 0);
            if (mSlug) score += 5 + (mSlug === 3 ? 4 : 0);
            if (mContent) score += 3 + (mContent === 3 ? 4 : 0);
        });

        if (titleTokenHits >= 2) score += titleTokenHits * 10;
        if (headingTokenHits >= 2) score += headingTokenHits * 5;

        return { matched: true, score: score };
    }

    // ===== DOM INDEXING =====
    function rebuildSearchFields(item) {
        const headingsJoined = item.headings.join(' ');
        const keywordsJoined = item.keywords.trim();

        item.titleLower = item.title.toLowerCase();
        item.titleNorm = normalizeVi(item.title);
        item.descNorm = normalizeVi(item.description);
        item.catNorm = normalizeVi(item.categoryLabel);
        item.slugNorm = normalizeVi(item.slug.replace(/\.html$/i, '').replace(/[-_]+/g, ' '));
        item.keywordsNorm = normalizeVi(keywordsJoined);
        item.headingsNorm = normalizeVi(headingsJoined);
        item.contentNorm = normalizeVi(item.content);
        item.allTextNorm = [
            item.titleNorm,
            item.descNorm,
            item.catNorm,
            item.slugNorm,
            item.keywordsNorm,
            item.headingsNorm,
            item.contentNorm
        ].filter(Boolean).join(' ');
    }

    const items = Array.from(blogGrid.querySelectorAll('.blog-card')).map(function (el, idx) {
        const titleLink = el.querySelector('h2 a, h3 a');
        const excerptEl = el.querySelector('.blog-card-body > p');
        const badgeEl = el.querySelector('.blog-badge');
        const bodyEl = el.querySelector('.blog-card-body');
        const readMoreEl = el.querySelector('.blog-read-more');
        const rawHref = titleLink ? (titleLink.getAttribute('href') || '') : '';
        const slug = (rawHref.split(/[?#]/)[0].split('/').pop() || '').replace(/\.html$/i, '');
        const title = titleLink ? titleLink.textContent.trim() : '';
        const description = excerptEl ? excerptEl.textContent.trim() : '';
        const category = (el.dataset.category || '').trim();
        const categoryLabel = badgeEl ? badgeEl.textContent.trim() : '';
        const domKeywords = (el.dataset.keywords || '').trim();

        const item = {
            el: el,
            bodyEl: bodyEl,
            readMoreEl: readMoreEl,
            titleLink: titleLink,
            excerptEl: excerptEl,
            originalIndex: idx,
            slug: slug,
            category: category,
            categoryLabel: categoryLabel,
            title: title,
            description: description,
            domKeywords: domKeywords,
            keywords: domKeywords,
            headings: [],
            content: '',
            titleLower: '',
            titleNorm: '',
            descNorm: '',
            catNorm: '',
            slugNorm: '',
            keywordsNorm: '',
            headingsNorm: '',
            contentNorm: '',
            allTextNorm: ''
        };

        rebuildSearchFields(item);
        return item;
    });

    // ===== STATE & URL SYNC =====
    let activeCategory = 'all';
    let currentQuery = '';
    let urlSyncTimer = null;

    function syncUrl(immediate) {
        if (!window.history || !window.history.replaceState) return;
        const doReplace = function () {
            const params = new URLSearchParams(window.location.search);
            const trimmed = currentQuery.trim();
            if (trimmed) {
                params.set('q', trimmed);
            } else {
                params.delete('q');
            }
            if (activeCategory && activeCategory !== 'all') {
                params.set('cat', activeCategory);
            } else {
                params.delete('cat');
            }
            const qs = params.toString();
            const nextUrl = window.location.pathname + (qs ? '?' + qs : '') + window.location.hash;
            window.history.replaceState(null, '', nextUrl);
        };

        if (urlSyncTimer) clearTimeout(urlSyncTimer);
        if (immediate) {
            doReplace();
        } else {
            urlSyncTimer = setTimeout(doReplace, 150);
        }
    }

    function setActiveCategoryButton(cat) {
        filterButtons.forEach(function (btn) {
            const isActive = btn.dataset.category === cat;
            btn.classList.toggle('active', isActive);
            btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
        });
    }

    function removeSnippet(item) {
        if (!item.bodyEl) return;
        const existing = item.bodyEl.querySelector('.blog-card-snippet');
        if (existing) existing.remove();
    }

    function renderSnippet(item, snippetText, tokens) {
        removeSnippet(item);
        if (!item.bodyEl || !snippetText) return;

        const p = document.createElement('p');
        p.className = 'blog-card-snippet';

        const label = document.createElement('strong');
        label.textContent = 'Trong bài: ';
        p.appendChild(label);

        const span = document.createElement('span');
        renderHighlighted(span, snippetText, tokens);
        p.appendChild(span);

        if (item.readMoreEl) {
            item.bodyEl.insertBefore(p, item.readMoreEl);
        } else {
            item.bodyEl.appendChild(p);
        }
    }

    function resetAllFilters() {
        currentQuery = '';
        activeCategory = 'all';
        if (searchInput) searchInput.value = '';
        setActiveCategoryButton('all');
        applyFilters();
        syncUrl(true);
    }

    function applyFilters() {
        const rawQuery = currentQuery.trim();
        const rawLower = rawQuery.toLowerCase();
        const normQuery = normalizeVi(rawQuery);
        const baseTokens = tokenize(normQuery);
        const isSearching = baseTokens.length > 0;

        if (searchClear) {
            searchClear.hidden = rawQuery.length === 0;
        }

        let effectiveTokens = baseTokens;
        let usedRelaxed = false;
        let allMatches = [];

        if (isSearching) {
            const meaningful = baseTokens.filter(function (t) {
                return !STOPWORDS.has(t);
            });
            const hasStopwords = meaningful.length > 0 && meaningful.length < baseTokens.length;

            // For conversational queries containing Vietnamese filler words (e.g. "mèo bị rụng lông phải làm sao"),
            // match on the meaningful content tokens first so articles matching the core topic aren't dropped
            // just because a filler word like "phải" or "sao" doesn't appear verbatim.
            if (hasStopwords) {
                const meaningfulQuery = meaningful.join(' ');
                const strictHits = new Set();
                items.forEach(function (item) {
                    const strictRes = matchAndScore(item, normQuery, rawLower, baseTokens);
                    if (strictRes.matched) strictHits.add(item);
                });

                items.forEach(function (item) {
                    const res = matchAndScore(item, meaningfulQuery, '', meaningful);
                    if (res.matched) {
                        const bonus = strictHits.has(item) ? 10 : 0;
                        allMatches.push({ item: item, score: res.score + bonus });
                    }
                });

                if (allMatches.length > 0) {
                    effectiveTokens = meaningful;
                    usedRelaxed = allMatches.length > strictHits.size;
                }
            } else {
                items.forEach(function (item) {
                    const res = matchAndScore(item, normQuery, rawLower, baseTokens);
                    if (res.matched) {
                        allMatches.push({ item: item, score: res.score });
                    }
                });
            }
        } else {
            allMatches = items.map(function (item) {
                return { item: item, score: 0 };
            });
        }

        const totalMatchingAllCategories = allMatches.length;
        const visibleMatches = allMatches.filter(function (entry) {
            return activeCategory === 'all' || entry.item.category === activeCategory;
        });

        if (isSearching) {
            visibleMatches.sort(function (a, b) {
                return b.score - a.score || a.item.originalIndex - b.item.originalIndex;
            });
        } else {
            visibleMatches.sort(function (a, b) {
                return a.item.originalIndex - b.item.originalIndex;
            });
        }

        const visibleSet = new Set(visibleMatches.map(function (e) {
            return e.item;
        }));

        // Update card visibility, highlights, and snippets.
        items.forEach(function (item) {
            const isVisible = visibleSet.has(item);
            item.el.style.display = isVisible ? 'flex' : 'none';

            if (!isSearching) {
                if (item.titleLink) item.titleLink.textContent = item.title;
                if (item.excerptEl) item.excerptEl.textContent = item.description;
                removeSnippet(item);
                return;
            }

            if (isVisible) {
                renderHighlighted(item.titleLink, item.title, effectiveTokens);
                renderHighlighted(item.excerptEl, item.description, effectiveTokens);

                const titleDescNorm = item.titleNorm + ' ' + item.descNorm;
                const missingFromCard = effectiveTokens.filter(function (tok) {
                    return evaluateToken(titleDescNorm, tok) === 0;
                });

                if (missingFromCard.length > 0 && item.content) {
                    const snippet = extractSnippet(item.content, missingFromCard);
                    renderSnippet(item, snippet, effectiveTokens);
                } else {
                    removeSnippet(item);
                }
            } else {
                removeSnippet(item);
            }
        });

        // Reorder cards in DOM cleanly.
        const orderedItems = isSearching
            ? visibleMatches.map(function (e) { return e.item; }).concat(
                items.filter(function (it) { return !visibleSet.has(it); })
            )
            : items.slice().sort(function (a, b) {
                return a.originalIndex - b.originalIndex;
            });

        const frag = document.createDocumentFragment();
        orderedItems.forEach(function (item) {
            frag.appendChild(item.el);
        });
        blogGrid.appendChild(frag);

        // Update search status bar.
        if (searchStatus) {
            if (!isSearching) {
                searchStatus.hidden = true;
                searchStatus.textContent = '';
            } else {
                searchStatus.hidden = false;
                searchStatus.textContent = '';

                const msg = document.createElement('span');
                const catName = categoryLabels.get(activeCategory) || '';
                if (visibleMatches.length === 0) {
                    msg.textContent = 'Không tìm thấy bài viết nào cho "' + rawQuery + '"';
                } else {
                    let text = 'Tìm thấy ' + visibleMatches.length + ' bài viết cho "' + rawQuery + '"';
                    if (activeCategory !== 'all' && catName) {
                        text += ' trong mục "' + catName + '"';
                    }
                    if (usedRelaxed) {
                        text += ' (đã mở rộng từ khóa liên quan)';
                    }
                    msg.textContent = text;
                }
                searchStatus.appendChild(msg);

                const resetBtn = document.createElement('button');
                resetBtn.type = 'button';
                resetBtn.className = 'search-reset-btn';
                resetBtn.textContent = 'Xóa tìm kiếm';
                resetBtn.addEventListener('click', resetAllFilters);
                searchStatus.appendChild(resetBtn);
            }
        }

        // Update empty state.
        if (searchEmpty) {
            if (visibleMatches.length === 0) {
                searchEmpty.hidden = false;
                if (searchEmptyActions) searchEmptyActions.textContent = '';

                const catName = categoryLabels.get(activeCategory) || '';
                if (isSearching && activeCategory !== 'all' && totalMatchingAllCategories > 0) {
                    if (searchEmptyText) {
                        searchEmptyText.textContent =
                            'Không có bài viết trong mục "' + catName +
                            '", nhưng có ' + totalMatchingAllCategories +
                            ' kết quả ở các chủ đề khác.';
                    }
                    if (searchEmptyActions) {
                        const showAllBtn = document.createElement('button');
                        showAllBtn.type = 'button';
                        showAllBtn.className = 'filter-btn active';
                        showAllBtn.textContent = 'Xem tất cả ' + totalMatchingAllCategories + ' kết quả';
                        showAllBtn.addEventListener('click', function () {
                            activeCategory = 'all';
                            setActiveCategoryButton('all');
                            applyFilters();
                            syncUrl(true);
                        });
                        searchEmptyActions.appendChild(showAllBtn);
                    }
                } else {
                    if (searchEmptyText) {
                        searchEmptyText.textContent = isSearching
                            ? 'Không tìm thấy bài viết phù hợp với "' + rawQuery + '". Hãy thử từ khóa ngắn hơn hoặc chọn gợi ý bên dưới.'
                            : 'Chưa có bài viết nào trong chủ đề này.';
                    }
                }

                if (searchEmptyActions) {
                    const resetAllBtn = document.createElement('button');
                    resetAllBtn.type = 'button';
                    resetAllBtn.className = 'filter-btn';
                    resetAllBtn.textContent = 'Xem tất cả bài viết';
                    resetAllBtn.addEventListener('click', resetAllFilters);
                    searchEmptyActions.appendChild(resetAllBtn);
                }
            } else {
                searchEmpty.hidden = true;
            }
        }
    }

    // ===== EVENT LISTENERS =====
    filterButtons.forEach(function (btn) {
        btn.addEventListener('click', function () {
            activeCategory = btn.dataset.category || 'all';
            setActiveCategoryButton(activeCategory);
            applyFilters();
            syncUrl(true);
        });
    });

    if (searchForm) {
        searchForm.addEventListener('submit', function (e) {
            e.preventDefault();
            currentQuery = searchInput ? searchInput.value : '';
            applyFilters();
            syncUrl(true);
        });
    }

    if (searchInput) {
        searchInput.addEventListener('input', function () {
            currentQuery = searchInput.value;
            applyFilters();
            syncUrl(false);
        });

        searchInput.addEventListener('keydown', function (e) {
            if (e.key === 'Escape' && searchInput.value) {
                e.preventDefault();
                currentQuery = '';
                searchInput.value = '';
                applyFilters();
                syncUrl(true);
            }
        });
    }

    if (searchClear) {
        searchClear.addEventListener('click', function () {
            currentQuery = '';
            if (searchInput) {
                searchInput.value = '';
                searchInput.focus();
            }
            applyFilters();
            syncUrl(true);
        });
    }

    suggestionChips.forEach(function (chip) {
        chip.addEventListener('click', function () {
            const q = chip.dataset.query || chip.textContent.trim();
            currentQuery = q;
            if (searchInput) {
                searchInput.value = q;
                searchInput.focus();
            }
            applyFilters();
            syncUrl(true);
        });
    });

    // ===== INITIAL URL PARAMS =====
    try {
        const params = new URLSearchParams(window.location.search);
        const initialQ = params.get('q');
        const initialCat = params.get('cat');

        if (initialCat && categoryLabels.has(initialCat)) {
            activeCategory = initialCat;
        }
        setActiveCategoryButton(activeCategory);

        if (initialQ) {
            currentQuery = initialQ;
            if (searchInput) searchInput.value = initialQ;
        }
    } catch (_) {
        // Ignore malformed URLs safely.
    }

    applyFilters();

    // ===== ASYNC FULL-TEXT INDEX ENRICHMENT =====
    if (typeof window.fetch === 'function') {
        fetch('search-index.json', { cache: 'default' })
            .then(function (res) {
                if (!res.ok) throw new Error('HTTP ' + res.status);
                return res.json();
            })
            .then(function (data) {
                if (!data || !Array.isArray(data.articles)) return;
                const bySlug = new Map();
                data.articles.forEach(function (entry) {
                    if (entry && entry.slug) {
                        bySlug.set(entry.slug.replace(/\.html$/i, ''), entry);
                    }
                });

                let enrichedCount = 0;
                items.forEach(function (item) {
                    const entry = bySlug.get(item.slug);
                    if (!entry) return;
                    if (Array.isArray(entry.headings)) {
                        item.headings = entry.headings;
                    }
                    if (typeof entry.content === 'string') {
                        item.content = entry.content;
                    }
                    const mergedKeywords = [item.domKeywords, entry.keywords || '']
                        .filter(Boolean)
                        .join(' ');
                    item.keywords = mergedKeywords;
                    rebuildSearchFields(item);
                    enrichedCount += 1;
                });

                if (enrichedCount > 0 && currentQuery.trim()) {
                    applyFilters();
                }
            })
            .catch(function () {
                // Silent fallback to DOM-only search (e.g. file:// or offline).
            });
    }
})();
