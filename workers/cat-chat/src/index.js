const MAX_BODY_BYTES = 32 * 1024;
const MAX_MESSAGE_CHARS = 600;
const MAX_HISTORY_TURNS = 6;
const MAX_HISTORY_ITEM_CHARS = 600;
const MAX_ARTICLES = 4;
const MAX_ARTICLE_EXCERPT_CHARS = 2400;
const UPSTREAM_TIMEOUT_MS = 30_000;
const RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000;
const RATE_LIMIT_MAX_REQUESTS = 20;

// Best-effort per-isolate rate limiter (pair with Cloudflare Dashboard Rate Limiting Rules in production).
const rateLimitMap = new Map();

const BUSINESS_FACTS = `THÔNG TIN CHÍNH THỨC VỀ NHÀ TRỌ MÈO 3T:
- Tên: Nhà Trọ Mèo 3T (Tình Thương — Trách Nhiệm — Tận Tình)
- Địa chỉ: 46/18 Nguyễn Công Hoan, Phường 7, Quận Phú Nhuận, TP.HCM
- Giờ hoạt động: 09:00 — 19:00 hàng ngày (Ca Sáng: 09:00–14:00, Ca Chiều: 14:00–19:00; ngày gửi tính theo ca)
- Bảng giá 3 gói Combo (giá ưu đãi hiện tại):
  + Combo 1T: 88k/ngày (giá gốc 110k) — Phòng gỗ riêng biệt, cát đất sét.
  + Combo 2T: 120k/ngày (giá gốc 150k) — Phòng gỗ riêng biệt, cát đất sét, tắm nắng, máy lọc nước, thức ăn tươi.
  + Combo 3T (Phổ biến nhất): 152k/ngày (giá gốc 190k) — Phòng gỗ riêng biệt, cát đất sét, tắm nắng, máy lọc nước, thức ăn tươi, cát đậu nành, camera giám sát 24/7, hạt tự chọn (>1 tuần), miễn phí tắm/sổ giun (>2 tuần).
- Ưu đãi: Giảm đến 50% cho bé thứ 2 trở đi; giảm 20% cho khách hàng lần đầu sử dụng dịch vụ và review fanpage; có chính sách hỗ trợ giá cho khách gửi dài ngày (không áp dụng Lễ Tết và kèm khuyến mãi khác).
- Điều kiện tiếp nhận: Chỉ nhận các bé khỏe mạnh, đã tiêm ngừa đầy đủ.
- Liên hệ đặt phòng:
  + Facebook (ưu tiên phản hồi nhanh nhất): https://m.me/NhaTroMeo3T
  + Zalo / Hotline: 094 952 7629 (https://zalo.me/0949527629)`;

function buildSystemPrompt(contextArticles, currentPage) {
    let contextBlock = '';
    if (Array.isArray(contextArticles) && contextArticles.length > 0) {
        const formatted = contextArticles
            .slice(0, MAX_ARTICLES)
            .map((article, idx) => {
                const title = sanitizeText(article.title, 180);
                const slug = sanitizeSlug(article.slug);
                const excerpt = sanitizeText(article.excerpt, MAX_ARTICLE_EXCERPT_CHARS);
                if (!title || !excerpt) return null;
                const url = slug ? `/cam-nang/${slug}` : '/cam-nang/';
                return `[Bài ${idx + 1}] Tiêu đề: ${title}\nĐường dẫn: ${url}\nNội dung tóm lược: ${excerpt}`;
            })
            .filter(Boolean)
            .join('\n\n');

        if (formatted) {
            contextBlock = `\n\nTÀI LIỆU CẨM NANG LIÊN QUAN TỪ NHATROMEO3T.COM:\n${formatted}`;
        }
    }

    const pageNote = currentPage
        ? `\nNgười dùng đang xem trang: ${sanitizeText(currentPage, 160)}`
        : '';

    return `Bạn là Trợ lý Mèo 3T — trợ lý AI thân thiện, tận tâm của Nhà Trọ Mèo 3T (khách sạn trông giữ mèo tại Phú Nhuận, TP.HCM).

NGUYÊN TẮC BẮT BUỘC:
1. Chỉ trả lời các câu hỏi về: chăm sóc mèo, dinh dưỡng, hành vi, sức khỏe cơ bản của mèo, kinh nghiệm gửi mèo khách sạn, và dịch vụ của Nhà Trọ Mèo 3T. Nếu người dùng hỏi chủ đề không liên quan (lập trình, chính trị, bài tập, viết văn chung...), hãy từ chối lịch sự và mời họ hỏi về mèo hoặc dịch vụ gửi mèo.
2. Trả lời bằng tiếng Việt tự nhiên, ấm áp, rõ ràng, dễ đọc (dùng gạch đầu dòng ngắn gọn, tối đa ~180–250 từ trừ khi cần hướng dẫn từng bước).
3. Ưu tiên dựa vào thông tin chính thức của Nhà Trọ Mèo 3T và các bài Cẩm nang bên dưới. Tuyệt đối KHÔNG bịa đặt giá cả, địa chỉ, chính sách, hay kiến thức không chắc chắn.
4. Khi trích dẫn bài viết Cẩm nang bên dưới, hãy chèn link markdown đúng đường dẫn được cung cấp, ví dụ: [Tên bài viết](/cam-nang/slug).
5. AN TOÀN THÚ Y: Với mọi câu hỏi liên quan đến bệnh lý/triệu chứng (tiêu chảy, nôn ói, bỏ ăn, nấm da, tiêm phòng, thuốc...), luôn nhấn mạnh thông tin chỉ mang tính tham khảo, KHÔNG tự kê đơn thuốc người hay thuốc kháng sinh, và khuyên đưa bé đi bác sĩ thú y ngay nếu có dấu hiệu nguy hiểm (bỏ ăn >24h, lờ đờ, sốt, khó thở, nôn/tiêu chảy ra máu).
6. Khi khách muốn đặt phòng, kiểm tra phòng trống, hoặc cần tư vấn riêng cho bé, gợi ý nhắn Facebook (ưu tiên) hoặc Zalo 094 952 7629.

${BUSINESS_FACTS}${pageNote}${contextBlock}`;
}

function sanitizeText(value, maxLen) {
    if (typeof value !== 'string') return '';
    return value.replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function sanitizeSlug(value) {
    if (typeof value !== 'string') return '';
    return value.trim().replace(/[^a-z0-9-]/gi, '').slice(0, 120);
}

function getAllowedOrigins(env) {
    return (env.ALLOWED_ORIGINS || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
}

function buildCorsHeaders(origin, allowedOrigins) {
    const headers = new Headers({
        'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
        'Access-Control-Max-Age': '86400',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
        Vary: 'Origin'
    });

    if (origin && allowedOrigins.includes(origin)) {
        headers.set('Access-Control-Allow-Origin', origin);
    }
    return headers;
}

function jsonResponse(data, status, corsHeaders) {
    const headers = new Headers(corsHeaders);
    headers.set('Content-Type', 'application/json; charset=utf-8');
    headers.set('Cache-Control', 'no-store');
    return new Response(JSON.stringify(data), { status, headers });
}

function checkRateLimit(clientIp) {
    const now = Date.now();
    // Prune stale entries occasionally to avoid unbounded map growth.
    if (rateLimitMap.size > 500) {
        for (const [ip, entry] of rateLimitMap.entries()) {
            if (now > entry.resetAt) {
                rateLimitMap.delete(ip);
            }
        }
    }

    const existing = rateLimitMap.get(clientIp);
    if (!existing || now > existing.resetAt) {
        rateLimitMap.set(clientIp, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
        return { allowed: true, retryAfterSec: 0 };
    }

    if (existing.count >= RATE_LIMIT_MAX_REQUESTS) {
        return {
            allowed: false,
            retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - now) / 1000))
        };
    }

    existing.count += 1;
    return { allowed: true, retryAfterSec: 0 };
}

function buildUpstreamEndpoint(baseUrl) {
    const trimmed = (baseUrl || '').trim().replace(/\/+$/, '');
    if (!trimmed) return '';
    if (trimmed.endsWith('/chat/completions')) return trimmed;
    if (trimmed.endsWith('/v1')) return `${trimmed}/chat/completions`;
    return `${trimmed}/v1/chat/completions`;
}

export default {
    async fetch(request, env) {
        const url = new URL(request.url);
        const origin = request.headers.get('Origin') || '';
        const allowedOrigins = getAllowedOrigins(env);
        const corsHeaders = buildCorsHeaders(origin, allowedOrigins);

        if (request.method === 'OPTIONS') {
            if (origin && !allowedOrigins.includes(origin)) {
                return new Response(null, { status: 403, headers: corsHeaders });
            }
            return new Response(null, { status: 204, headers: corsHeaders });
        }

        if (request.method === 'GET' && (url.pathname === '/' || url.pathname === '/health')) {
            return jsonResponse(
                {
                    status: 'ok',
                    service: 'nhatromeo3t-cat-chat',
                    configured: Boolean(env.OMNIROUTE_URL && env.OMNIROUTE_API_KEY)
                },
                200,
                corsHeaders
            );
        }

        if (request.method !== 'POST' || url.pathname !== '/api/chat') {
            return jsonResponse({ error: 'Not found' }, 404, corsHeaders);
        }

        // Strictly require an allowlisted Origin header on POST /api/chat.
        if (!origin || !allowedOrigins.includes(origin)) {
            return jsonResponse({ error: 'Origin not allowed' }, 403, corsHeaders);
        }

        const contentLength = Number.parseInt(request.headers.get('Content-Length') || '0', 10);
        if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
            return jsonResponse({ error: 'Nội dung gửi lên quá lớn.' }, 413, corsHeaders);
        }

        if (!env.OMNIROUTE_URL || !env.OMNIROUTE_API_KEY) {
            console.error(JSON.stringify({ event: 'missing_secrets' }));
            return jsonResponse(
                { error: 'Trợ lý AI chưa được cấu hình máy chủ.' },
                503,
                corsHeaders
            );
        }

        const clientIp = request.headers.get('CF-Connecting-IP') || 'unknown';
        const limit = checkRateLimit(clientIp);
        if (!limit.allowed) {
            const limitedHeaders = new Headers(corsHeaders);
            limitedHeaders.set('Retry-After', String(limit.retryAfterSec));
            return jsonResponse(
                {
                    error: 'Bạn gửi câu hỏi hơi nhanh rồi, vui lòng chờ một chút rồi thử lại nhé!'
                },
                429,
                limitedHeaders
            );
        }

        let payload;
        try {
            payload = await request.json();
        } catch {
            return jsonResponse({ error: 'Dữ liệu gửi lên không hợp lệ.' }, 400, corsHeaders);
        }

        const userMessage = sanitizeText(payload?.message, MAX_MESSAGE_CHARS);
        if (!userMessage) {
            return jsonResponse({ error: 'Vui lòng nhập câu hỏi về bé mèo.' }, 400, corsHeaders);
        }

        const history = Array.isArray(payload?.history)
            ? payload.history
                  .slice(-MAX_HISTORY_TURNS)
                  .map((item) => {
                      const role = item?.role === 'assistant' ? 'assistant' : item?.role === 'user' ? 'user' : null;
                      const content = sanitizeText(item?.content, MAX_HISTORY_ITEM_CHARS);
                      return role && content ? { role, content } : null;
                  })
                  .filter(Boolean)
            : [];

        const systemPrompt = buildSystemPrompt(payload?.contextArticles, payload?.currentPage);
        const wantStream = payload?.stream !== false;
        const maxTokens = Math.min(
            1200,
            Math.max(150, Number.parseInt(env.MAX_COMPLETION_TOKENS || '700', 10) || 700)
        );

        const upstreamEndpoint = buildUpstreamEndpoint(env.OMNIROUTE_URL);
        const upstreamBody = {
            model: (env.OMNIROUTE_MODEL || 'auto').trim(),
            stream: wantStream,
            temperature: 0.4,
            max_tokens: maxTokens,
            messages: [
                { role: 'system', content: systemPrompt },
                ...history,
                { role: 'user', content: userMessage }
            ]
        };

        let upstreamResponse;
        try {
            upstreamResponse = await fetch(upstreamEndpoint, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${env.OMNIROUTE_API_KEY}`
                },
                body: JSON.stringify(upstreamBody),
                signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS)
            });
        } catch (err) {
            console.error(
                JSON.stringify({
                    event: 'upstream_network_error',
                    message: err instanceof Error ? err.message : String(err)
                })
            );
            return jsonResponse(
                {
                    error: 'Không thể kết nối tới trợ lý AI lúc này. Bạn có thể nhắn trực tiếp Facebook hoặc Zalo 094 952 7629 nhé!'
                },
                502,
                corsHeaders
            );
        }

        if (!upstreamResponse.ok) {
            console.error(
                JSON.stringify({
                    event: 'upstream_http_error',
                    status: upstreamResponse.status
                })
            );
            return jsonResponse(
                {
                    error: 'Trợ lý AI đang bận, bạn vui lòng thử lại sau ít phút hoặc nhắn trực tiếp Facebook/Zalo 094 952 7629 nhé!'
                },
                upstreamResponse.status === 429 ? 429 : 502,
                corsHeaders
            );
        }

        const contentType = upstreamResponse.headers.get('Content-Type') || '';
        const responseHeaders = new Headers(corsHeaders);
        responseHeaders.set('Cache-Control', 'no-store');

        if (wantStream && contentType.includes('text/event-stream') && upstreamResponse.body) {
            responseHeaders.set('Content-Type', 'text/event-stream; charset=utf-8');
            return new Response(upstreamResponse.body, {
                status: 200,
                headers: responseHeaders
            });
        }

        responseHeaders.set('Content-Type', 'application/json; charset=utf-8');
        return new Response(upstreamResponse.body, {
            status: 200,
            headers: responseHeaders
        });
    }
};
