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

    // ===== AI PHOTO TRIGGER HOOKS (WORKS ON HUB & BREED PAGES) =====
    const aiFileInput = document.getElementById('wikiAiPhotoInput');
    const aiTriggerBtns = Array.from(document.querySelectorAll('[data-wiki-ai-photo]'));

    function triggerPhotoChatWithFile(file, defaultPrompt) {
        if (window.NhaTroMeo3TChat && typeof window.NhaTroMeo3TChat.openWithFile === 'function') {
            window.NhaTroMeo3TChat.openWithFile(file, defaultPrompt);
            return;
        }
        // If chatbot script hasn't finished initializing yet, queue it briefly.
        window.__NHATROMEO3T_PENDING_PHOTO = { file: file, prompt: defaultPrompt };
    }

    function openPhotoChatPicker(defaultPrompt) {
        if (aiFileInput) {
            aiFileInput.dataset.defaultPrompt = defaultPrompt || '';
            aiFileInput.click();
            return;
        }
        if (window.NhaTroMeo3TChat && typeof window.NhaTroMeo3TChat.openPhotoPicker === 'function') {
            window.NhaTroMeo3TChat.openPhotoPicker(defaultPrompt);
        }
    }

    aiTriggerBtns.forEach(function (btn) {
        btn.addEventListener('click', function () {
            const prompt = btn.getAttribute('data-wiki-ai-prompt') || '';
            openPhotoChatPicker(prompt);
        });
    });

    if (aiFileInput) {
        aiFileInput.addEventListener('change', function () {
            const file = aiFileInput.files && aiFileInput.files[0];
            if (!file) return;
            const prompt = aiFileInput.dataset.defaultPrompt || 'Hãy nhận diện giống mèo trong ảnh này và cho mình biết đặc điểm chính của bé nhé.';
            triggerPhotoChatWithFile(file, prompt);
            aiFileInput.value = '';
        });
    }

    // ===== HUB DIRECTORY SEARCH & TAXONOMY FILTER =====
    const wikiGrid = document.getElementById('wikiGrid');
    if (!wikiGrid) return;

    const searchForm = document.getElementById('wikiSearchForm');
    const searchInput = document.getElementById('wikiSearchInput');
    const searchClear = document.getElementById('wikiSearchClear');
    const searchStatus = document.getElementById('wikiSearchStatus');
    const searchEmpty = document.getElementById('wikiEmpty');
    const searchEmptyText = document.getElementById('wikiEmptyText');
    const searchEmptyActions = document.getElementById('wikiEmptyActions');
    const filterButtons = Array.from(document.querySelectorAll('.wiki-filter-btn'));
    const suggestionChips = Array.from(document.querySelectorAll('.wiki-chip'));

    const STOPWORDS = new Set([
        'la', 'gi', 'co', 'khong', 'ko', 'sao', 'cho', 'cua', 'va', 'voi',
        'khi', 'de', 'nhu', 'the', 'nao', 'o', 'dau', 'tai', 'bao', 'nhieu',
        'cac', 'nhung', 'mot', 've', 'trong', 'be', 'nha', 'giong', 'meo'
    ]);

    const filterLabels = new Map();
    filterButtons.forEach(function (btn) {
        filterLabels.set(btn.dataset.filter || 'all', btn.textContent.trim());
    });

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
            if (part && !seen.has(part)) {
                seen.add(part);
                tokens.push(part);
            }
        });
        return tokens;
    }

    function rebuildItemFields(item) {
        item.titleNorm = normalizeVi(item.title);
        item.latinNorm = normalizeVi(item.latin);
        item.summaryNorm = normalizeVi(item.summary);
        item.keywordsNorm = normalizeVi(item.keywords);
        item.tagsNorm = normalizeVi(item.tags.join(' '));
        item.headingsNorm = normalizeVi(item.headings.join(' '));
        item.contentNorm = normalizeVi(item.content);
        item.allTextNorm = [
            item.titleNorm,
            item.latinNorm,
            item.summaryNorm,
            item.keywordsNorm,
            item.tagsNorm,
            item.headingsNorm,
            item.contentNorm
        ].filter(Boolean).join(' ');
    }

    const items = Array.from(wikiGrid.querySelectorAll('.breed-card')).map(function (el, idx) {
        const titleLink = el.querySelector('h2 a');
        const latinEl = el.querySelector('.breed-card-latin');
        const summaryEl = el.querySelector('.breed-card-summary');
        const rawHref = titleLink ? (titleLink.getAttribute('href') || '') : '';
        const slug = (rawHref.split(/[?#]/)[0].split('/').pop() || '').replace(/\.html$/i, '');
        const tags = (el.dataset.tags || '')
            .split(/\s+/)
            .map(function (t) { return t.trim(); })
            .filter(Boolean);

        const item = {
            el: el,
            originalIndex: idx,
            slug: slug,
            tags: tags,
            title: titleLink ? titleLink.textContent.trim() : '',
            latin: latinEl ? latinEl.textContent.trim() : '',
            summary: summaryEl ? summaryEl.textContent.trim() : '',
            keywords: (el.dataset.keywords || '').trim(),
            headings: [],
            content: '',
            titleNorm: '',
            latinNorm: '',
            summaryNorm: '',
            keywordsNorm: '',
            tagsNorm: '',
            headingsNorm: '',
            contentNorm: '',
            allTextNorm: ''
        };
        rebuildItemFields(item);
        return item;
    });

    let activeFilter = 'all';
    let currentQuery = '';
    let urlTimer = null;

    function setActiveFilterButton(filter) {
        filterButtons.forEach(function (btn) {
            const isActive = (btn.dataset.filter || 'all') === filter;
            btn.classList.toggle('active', isActive);
            btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
        });
    }

    function syncUrl(immediate) {
        if (!window.history || !window.history.replaceState) return;
        const doReplace = function () {
            const params = new URLSearchParams(window.location.search);
            const trimmed = currentQuery.trim();
            if (trimmed) params.set('q', trimmed);
            else params.delete('q');
            if (activeFilter && activeFilter !== 'all') params.set('loc', activeFilter);
            else params.delete('loc');
            const qs = params.toString();
            const nextUrl = window.location.pathname + (qs ? '?' + qs : '') + window.location.hash;
            window.history.replaceState(null, '', nextUrl);
        };
        if (urlTimer) clearTimeout(urlTimer);
        if (immediate) doReplace();
        else urlTimer = setTimeout(doReplace, 150);
    }

    function scoreItem(item, normQuery, tokens) {
        if (!tokens.length) return { matched: true, score: 0 };
        for (let i = 0; i < tokens.length; i += 1) {
            if (!item.allTextNorm.includes(tokens[i])) {
                return { matched: false, score: 0 };
            }
        }
        let score = 0;
        if (normQuery && item.titleNorm.includes(normQuery)) score += 100;
        if (normQuery && item.latinNorm.includes(normQuery)) score += 80;
        if (normQuery && item.keywordsNorm.includes(normQuery)) score += 60;
        if (normQuery && item.summaryNorm.includes(normQuery)) score += 35;

        tokens.forEach(function (tok) {
            if (item.titleNorm.includes(tok)) score += 20;
            if (item.latinNorm.includes(tok)) score += 15;
            if (item.keywordsNorm.includes(tok)) score += 12;
            if (item.summaryNorm.includes(tok)) score += 8;
            if (item.headingsNorm.includes(tok)) score += 6;
            if (item.contentNorm.includes(tok)) score += 3;
        });
        return { matched: true, score: score };
    }

    function resetAll() {
        currentQuery = '';
        activeFilter = 'all';
        if (searchInput) searchInput.value = '';
        setActiveFilterButton('all');
        applyFilters();
        syncUrl(true);
    }

    function applyFilters() {
        const rawQuery = currentQuery.trim();
        const normQuery = normalizeVi(rawQuery);
        const baseTokens = tokenize(normQuery);
        const isSearching = baseTokens.length > 0;

        if (searchClear) {
            searchClear.hidden = rawQuery.length === 0;
        }

        let effectiveTokens = baseTokens;
        if (isSearching) {
            const meaningful = baseTokens.filter(function (t) { return !STOPWORDS.has(t); });
            if (meaningful.length > 0) effectiveTokens = meaningful;
        }

        const matchedAll = [];
        items.forEach(function (item) {
            const res = isSearching ? scoreItem(item, normQuery, effectiveTokens) : { matched: true, score: 0 };
            if (res.matched) {
                matchedAll.push({ item: item, score: res.score });
            }
        });

        const visible = matchedAll.filter(function (entry) {
            return activeFilter === 'all' || entry.item.tags.includes(activeFilter);
        });

        visible.sort(function (a, b) {
            if (isSearching && b.score !== a.score) return b.score - a.score;
            return a.item.originalIndex - b.item.originalIndex;
        });

        const visibleSet = new Set(visible.map(function (e) { return e.item; }));
        items.forEach(function (item) {
            item.el.style.display = visibleSet.has(item) ? 'flex' : 'none';
        });

        const ordered = visible.map(function (e) { return e.item; }).concat(
            items.filter(function (it) { return !visibleSet.has(it); })
        );
        const frag = document.createDocumentFragment();
        ordered.forEach(function (it) { frag.appendChild(it.el); });
        wikiGrid.appendChild(frag);

        if (searchStatus) {
            if (!isSearching && activeFilter === 'all') {
                searchStatus.hidden = true;
                searchStatus.textContent = '';
            } else {
                searchStatus.hidden = false;
                searchStatus.textContent = '';
                const msg = document.createElement('span');
                const filterLabel = filterLabels.get(activeFilter) || '';
                if (isSearching) {
                    msg.textContent = visible.length
                        ? 'Tìm thấy ' + visible.length + ' giống mèo phù hợp với "' + rawQuery + '"' + (activeFilter !== 'all' ? ' (' + filterLabel + ')' : '')
                        : 'Không tìm thấy giống mèo nào cho "' + rawQuery + '"';
                } else {
                    msg.textContent = 'Đang hiển thị ' + visible.length + ' giống mèo thuộc nhóm "' + filterLabel + '"';
                }
                searchStatus.appendChild(msg);

                const resetBtn = document.createElement('button');
                resetBtn.type = 'button';
                resetBtn.className = 'wiki-reset-btn';
                resetBtn.textContent = 'Đặt lại bộ lọc';
                resetBtn.addEventListener('click', resetAll);
                searchStatus.appendChild(resetBtn);
            }
        }

        if (searchEmpty) {
            if (visible.length === 0) {
                searchEmpty.hidden = false;
                if (searchEmptyActions) searchEmptyActions.textContent = '';

                if (isSearching && activeFilter !== 'all' && matchedAll.length > 0) {
                    if (searchEmptyText) {
                        searchEmptyText.textContent = 'Không có giống mèo trong nhóm đang chọn, nhưng có ' + matchedAll.length + ' kết quả ở tất cả nhóm.';
                    }
                    if (searchEmptyActions) {
                        const showAll = document.createElement('button');
                        showAll.type = 'button';
                        showAll.className = 'wiki-filter-btn active';
                        showAll.textContent = 'Xem tất cả ' + matchedAll.length + ' kết quả';
                        showAll.addEventListener('click', function () {
                            activeFilter = 'all';
                            setActiveFilterButton('all');
                            applyFilters();
                            syncUrl(true);
                        });
                        searchEmptyActions.appendChild(showAll);
                    }
                } else if (searchEmptyText) {
                    searchEmptyText.textContent = 'Chưa tìm thấy giống mèo khớp với "' + rawQuery + '". Bạn có thể thử từ khóa khác hoặc tải ảnh bé mèo lên để AI nhận diện giúp nhé.';
                }

                if (searchEmptyActions) {
                    const resetBtn = document.createElement('button');
                    resetBtn.type = 'button';
                    resetBtn.className = 'wiki-filter-btn';
                    resetBtn.textContent = 'Xem tất cả giống mèo';
                    resetBtn.addEventListener('click', resetAll);
                    searchEmptyActions.appendChild(resetBtn);
                }
            } else {
                searchEmpty.hidden = true;
            }
        }
    }

    filterButtons.forEach(function (btn) {
        btn.addEventListener('click', function () {
            activeFilter = btn.dataset.filter || 'all';
            setActiveFilterButton(activeFilter);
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

    try {
        const params = new URLSearchParams(window.location.search);
        const q = params.get('q');
        const loc = params.get('loc');
        if (loc && filterLabels.has(loc)) activeFilter = loc;
        setActiveFilterButton(activeFilter);
        if (q) {
            currentQuery = q;
            if (searchInput) searchInput.value = q;
        }
    } catch (_) {
        // ignore invalid URL params
    }

    applyFilters();

    // Enrich with full-text search index asynchronously
    if (typeof window.fetch === 'function') {
        fetch('search-index.json', { cache: 'default' })
            .then(function (res) {
                if (!res.ok) throw new Error('HTTP ' + res.status);
                return res.json();
            })
            .then(function (data) {
                const list = Array.isArray(data && data.entries) ? data.entries : [];
                const bySlug = new Map();
                list.forEach(function (entry) {
                    if (entry && entry.slug) bySlug.set(entry.slug.replace(/\.html$/i, ''), entry);
                });
                let updated = false;
                items.forEach(function (item) {
                    const entry = bySlug.get(item.slug);
                    if (!entry) return;
                    if (Array.isArray(entry.headings)) item.headings = entry.headings;
                    if (typeof entry.content === 'string') item.content = entry.content;
                    if (typeof entry.keywords === 'string' && entry.keywords.trim()) {
                        item.keywords = [item.keywords, entry.keywords.trim()].filter(Boolean).join(', ');
                    }
                    rebuildItemFields(item);
                    updated = true;
                });
                if (updated && currentQuery.trim()) applyFilters();
            })
            .catch(function () {
                // fallback silently to DOM-only search
            });
    }
})();
