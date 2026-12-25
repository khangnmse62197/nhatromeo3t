(function () {
    'use strict';

    // =========================================================================
    // CONFIGURATION
    // Replace API_ENDPOINT with your deployed Cloudflare Worker URL, e.g.:
    // 'https://nhatromeo3t-cat-chat.<your-subdomain>.workers.dev/api/chat'
    // You can also override it at runtime via window.NHATROMEO3T_CHAT_API.
    // =========================================================================
    const DEFAULT_API_ENDPOINT = 'https://nhatromeo3t-cat-chat.mahkhang.workers.dev/api/chat';
    const API_ENDPOINT = (typeof window.NHATROMEO3T_CHAT_API === 'string' && window.NHATROMEO3T_CHAT_API.trim())
        ? window.NHATROMEO3T_CHAT_API.trim()
        : DEFAULT_API_ENDPOINT;

    const STORAGE_KEY = 'nhatromeo3t_cat_chat_v1';
    const MAX_STORED_MESSAGES = 16;

    // Resolve site root from this script's URL so paths work on /, /cam-nang/, /goc-anh-thuc-te/, etc.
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

    const SEARCH_INDEX_URL = new URL('cam-nang/search-index.json', SITE_ROOT).href;
    const CSS_URL = new URL('chatbot/cat-chat.css', SITE_ROOT).href;

    const STOPWORDS = new Set([
        'la', 'gi', 'co', 'khong', 'ko', 'sao', 'cho', 'cua', 'va', 'voi',
        'bi', 'khi', 'de', 'nhu', 'the', 'nao', 'o', 'dau', 'tai', 'bao',
        'nhieu', 'phai', 'lam', 'duoc', 'nen', 'hay', 'thi', 'ma', 'cac',
        'nhung', 'mot', 've', 'trong', 'ra', 'vao', 'len', 'xuong', 'be',
        'nha', 'toi', 'minh', 'em', 'anh', 'chi', 'hoi', 'xin', 'giup'
    ]);

    let articlesCache = null;
    let articlesPromise = null;
    let isOpen = false;
    let isBusy = false;
    let messages = [];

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

    function getCurrentArticleSlug() {
        const match = window.location.pathname.match(/\/cam-nang\/([a-z0-9-]+?)(?:\.html)?\/?$/i);
        if (!match) return '';
        const slug = match[1];
        if (slug === 'index' || slug.startsWith('_')) return '';
        return slug;
    }

    function loadArticles() {
        if (articlesCache) return Promise.resolve(articlesCache);
        if (articlesPromise) return articlesPromise;

        articlesPromise = fetch(SEARCH_INDEX_URL)
            .then(function (res) {
                if (!res.ok) throw new Error('HTTP ' + res.status);
                return res.json();
            })
            .then(function (data) {
                const list = Array.isArray(data && data.articles) ? data.articles : [];
                articlesCache = list.map(function (a) {
                    return {
                        slug: a.slug || '',
                        title: a.title || '',
                        description: a.description || '',
                        categoryLabel: a.categoryLabel || '',
                        keywords: a.keywords || '',
                        headings: Array.isArray(a.headings) ? a.headings : [],
                        content: a.content || '',
                        _normTitle: normalizeVi(a.title || ''),
                        _normKeywords: normalizeVi(a.keywords || ''),
                        _normHeadings: normalizeVi((a.headings || []).join(' ')),
                        _normDesc: normalizeVi(a.description || ''),
                        _normContent: normalizeVi(a.content || '')
                    };
                });
                return articlesCache;
            })
            .catch(function () {
                articlesCache = [];
                return [];
            });

        return articlesPromise;
    }

    function extractRelevantExcerpt(article, tokens, maxChars) {
        const text = article.content || article.description || '';
        if (text.length <= maxChars) return text;
        if (!tokens.length) return text.slice(0, maxChars);

        // Find the first matching token in normalized text to center the excerpt around relevant info.
        const norm = article._normContent;
        let bestPos = -1;
        for (let i = 0; i < tokens.length; i += 1) {
            const idx = norm.indexOf(tokens[i]);
            if (idx !== -1 && (bestPos === -1 || idx < bestPos)) {
                bestPos = idx;
            }
        }

        const intro = text.slice(0, 650);
        if (bestPos < 450) {
            return text.slice(0, maxChars);
        }

        const ratio = bestPos / Math.max(1, norm.length);
        const approxStart = Math.max(650, Math.floor(ratio * text.length) - 250);
        const remaining = maxChars - intro.length - 5;
        const bodySlice = text.slice(approxStart, approxStart + remaining);
        return intro + ' ... ' + bodySlice;
    }

    function retrieveContextArticles(query, articles) {
        if (!Array.isArray(articles) || !articles.length) return [];

        const normQuery = normalizeVi(query);
        const tokens = tokenize(normQuery);
        const currentSlug = getCurrentArticleSlug();

        const scored = articles.map(function (a) {
            let score = 0;

            if (currentSlug && a.slug === currentSlug) {
                score += 18;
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
                return item.score >= 4;
            })
            .slice(0, 3);

        return top.map(function (item) {
            return {
                slug: item.article.slug,
                title: item.article.title,
                excerpt: extractRelevantExcerpt(item.article, tokens, 1800)
            };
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
        if (href.startsWith('/cam-nang/')) {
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

    function formatInlineMarkdown(escapedLine) {
        // Links: [text](url)
        let out = escapedLine.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, function (_m, label, rawUrl) {
            const safe = resolveSafeHref(rawUrl);
            if (!safe) return label;
            const external = safe.startsWith('https://') && !safe.startsWith(window.location.origin);
            const attrs = external ? ' target="_blank" rel="noopener noreferrer"' : '';
            return '<a href="' + escapeHtml(safe) + '"' + attrs + '>' + label + '</a>';
        });
        // Bold: **text**
        out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
        return out;
    }

    function renderMarkdown(rawText) {
        const escaped = escapeHtml(rawText || '');
        const lines = escaped.split(/\r?\n/);
        const htmlParts = [];
        let inList = false;

        for (let i = 0; i < lines.length; i += 1) {
            const line = lines[i].trim();
            if (!line) {
                if (inList) {
                    htmlParts.push('</ul>');
                    inList = false;
                }
                continue;
            }

            const bulletMatch = line.match(/^[-*•+]\s+(.*)$/);
            if (bulletMatch) {
                if (!inList) {
                    htmlParts.push('<ul>');
                    inList = true;
                }
                htmlParts.push('<li>' + formatInlineMarkdown(bulletMatch[1]) + '</li>');
            } else {
                if (inList) {
                    htmlParts.push('</ul>');
                    inList = false;
                }
                htmlParts.push('<p>' + formatInlineMarkdown(line) + '</p>');
            }
        }

        if (inList) {
            htmlParts.push('</ul>');
        }

        return htmlParts.join('') || '<p></p>';
    }

    // ===== STORAGE =====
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
            sessionStorage.setItem(STORAGE_KEY, JSON.stringify(messages.slice(-MAX_STORED_MESSAGES)));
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
        const currentSlug = getCurrentArticleSlug();
        if (currentSlug) {
            return [
                'Tóm tắt nhanh bài này giúp mình',
                'Giá gửi mèo tại Nhà Trọ Mèo 3T?',
                'Mèo chưa tiêm phòng có gửi được không?',
                'Mèo bị tiêu chảy nên xử lý sao?'
            ];
        }
        return [
            'Giá gửi mèo tại Nhà Trọ Mèo 3T?',
            'Mèo chưa tiêm phòng có gửi được không?',
            'Mèo bị tiêu chảy nên làm gì?',
            'Cách giúp mèo giảm stress khi đi gửi?'
        ];
    }

    function createWidget() {
        ensureStylesheet();

        const root = document.createElement('div');
        root.className = 'meo-chat-root';
        root.innerHTML = [
            '<button type="button" class="meo-chat-fab" id="meoChatFab" aria-label="Mở Trợ lý Mèo 3T" aria-expanded="false" aria-controls="meoChatPanel">',
            '  <span class="meo-chat-fab-icon" aria-hidden="true">🐱</span>',
            '  <span class="meo-chat-fab-label">Hỏi Trợ lý 3T</span>',
            '  <span class="meo-chat-fab-dot" aria-hidden="true"></span>',
            '</button>',
            '<section class="meo-chat-panel" id="meoChatPanel" role="dialog" aria-label="Trợ lý AI Nhà Trọ Mèo 3T" aria-hidden="true">',
            '  <header class="meo-chat-header">',
            '    <div class="meo-chat-header-info">',
            '      <div class="meo-chat-avatar" aria-hidden="true">🐱</div>',
            '      <div style="min-width:0">',
            '        <h2 class="meo-chat-title">Trợ lý Mèo 3T</h2>',
            '        <p class="meo-chat-subtitle">Giải đáp chăm sóc mèo &amp; gửi mèo</p>',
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
            '  <div class="meo-chat-contact-bar">',
            '    <span>Cần đặt phòng nhanh?</span>',
            '    <div class="meo-chat-contact-links">',
            '      <a class="meo-chat-contact-pill fb" href="https://m.me/NhaTroMeo3T" target="_blank" rel="noopener noreferrer">Facebook</a>',
            '      <a class="meo-chat-contact-pill zalo" href="https://zalo.me/0949527629" target="_blank" rel="noopener noreferrer">Zalo</a>',
            '    </div>',
            '  </div>',
            '  <form class="meo-chat-form" id="meoChatForm">',
            '    <textarea class="meo-chat-input" id="meoChatInput" rows="1" maxlength="600" placeholder="Hỏi về chăm sóc mèo hoặc gửi mèo..." aria-label="Nhập câu hỏi về mèo"></textarea>',
            '    <button type="submit" class="meo-chat-send" id="meoChatSend" aria-label="Gửi câu hỏi">',
            '      <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3.4 20.4 20.85 12.92c.81-.35.81-1.49 0-1.84L3.4 3.6c-.66-.29-1.39.2-1.39.91L2 9.12c0 .5.37.93.87.99L17 12 2.87 13.88c-.5.07-.87.5-.87 1l.01 4.61c0 .71.73 1.2 1.39.91z"/></svg>',
            '    </button>',
            '  </form>',
            '</section>'
        ].join('\n');

        document.body.appendChild(root);
        return {
            fab: document.getElementById('meoChatFab'),
            panel: document.getElementById('meoChatPanel'),
            closeBtn: document.getElementById('meoChatClose'),
            resetBtn: document.getElementById('meoChatReset'),
            messagesEl: document.getElementById('meoChatMessages'),
            suggestionsEl: document.getElementById('meoChatSuggestions'),
            form: document.getElementById('meoChatForm'),
            input: document.getElementById('meoChatInput'),
            sendBtn: document.getElementById('meoChatSend')
        };
    }

    function appendMessageElement(messagesEl, role, text, sources) {
        const bubble = document.createElement('div');
        bubble.className = 'meo-chat-msg ' + (role === 'user' ? 'meo-chat-msg-user' : 'meo-chat-msg-bot');

        if (role === 'user') {
            bubble.textContent = text;
        } else {
            bubble.innerHTML = renderMarkdown(text);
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
        label.textContent = 'Bài cẩm nang tham khảo:';
        wrap.appendChild(label);

        sources.slice(0, 3).forEach(function (src) {
            if (!src || !src.slug || !src.title) return;
            const a = document.createElement('a');
            a.className = 'meo-chat-source-link';
            a.href = new URL('cam-nang/' + src.slug, SITE_ROOT).href;
            a.textContent = '📖 ' + src.title;
            wrap.appendChild(a);
        });

        if (wrap.children.length > 1) {
            bubble.appendChild(wrap);
        }
    }

    function renderWelcome(ui) {
        ui.messagesEl.innerHTML = '';
        appendMessageElement(
            ui.messagesEl,
            'assistant',
            'Xin chào Sen! 🐾 Mình là **Trợ lý Mèo 3T**.\nBạn có thể hỏi mình về chăm sóc sức khỏe, dinh dưỡng, hành vi mèo hoặc bảng giá & điều kiện gửi mèo tại **Nhà Trọ Mèo 3T** nhé!'
        );
    }

    function renderSuggestions(ui, onPick) {
        ui.suggestionsEl.innerHTML = '';
        if (messages.length > 0) {
            ui.suggestionsEl.style.display = 'none';
            return;
        }
        ui.suggestionsEl.style.display = 'flex';
        getStarterSuggestions().forEach(function (text) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'meo-chat-chip';
            btn.textContent = text;
            btn.addEventListener('click', function () {
                onPick(text);
            });
            ui.suggestionsEl.appendChild(btn);
        });
    }

    function buildOfflineFallbackReply(contextArticles, reason) {
        const lines = [];
        if (reason === 'unconfigured') {
            lines.push('Trợ lý AI đang trong quá trình kết nối máy chủ. Tuy nhiên mình đã tìm thấy các bài Cẩm nang liên quan ngay trên trang:');
        } else {
            lines.push('Trợ lý AI hiện đang tạm bận hoặc mất kết nối. Bạn có thể xem nhanh bài Cẩm nang liên quan bên dưới hoặc nhắn trực tiếp [Facebook Nhà Trọ Mèo 3T](https://m.me/NhaTroMeo3T) / [Zalo 094 952 7629](https://zalo.me/0949527629) để nhân viên hỗ trợ ngay nhé!');
        }

        if (!contextArticles.length) {
            lines.push('- Xem toàn bộ [Cẩm nang chăm sóc mèo](/cam-nang/)');
            lines.push('- Liên hệ giữ phòng nhanh qua [Facebook](https://m.me/NhaTroMeo3T) hoặc [Zalo 094 952 7629](https://zalo.me/0949527629)');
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

        // Standard OpenAI SSE stream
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

        // Non-streaming JSON fallback
        const data = await response.json();
        const text = (data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content)
            || (data && data.reply)
            || '';
        onChunk(text);
        return text;
    }

    function autoResizeTextarea(el) {
        el.style.height = 'auto';
        el.style.height = Math.min(el.scrollHeight, 112) + 'px';
    }

    function init() {
        if (document.getElementById('meoChatFab')) return;

        const ui = createWidget();
        messages = loadStoredMessages();

        function setOpen(nextState) {
            isOpen = nextState;
            ui.panel.classList.toggle('is-open', isOpen);
            ui.panel.setAttribute('aria-hidden', String(!isOpen));
            ui.fab.classList.toggle('is-open', isOpen);
            ui.fab.setAttribute('aria-expanded', String(isOpen));

            const isMobile = window.matchMedia('(max-width: 600px)').matches;
            document.body.classList.toggle('meo-chat-scroll-lock', isOpen && isMobile);

            if (isOpen) {
                loadArticles();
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
                appendMessageElement(ui.messagesEl, m.role, m.content, m.sources);
            });
            renderSuggestions(ui, handleSend);
        }

        async function handleSend(rawText) {
            const text = String(rawText || '').trim();
            if (!text || isBusy) return;

            isBusy = true;
            ui.sendBtn.disabled = true;
            ui.input.value = '';
            autoResizeTextarea(ui.input);

            const historyBefore = messages.slice(-6).map(function (m) {
                return { role: m.role, content: m.content };
            });

            messages.push({ role: 'user', content: text });
            saveStoredMessages();
            appendMessageElement(ui.messagesEl, 'user', text);
            renderSuggestions(ui, handleSend);

            const botBubble = document.createElement('div');
            botBubble.className = 'meo-chat-msg meo-chat-msg-bot';
            botBubble.innerHTML = '<div class="meo-chat-typing" aria-label="Đang trả lời"><span></span><span></span><span></span></div>';
            ui.messagesEl.appendChild(botBubble);
            ui.messagesEl.scrollTop = ui.messagesEl.scrollHeight;

            const articles = await loadArticles();
            const contextArticles = retrieveContextArticles(text, articles);

            if (!API_ENDPOINT) {
                const fallbackText = buildOfflineFallbackReply(contextArticles, 'unconfigured');
                botBubble.innerHTML = renderMarkdown(fallbackText);
                appendSources(botBubble, contextArticles);
                messages.push({ role: 'assistant', content: fallbackText, sources: contextArticles });
                saveStoredMessages();
                isBusy = false;
                ui.sendBtn.disabled = false;
                ui.messagesEl.scrollTop = ui.messagesEl.scrollHeight;
                return;
            }

            try {
                const replyText = await streamChatResponse(
                    {
                        message: text,
                        history: historyBefore,
                        contextArticles: contextArticles,
                        currentPage: document.title || window.location.pathname,
                        stream: true
                    },
                    function (partial) {
                        botBubble.innerHTML = renderMarkdown(partial);
                        ui.messagesEl.scrollTop = ui.messagesEl.scrollHeight;
                    }
                );

                const finalReply = (replyText || '').trim() || buildOfflineFallbackReply(contextArticles, 'error');
                botBubble.innerHTML = renderMarkdown(finalReply);
                appendSources(botBubble, contextArticles);
                messages.push({ role: 'assistant', content: finalReply, sources: contextArticles });
                saveStoredMessages();
            } catch (err) {
                const customErr = err instanceof Error && err.message && !err.message.startsWith('HTTP ')
                    ? err.message
                    : buildOfflineFallbackReply(contextArticles, 'error');
                botBubble.innerHTML = renderMarkdown(customErr);
                appendSources(botBubble, contextArticles);
                messages.push({ role: 'assistant', content: customErr, sources: contextArticles });
                saveStoredMessages();
            } finally {
                isBusy = false;
                ui.sendBtn.disabled = false;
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
            saveStoredMessages();
            hydrateConversation();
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

        document.addEventListener('keydown', function (e) {
            if (e.key === 'Escape' && isOpen) {
                setOpen(false);
            }
        });

        hydrateConversation();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
