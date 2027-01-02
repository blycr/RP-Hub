// RP-Hub message rendering and application composables.

// --- Message renderer ---
(function () {
    const { createTextCache } = window.RPHubUtils;

    const createMessageRenderer = ({
        processRegex, replaceUserPlaceholder, replaceUserPlaceholderInHtml = replaceUserPlaceholder,
        createExecutableHtmlIframe, marked, DOMPurify,
        getDisplayRegexDepthKey = (depth) => String(depth ?? 0),
        getMemoryCitationLabel = () => '', getMemoryCitationVersion = () => ''
    }) => {
        const renderedCache = createTextCache();
        const frameDetectionCache = createTextCache();
        let lastDisplay;

        const clearCaches = () => {
            renderedCache.clear();
            frameDetectionCache.clear();
            lastDisplay = null;
        };

        const stripQuotedSrcdocValues = (html) => String(html || '')
            .replace(/\bsrcdoc\s*=\s*"[^"]*"/gi, 'srcdoc=""')
            .replace(/\bsrcdoc\s*=\s*'[^']*'/gi, "srcdoc=''");

        // 跳过 <iframe srcdoc="..."> / srcdoc='...' 属性内部的 <!doctype>/<html 片段，
        // 避免把单引号或多行 srcdoc 控制器误判成顶层 HTML 文档并拦腰截断。
        const findTopLevelHtmlDocumentMatch = (text) => {
            const source = String(text || '');
            const attrRanges = [];
            const srcdocAttrRe = /\bsrcdoc\s*=\s*(?:"[^"]*"|'[^']*')/gi;
            let attrMatch;
            while ((attrMatch = srcdocAttrRe.exec(source)) !== null) {
                attrRanges.push([attrMatch.index, attrMatch.index + attrMatch[0].length]);
            }
            const docTagRe = /(<!doctype html|<html\b[^>]*>)/gi;
            let match;
            while ((match = docTagRe.exec(source)) !== null) {
                const insideSrcdoc = attrRanges.some(([start, end]) => match.index >= start && match.index < end);
                if (!insideSrcdoc) return match;
            }
            return null;
        };

        const hasDirectScriptTagOutsideSrcdoc = (html) => /<script\b/i.test(stripQuotedSrcdocValues(html));

        const applyDisplayRegex = (text, role, skipRegex, depth = 0) => {
            const depthKey = skipRegex ? '' : getDisplayRegexDepthKey(depth, role);
            // 同一条回复的宽度检测和正文渲染共用正则处理结果。
            if (lastDisplay?.text === text && lastDisplay.role === role
                && lastDisplay.skipRegex === skipRegex && lastDisplay.depthKey === depthKey) {
                return lastDisplay.result;
            }
            const replaced = replaceUserPlaceholder(text);
            let result = skipRegex ? replaced : processRegex(replaced, { isDisplay: true, role, depth });
            if (!skipRegex && /\{\{\s*user\s*\}\}/i.test(result)) {
                result = replaceUserPlaceholderInHtml(result);
            }
            lastDisplay = { text, role, skipRegex, depthKey, result };
            return result;
        };

        const contentUsesHtmlFrame = (text, role = 'assistant', skipRegex = false, depth = 0) => {
            if (!text) return false;
            const depthKey = skipRegex ? '' : getDisplayRegexDepthKey(depth, role);
            const cacheKey = `${role}_${skipRegex}_${depthKey}_${text}`;
            const cached = frameDetectionCache.get(cacheKey);
            if (cached !== undefined) return cached;

            const trimmed = applyDisplayRegex(text, role, skipRegex, depth).trim();
            let usesFrame = false;
            const codeFencePattern = /```([^\n`]*)\n?([\s\S]*?)```/g;
            let codeMatch;
            while ((codeMatch = codeFencePattern.exec(trimmed)) !== null) {
                const language = codeMatch[1] || '';
                const content = codeMatch[2] || '';
                if (/\b(html|xml)\b/i.test(language)
                    || /^\s*<(!doctype|html|head|body|div|span|style|script|table|img)/i.test(content)) {
                    usesFrame = true;
                    break;
                }
            }
            if (!usesFrame && !trimmed.includes('```')) {
                usesFrame = Boolean(findTopLevelHtmlDocumentMatch(trimmed))
                    || /^\s*<(style|script)\b/i.test(trimmed)
                    || (/^\s*<(div|table|section|article|aside|header|footer|style|script)\b/i.test(trimmed)
                        && hasDirectScriptTagOutsideSrcdoc(trimmed));
            }
            return frameDetectionCache.remember(cacheKey, usesFrame);
        };

        // DOMPurify 3.4+ 默认启用 SAFE_FOR_XML，会在白名单前无条件删除包含 </style>、</script>、--> 的属性
        //（包括角色卡高频使用的 <iframe srcdoc="..."> 控制器）并删掉含标签文本的 <textarea> 数据岛；
        // RP-Hub 为 HTML5 页面且显式允许角色卡通过 iframe[srcdoc] 渲染交互面板，因此关闭 SAFE_FOR_XML。
        const cleanConfig = {
            ADD_TAGS: ['details', 'summary', 'iframe', 'svg', 'path', 'g', 'circle', 'rect', 'defs', 'linearGradient', 'stop', 'style', 'div', 'span', 'script', 'button', 'input'],
            ADD_ATTR: ['style', 'open', 'srcdoc', 'sandbox', 'frameborder', 'allow', 'allowfullscreen', 'class', 'id', 'viewBox', 'fill', 'stroke', 'stroke-width', 'd', 'stroke-linecap', 'stroke-linejoin', 'x1', 'y1', 'x2', 'y2', 'offset', 'stop-color', 'stop-opacity', 'width', 'height', 'onclick', 'onchange', 'oninput', 'onsubmit', 'type', 'value', 'checked', 'data-slash'],
            FORBID_ATTR: ['onmouseover', 'onload'],
            FORCE_BODY: true,
            SAFE_FOR_XML: false
        };

        const sanitizeMarkdown = (text) => DOMPurify.sanitize(marked.parse(text), cleanConfig);
        const markdownOnlyRenderer = new marked.Renderer();
        markdownOnlyRenderer.html = token => String(typeof token === 'string' ? token : token.text)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        const createIframe = (html) => createExecutableHtmlIframe(html, 'border-t border-gray-200 shadow-sm');

        const replaceHtmlCodeBlocks = (documentNode) => {
            let modified = false;
            documentNode.querySelectorAll('pre code').forEach(block => {
                const rawHtml = block.textContent;
                const hasHtmlLanguage = block.classList.contains('language-html') || block.classList.contains('language-xml');
                const looksLikeHtml = /^\s*<(!doctype|html|head|body|div|span|style|script|table|img)/i.test(rawHtml);
                if (!hasHtmlLanguage && !looksLikeHtml) return;
                const pre = block.parentElement;
                if (!pre?.parentNode) return;
                pre.parentNode.replaceChild(createIframe(rawHtml), pre);
                modified = true;
            });
            return modified;
        };

        const replaceEscapedHtmlParagraphs = (documentNode) => {
            let modified = false;
            documentNode.querySelectorAll('p').forEach(paragraph => {
                if (!/^\s*</.test(paragraph.innerHTML)) return;
                const rawHtml = paragraph.textContent;
                if (!/^\s*<(!doctype|html|head|body|div|span|style|script|table|img)/i.test(rawHtml)) return;
                if (!paragraph.parentNode) return;
                paragraph.parentNode.replaceChild(createIframe(rawHtml), paragraph);
                modified = true;
            });
            return modified;
        };

        const replaceScriptedPanels = (documentNode) => {
            let modified = false;
            documentNode.querySelectorAll('div[style*="position"], div[style*="background"], div[class*="panel"]').forEach(panel => {
                if (!panel.querySelector('script') || !panel.parentNode) return;
                panel.parentNode.replaceChild(createIframe(panel.outerHTML), panel);
                modified = true;
            });
            return modified;
        };

        // 正文里的记忆引用 [M12]：编号变成可点的小角标，并给它前面那句话加下划线。
        // 往回找到句末标点、上一处引用或段落开头为止；跨格式的长句只会划到能可靠切开的位置。
        const MEMORY_CITATION_PATTERN = /((?:\[M\d{1,6}\])+)/;
        // 引号里的句末标点后面紧跟“她说”之类的叙述时不算断句，整句一起划线。
        const SENTENCE_END_PATTERN = /[。！？!?…]+(?![。！？!?…])(?:[”’」』"']+(?=$|[\s“‘「『"'])|(?![”’」』"']))\s*|\n+/g;
        const TRAILING_PUNCTUATION_PATTERN = /[\s。！？!?…，,；;：:”’」』）)"']+$/;
        const underlineCitedSentence = (cite) => {
            const nodes = [];
            let following = '';
            for (let node = cite.previousSibling; node; node = node.previousSibling) {
                if (node.nodeType === 1 && node.matches('.memory-cite, .memory-cite-text, br, img, iframe')) break;
                const text = node.textContent;
                // 句子自己的句末标点紧挨着引用，不能当成上一句的结尾；带上后面已划进来的文字一起判断，
                // 正则给引语单独加了样式时，问号和标签外的引号、叙述仍连成一句。
                const body = nodes.length ? text : text.replace(TRAILING_PUNCTUATION_PATTERN, '');
                let boundary = -1;
                for (const match of (body + following).matchAll(SENTENCE_END_PATTERN)) {
                    if (match.index < body.length) boundary = Math.min(match.index + match[0].length, body.length);
                }
                if (boundary < 0) {
                    nodes.unshift(node);
                    following = text + following;
                    continue;
                }
                if (node.nodeType === 3 && boundary < text.length) nodes.unshift(node.splitText(boundary));
                else if (node.nodeType === 1 && !nodes.length) nodes.unshift(node);
                break;
            }
            if (!nodes.some(node => node.textContent.trim())) return;
            const span = cite.ownerDocument.createElement('span');
            span.className = 'memory-cite-text';
            span.dataset.memoryNos = cite.dataset.memoryNos;
            nodes[0].before(span);
            span.append(...nodes);
        };
        const decorateMemoryCitations = (documentNode) => {
            const textNodes = [];
            const walker = documentNode.createTreeWalker(documentNode.body, NodeFilter.SHOW_TEXT);
            while (walker.nextNode()) {
                const node = walker.currentNode;
                if (MEMORY_CITATION_PATTERN.test(node.nodeValue) && !node.parentElement?.closest('pre, code, a, button, script, style, textarea')) textNodes.push(node);
            }
            textNodes.forEach(node => {
                const fragment = documentNode.createDocumentFragment();
                node.nodeValue.split(MEMORY_CITATION_PATTERN).forEach((part, index) => {
                    if (index % 2 === 0) {
                        if (part) fragment.append(part);
                        return;
                    }
                    const numbers = part.match(/\d+/g);
                    const cite = documentNode.createElement('button');
                    cite.type = 'button';
                    cite.className = 'memory-cite';
                    cite.dataset.memoryNos = numbers.join(',');
                    // 角标显示记忆对应的轮次：单轮如 3，合并总结如 1-5；找不到的记忆显示问号。
                    const labels = numbers.map(no => getMemoryCitationLabel(Number(no)) || '?');
                    cite.setAttribute('aria-label', `查看判断依据：第 ${labels.join('、')} 轮`);
                    cite.textContent = labels.join(',');
                    fragment.append(cite);
                });
                node.replaceWith(fragment);
            });
            documentNode.querySelectorAll('.memory-cite').forEach(underlineCitedSentence);
            return textNodes.length > 0;
        };
        // 以 HTML 开头的回复不经过 Markdown，正文文字直接挂在最外层；消息容器会把最外层的每个子元素排成单独一块，
        // 所以把带引用的那段行内内容包进段落，角标才会跟在句末。
        const BLOCK_TAG_PATTERN = /^(ADDRESS|ARTICLE|ASIDE|BLOCKQUOTE|DETAILS|DIV|DL|FIELDSET|FIGURE|FOOTER|FORM|H[1-6]|HEADER|HR|IFRAME|LI|MAIN|NAV|OL|P|PRE|SCRIPT|SECTION|STYLE|TABLE|UL)$/;
        const wrapLooseCitationText = (documentNode) => {
            const body = documentNode.body;
            const isInline = node => node && (node.nodeType === 3 || (node.nodeType === 1 && !BLOCK_TAG_PATTERN.test(node.tagName)));
            [...body.childNodes].forEach(node => {
                if (node.parentNode !== body || node.nodeType !== 3 || !MEMORY_CITATION_PATTERN.test(node.nodeValue)) return;
                let start = node;
                let end = node;
                while (isInline(start.previousSibling)) start = start.previousSibling;
                while (isInline(end.nextSibling)) end = end.nextSibling;
                const paragraph = documentNode.createElement('p');
                start.before(paragraph);
                for (let current = start, next; current; current = next) {
                    next = current === end ? null : current.nextSibling;
                    paragraph.append(current);
                }
            });
        };
        // 正则替换成 HTML、或本身以 HTML 开头的回复走单独的渲染分支，也要补上记忆引用。
        const decorateHtml = (html, role) => {
            if (role !== 'assistant' || !/\[M\d/.test(html)) return html;
            const documentNode = new DOMParser().parseFromString(html, 'text/html');
            wrapLooseCitationText(documentNode);
            return decorateMemoryCitations(documentNode) ? documentNode.body.innerHTML : html;
        };
        // 美化正则可能会改写方括号（例如把 [状态] 变成标签），先把引用换成正则碰不到的占位符，替换完再还原。
        const protectCitations = text => text.replace(/\[M(\d{1,6})\]/g, '\uE000M$1\uE001');
        const restoreCitations = text => text.replace(/\uE000M(\d{1,6})\uE001/g, '[M$1]');

        const renderLeadingHtmlDocument = (processed, role) => {
            const sanitized = DOMPurify.sanitize(processed, cleanConfig);
            try {
                const documentNode = new DOMParser().parseFromString(sanitized, 'text/html');
                const body = documentNode.body;
                const isInlineNode = node => node && (
                    node.nodeType === 3 || (node.nodeType === 1 && !BLOCK_TAG_PATTERN.test(node.tagName))
                );
                const inlineRuns = [];
                let currentRun = [];
                [...body.childNodes].forEach(node => {
                    if (isInlineNode(node)) {
                        currentRun.push(node);
                    } else if (currentRun.length) {
                        inlineRuns.push(currentRun);
                        currentRun = [];
                    }
                });
                if (currentRun.length) inlineRuns.push(currentRun);

                let convertedMarkdown = false;
                inlineRuns.forEach(run => {
                    const hasVisibleText = run.some(node => (
                        node.nodeType === 3
                            ? /\S/.test(node.nodeValue || '')
                            : /\S/.test(node.textContent || '') || node.tagName === 'IMG'
                    ));
                    if (!hasVisibleText) return;
                    const runMarkdown = run.map(node => (
                        node.nodeType === 3
                            ? String(node.nodeValue || '').replace(/&/g, '&amp;').replace(/</g, '&lt;')
                            : node.outerHTML
                    )).join('').trim();
                    if (!runMarkdown) return;
                    const parsedRun = new DOMParser().parseFromString(sanitizeMarkdown(runMarkdown), 'text/html');
                    const fragment = documentNode.createDocumentFragment();
                    [...parsedRun.body.childNodes].forEach(child => fragment.appendChild(documentNode.importNode(child, true)));
                    run[0].before(fragment);
                    run.forEach(node => node.remove());
                    convertedMarkdown = true;
                });

                const panelsChanged = replaceScriptedPanels(documentNode);
                const citationsChanged = role === 'assistant' && /\[M\d/.test(documentNode.body.innerHTML)
                    && decorateMemoryCitations(documentNode);
                if (convertedMarkdown || panelsChanged || citationsChanged) {
                    return documentNode.body.innerHTML;
                }
            } catch (error) {
                console.error('Error rendering mixed HTML/Markdown message:', error);
            }
            return decorateHtml(sanitized, role);
        };

        const renderMarkdown = (text, role = 'assistant', skipRegex = false, allowHtml = true, depth = 0) => {
            if (!text) return '';
            // 记忆的轮次会随删改楼层变化，带引用的回复按当前对照表缓存，轮次变了角标跟着更新。
            const citationVersion = role === 'assistant' && text.includes('[M') ? getMemoryCitationVersion() : '';
            const depthKey = skipRegex ? '' : getDisplayRegexDepthKey(depth, role);
            const cacheKey = `${role}_${skipRegex}_${allowHtml}_${depthKey}_${citationVersion}_${text}`;
            const cached = renderedCache.get(cacheKey);
            if (cached !== undefined) return cached;

            let processed = role === 'assistant'
                ? restoreCitations(applyDisplayRegex(protectCitations(text), role, skipRegex, depth))
                : applyDisplayRegex(text, role, skipRegex, depth);
            if (!allowHtml) {
                const html = DOMPurify.sanitize(marked.parse(processed, { renderer: markdownOnlyRenderer }));
                return renderedCache.remember(cacheKey, decorateHtml(html, role));
            }
            const trimmed = processed.trim();
            const htmlMatch = !trimmed.includes('```') ? findTopLevelHtmlDocumentMatch(trimmed) : null;

            if (htmlMatch) {
                const startIndex = htmlMatch.index;
                const closeTag = '</html>';
                const closeIndex = trimmed.toLowerCase().lastIndexOf(closeTag);
                const hasCloseTag = closeIndex !== -1 && closeIndex > startIndex;
                const endIndex = hasCloseTag ? closeIndex + closeTag.length : trimmed.length;
                const htmlContent = trimmed.substring(startIndex, endIndex);
                const preText = trimmed.substring(0, startIndex);
                const postText = hasCloseTag ? trimmed.substring(endIndex) : '';
                const container = document.createElement('div');
                container.className = 'html-card-container';
                container.style.margin = '0';
                container.style.paddingBottom = '0';
                container.style.marginBottom = '-1px';
                container.appendChild(createIframe(htmlContent));
                const result = [
                    preText.trim() ? decorateHtml(sanitizeMarkdown(preText), role) : '',
                    container.outerHTML,
                    postText.trim() ? decorateHtml(sanitizeMarkdown(postText), role) : ''
                ].join('');
                return renderedCache.remember(cacheKey, result);
            }

            if (/^\s*<(div|table|section|article|aside|header|footer|style|script)\b/i.test(trimmed)
                && !trimmed.includes('```')) {
                // 以 <style>/<div>/<script> 开头且包含顶层 <script>（非 iframe[srcdoc] 控制器）的完整交互片段，
                // 直接走隔离 iframe：既保证脚本可执行，又防止卡片里的 <style>body{...}</style> 污染宿主页面。
                if (hasDirectScriptTagOutsideSrcdoc(trimmed)) {
                    const container = document.createElement('div');
                    container.className = 'html-card-container';
                    container.style.margin = '0';
                    container.style.paddingBottom = '0';
                    container.style.marginBottom = '-1px';
                    container.appendChild(createIframe(trimmed));
                    return renderedCache.remember(cacheKey, container.outerHTML);
                }
                return renderedCache.remember(cacheKey, renderLeadingHtmlDocument(processed, role));
            }

            if (!trimmed.includes('```') && findTopLevelHtmlDocumentMatch(trimmed)) {
                processed = processed
                    .replace(/<!DOCTYPE html>/gi, '')
                    .replace(/<\/?html[^>]*>/gi, '')
                    .replace(/<\/?head[^>]*>/gi, '')
                    .replace(/<\/?body[^>]*>/gi, '');
            }

            const html = sanitizeMarkdown(processed);
            if (!/<pre\b|<script\b|<p\b[^>]*>\s*<|\[M|&/i.test(html)) {
                return renderedCache.remember(cacheKey, html);
            }
            try {
                const documentNode = new DOMParser().parseFromString(html, 'text/html');
                const codeBlocksChanged = replaceHtmlCodeBlocks(documentNode);
                const paragraphsChanged = replaceEscapedHtmlParagraphs(documentNode);
                const panelsChanged = replaceScriptedPanels(documentNode);
                const citationsChanged = role === 'assistant' && decorateMemoryCitations(documentNode);
                const modified = codeBlocksChanged || paragraphsChanged || panelsChanged || citationsChanged;
                if (modified) return renderedCache.remember(cacheKey, documentNode.body.innerHTML);
            } catch (error) {
                console.error('Error rendering HTML preview:', error);
            }
            return renderedCache.remember(cacheKey, html);
        };

        return { clearCaches, contentUsesHtmlFrame, decorateMemoryCitations, renderMarkdown };
    };

    window.RPHubMessageRenderer = Object.freeze({ createMessageRenderer });
})();

// --- Application composables ---
(function () {
    const { computed, reactive, ref, watch } = Vue;

    const useTokenUsage = ({
        pageSize = 10,
        cloneForStorage,
        confirm,
        ensureStorage,
        generateUUID,
        getApiKey,
        getApiUrl,
        normalizeApiUsage,
        saveStoredValue,
        saveUsageRecord,
        toast
    }) => {
        const tokenUsageHistory = Vue.shallowRef([]);
        const tokenUsagePage = ref(1);
        const tokenUsageFilter = ref('all');
        const tokenUsageTimeFilter = ref('all');
        const showTokenUsageTimeFilter = ref(false);
        const tokenUsageTimeFilterOptions = Object.freeze([
            { value: 'all', label: '全部' },
            { value: '24h', label: '24小时' },
            { value: '7d', label: '7天' },
            { value: '30d', label: '30天' }
        ]);
        const tokenUsageTimeRanges = Object.freeze({
            '24h': 24 * 60 * 60 * 1000,
            '7d': 7 * 24 * 60 * 60 * 1000,
            '30d': 30 * 24 * 60 * 60 * 1000
        });
        const tokenUsageTimeFilterLabel = computed(() => (
            tokenUsageTimeFilterOptions.find(option => option.value === tokenUsageTimeFilter.value)?.label || '全部'
        ));
        const getTokenUsageCategory = (type) => {
            if (['summary', 'embedding'].includes(type)) return 'memory';
            if (type === 'ui_template') return 'variables';
            return 'chat';
        };
        const filteredTokenUsageHistory = computed(() => {
            const timeRange = tokenUsageTimeRanges[tokenUsageTimeFilter.value];
            const cutoff = timeRange ? Date.now() - timeRange : 0;
            return tokenUsageHistory.value.filter(record => {
                const matchesType = tokenUsageFilter.value === 'all'
                    || getTokenUsageCategory(record.type) === tokenUsageFilter.value;
                if (!matchesType || !timeRange) return matchesType;
                const timestamp = Number(record.timestamp);
                return Number.isFinite(timestamp) && timestamp >= cutoff;
            });
        });
        const getUncachedInputTokens = (record) => {
            if (!Number.isFinite(record?.inputTokens)) return null;
            const cached = Number.isFinite(record.cacheReadTokens) ? record.cacheReadTokens : 0;
            return Math.max(0, record.inputTokens - cached);
        };
        const tokenUsageStats = computed(() => filteredTokenUsageHistory.value.reduce((stats, record) => {
            const inputTokens = getUncachedInputTokens(record);
            if (inputTokens !== null) {
                stats.inputTokens += inputTokens;
                stats.inputTokensReports++;
            }
            ['outputTokens', 'cacheReadTokens'].forEach(key => {
                if (!Number.isFinite(record[key])) return;
                stats[key] += record[key];
                stats[`${key}Reports`]++;
            });
            return stats;
        }, {
            inputTokens: 0,
            inputTokensReports: 0,
            outputTokens: 0,
            outputTokensReports: 0,
            cacheReadTokens: 0,
            cacheReadTokensReports: 0
        }));
        const tokenUsagePageCount = computed(() => Math.max(
            1,
            Math.ceil(filteredTokenUsageHistory.value.length / pageSize)
        ));
        const displayedTokenUsageHistory = computed(() => {
            const start = (tokenUsagePage.value - 1) * pageSize;
            return filteredTokenUsageHistory.value.slice(start, start + pageSize);
        });
        const latestMainTokenUsage = computed(() => tokenUsageHistory.value.find(
            record => record.type === 'chat' || record.type === 'tool_continuation'
        ) || null);
        const formatLatestTokenCount = value => {
            const count = Number(value || 0);
            if (count <= 0) return '0.00w';
            return `${Math.max(0.01, count / 10000).toFixed(2)}w`;
        };

        let saveQueue = Promise.resolve();
        const unsupportedQuotaRoots = new Set();
        const persistUsageRecord = (record) => {
            if (typeof saveUsageRecord === 'function') return saveUsageRecord(record);
            const snapshot = typeof cloneForStorage === 'function' ? cloneForStorage(tokenUsageHistory.value) : tokenUsageHistory.value;
            const saveTask = async () => {
                if (typeof ensureStorage === 'function') await ensureStorage();
                await saveStoredValue('token_usage_history', snapshot, { clone: false });
            };
            saveQueue = saveQueue.then(saveTask, saveTask);
            return saveQueue;
        };
        const saveUsage = record => persistUsageRecord(record).catch(error =>
            console.error('Token usage history save failed:', error));
        const fetchLatestQuota = async (record, apiKey) => {
            try {
                const apiRoot = String(record.apiUrl || '').replace(/\s+/g, '').replace(/\/+$/, '')
                    .replace(/\/(?:chat\/completions|responses|embeddings|models)$/i, '')
                    .replace(/\/v\d+(?:(?:alpha|beta)\d*)?(?:\/openai)?$/i, '');
                if (!apiRoot || unsupportedQuotaRoots.has(apiRoot)) return;
                const getLogKey = log => String(log?.request_id || [log?.created_at, log?.model_name, log?.prompt_tokens, log?.completion_tokens].join('|'));
                for (const delay of [500, 5000]) {
                    if (unsupportedQuotaRoots.has(apiRoot)) return;
                    await new Promise(resolve => setTimeout(resolve, delay));
                    const response = await fetch(`${apiRoot}/api/log/token`, {
                        headers: { Authorization: `Bearer ${apiKey}` }
                    });
                    if (response.status === 401 || response.status === 403 || response.status === 404 || response.status === 405 || response.status === 501) {
                        unsupportedQuotaRoots.add(apiRoot);
                        return;
                    }
                    if (!response.ok) throw new Error(`HTTP ${response.status}`);
                    let payload;
                    try {
                        payload = await response.json();
                    } catch (_) {
                        unsupportedQuotaRoots.add(apiRoot);
                        return;
                    }
                    if (!Array.isArray(payload?.data) && !Array.isArray(payload?.data?.items)) {
                        unsupportedQuotaRoots.add(apiRoot);
                        return;
                    }
                    const logs = Array.isArray(payload?.data) ? payload.data : payload.data.items;
                    const claimedLogs = new Set(tokenUsageHistory.value.map(item => item.usageLogKey).filter(Boolean));
                    const log = logs.filter(item => !claimedLogs.has(getLogKey(item))
                        && Number(item?.type) === 2
                        && String(item?.model_name || '') === record.model
                        && Math.abs(Number(item?.created_at) * 1000 - record.timestamp) < 120000
                        && (!Number.isFinite(record.inputTokens) || Number(item?.prompt_tokens) === record.inputTokens)
                        && (!Number.isFinite(record.outputTokens) || Number(item?.completion_tokens) === record.outputTokens))
                        .sort((a, b) => Math.abs(Number(a.created_at) * 1000 - record.timestamp) - Math.abs(Number(b.created_at) * 1000 - record.timestamp))[0];
                    if (!log || !Number.isFinite(Number(log.quota))) continue;
                    if (!tokenUsageHistory.value.includes(record)) return;
                    record.actualQuota = Number(log.quota);
                    record.usageGroup = String(log.group || '');
                    record.usageLogKey = getLogKey(log);
                    saveUsage(record);
                    return;
                }
            } catch (error) {
                if (error instanceof TypeError) {
                    const apiRoot = String(record.apiUrl || '').replace(/\s+/g, '').replace(/\/+$/, '')
                        .replace(/\/(?:chat\/completions|responses|embeddings|models)$/i, '')
                        .replace(/\/v\d+(?:(?:alpha|beta)\d*)?(?:\/openai)?$/i, '');
                    if (apiRoot) unsupportedQuotaRoots.add(apiRoot);
                    return;
                }
                console.warn('New API usage log fetch failed:', error);
            }
        };
        const recordApiUsage = (usage, meta = {}) => {
            const record = reactive({
                id: generateUUID(),
                timestamp: Date.now(),
                type: meta.type || 'chat',
                model: String(meta.model || ''),
                apiUrl: String(meta.apiUrl ?? getApiUrl?.() ?? ''),
                isStream: meta.isStream === true,
                durationMs: Number.isFinite(meta.durationMs) ? Math.max(0, meta.durationMs) : null,
                outputCharacters: Number.isFinite(meta.outputCharacters) ? Math.max(0, meta.outputCharacters) : null,
                ...normalizeApiUsage(usage)
            });
            tokenUsageHistory.value.unshift(record);
            Vue.triggerRef(tokenUsageHistory);
            const apiKey = String(meta.apiKey ?? getApiKey?.() ?? '').trim();
            if (record.apiUrl && apiKey) fetchLatestQuota(record, apiKey);
            saveUsage(record);
        };
        const clearTokenUsageHistory = () => {
            confirm('确定要清空全部 Token 用量记录吗？此操作无法撤销。', async () => {
                const previous = tokenUsageHistory.value;
                tokenUsageHistory.value = [];
                tokenUsagePage.value = 1;
                try {
                    await persistUsageRecord(null);
                } catch {
                    tokenUsageHistory.value = tokenUsageHistory.value.concat(previous);
                    toast('用量记录清空失败，请重试', 'error');
                    return;
                }
                toast('Token 用量记录已清空', 'success');
            });
        };

        watch([tokenUsageFilter, tokenUsageTimeFilter], () => { tokenUsagePage.value = 1; });
        watch(() => tokenUsagePage.value > 1 && tokenUsagePageCount.value, count => {
            if (count && tokenUsagePage.value > count) tokenUsagePage.value = count;
        });

        return {
            clearTokenUsageHistory,
            displayedTokenUsageHistory,
            filteredTokenUsageHistory,
            formatLatestTokenCount,
            formatTokenAggregate: (value, reports) => {
                if (reports <= 0 || value <= 0) return '0';
                if (value >= 1e9) return `${Number((value / 1e9).toFixed(2))}B`;
                if (value >= 1e6) return `${Number((value / 1e6).toFixed(2))}M`;
                return value.toLocaleString();
            },
            formatTokenCount: (value) => Number.isFinite(value) ? value.toLocaleString() : '0',
            formatTokenUsageTime: (timestamp) => {
                const date = new Date(timestamp);
                const year = date.getFullYear() === new Date().getFullYear() ? undefined : 'numeric';
                return date.toLocaleString('zh-CN', { year, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
            },
            getTokenUsageCategory,
            getUncachedInputTokens,
            latestMainTokenUsage,
            recordApiUsage,
            showTokenUsageTimeFilter,
            tokenUsageFilter,
            tokenUsageHistory,
            tokenUsagePage,
            tokenUsagePageCount,
            tokenUsageStats,
            tokenUsageTimeFilter,
            tokenUsageTimeFilterLabel,
            tokenUsageTimeFilterOptions
        };
    };

    const useStorageManagement = ({
        characters,
        confirm,
        deleteStorageKeys,
        ensureStorage,
        getBranchOwnerId,
        getLegacyDb,
        getMainDb,
        getStorageLogicalKey,
        globalUiTemplates,
        readStorageKeys,
        saveStoredValue,
        scanStorageEntries,
        scopedStorageNames,
        toast
    }) => {
        const categories = Object.freeze([
            { key: 'characters', label: '角色卡', color: '#4659e2' },
            { key: 'chat', label: '聊天记录', color: '#7b8ff8' },
            { key: 'classic', label: '记忆系统', color: '#4fb3a4' },
            { key: 'other', label: '其他', color: '#9d9dab' }
        ]);
        const storageStats = reactive({
            loading: false,
            cleaning: false,
            hasMeasured: false,
            error: '',
            usage: 0,
            quota: 0,
            orphanedBytes: 0,
            orphanedItems: 0,
            categories: []
        });
        let unusedSnapshot = { mainKeys: [], legacyKeys: [], templateRuntimeKeys: [] };

        const formatStorageSize = (bytes) => {
            const size = Math.max(0, Number(bytes) || 0);
            if (size < 1024) return `${Math.round(size)} B`;
            const units = ['KB', 'MB', 'GB'];
            let value = size / 1024;
            let unit = units[0];
            for (let index = 1; index < units.length && value >= 1024; index++) {
                value /= 1024;
                unit = units[index];
            }
            return `${value >= 10 ? value.toFixed(1) : value.toFixed(2)} ${unit}`;
        };
        const getScopedStorageInfo = (logicalKey) => {
            for (const name of scopedStorageNames) {
                const prefix = `${name}_`;
                if (logicalKey.startsWith(prefix)) return { name, id: logicalKey.slice(prefix.length) };
            }
            return null;
        };
        const getStorageCategory = (logicalKey) => {
            if (logicalKey === 'characters') return 'characters';
            if (logicalKey.startsWith('chat_')) return 'chat';
            if (logicalKey.startsWith('classic_memories_')) return 'classic';
            return 'other';
        };
        const estimateStorageValueSize = (value, seen = new WeakSet()) => {
            if (value == null) return 0;
            if (typeof value === 'string') return value.length * 2;
            if (typeof value === 'number' || typeof value === 'bigint') return 8;
            if (typeof value === 'boolean') return 4;
            if (typeof value !== 'object') return 0;
            if (value instanceof Blob) return value.size;
            if (value instanceof ArrayBuffer) return value.byteLength;
            if (ArrayBuffer.isView(value)) return value.byteLength;
            if (seen.has(value)) return 0;
            seen.add(value);

            let bytes = 0;
            if (Array.isArray(value)) {
                if (value.length && typeof value[0] === 'number') return value.length * 8;
                value.forEach(item => { bytes += estimateStorageValueSize(item, seen); });
            } else {
                Object.keys(value).forEach(key => {
                    bytes += key.length * 2 + estimateStorageValueSize(value[key], seen);
                });
            }
            return bytes;
        };
        const estimateStorageEntrySize = (key, value) => String(key).length * 2 + estimateStorageValueSize(value);

        const refreshStorageStats = async () => {
            if (storageStats.loading) return;
            storageStats.loading = true;
            storageStats.error = '';
            try {
                await ensureStorage();
                const [mainKeys, legacyKeys, estimate] = await Promise.all([
                    readStorageKeys(getMainDb()),
                    readStorageKeys(getLegacyDb()),
                    navigator.storage?.estimate?.().catch(() => ({})) || Promise.resolve({})
                ]);
                const mainLogicalKeys = new Set(mainKeys.map(getStorageLogicalKey));
                const scopedLogicalKeys = new Set([...mainKeys, ...legacyKeys]
                    .map(getStorageLogicalKey)
                    .filter(logicalKey => getScopedStorageInfo(logicalKey)));
                const liveCharacterIds = new Set(characters.value.map(character => character?.uuid).filter(Boolean));
                const isOrphanedEntry = (source, logicalKey) => {
                    // 旧正文分片已停用，仅在用户确认清理时删除。
                    if (logicalKey.startsWith('memories_')) return true;
                    if (source === 'legacy' && mainLogicalKeys.has(logicalKey)) return true;
                    const scoped = getScopedStorageInfo(logicalKey);
                    if (!scoped || liveCharacterIds.has(getBranchOwnerId(scoped.id))) return false;
                    if (scoped.name !== 'chat' || !/^\d+$/.test(scoped.id)) return true;
                    const character = characters.value[Number(scoped.id)];
                    return !character || (character.uuid && scopedLogicalKeys.has(`chat_${character.uuid}`));
                };

                const categoryBytes = new Map(categories.map(category => [category.key, 0]));
                const orphanedKeys = { main: [], legacy: [] };
                let orphanedEntryBytes = 0;
                const inspectEntry = (source, key, value) => {
                    const logicalKey = getStorageLogicalKey(key);
                    const bytes = estimateStorageEntrySize(key, value);
                    const category = getStorageCategory(logicalKey);
                    categoryBytes.set(category, categoryBytes.get(category) + bytes);
                    if (isOrphanedEntry(source, logicalKey)) {
                        orphanedKeys[source].push(key);
                        orphanedEntryBytes += bytes;
                    }
                };
                await scanStorageEntries(getMainDb(), 'main', inspectEntry);
                await scanStorageEntries(getLegacyDb(), 'legacy', inspectEntry);

                const templateRuntimeKeys = [];
                globalUiTemplates.value.forEach((template, templateIndex) => {
                    Object.keys(template.runtimeByCharacter || {}).forEach(characterId => {
                        if (!liveCharacterIds.has(getBranchOwnerId(characterId))) {
                            templateRuntimeKeys.push({ templateIndex, characterId });
                        }
                    });
                });
                const embeddedOrphanBytes = templateRuntimeKeys.reduce((total, item) => (
                    total + estimateStorageEntrySize(
                        item.characterId,
                        globalUiTemplates.value[item.templateIndex]?.runtimeByCharacter?.[item.characterId]
                    )
                ), 0);

                try {
                    for (let index = 0; index < localStorage.length; index++) {
                        const key = localStorage.key(index);
                        const bytes = estimateStorageEntrySize(key || '', localStorage.getItem(key) || '');
                        const category = getStorageCategory(key || '');
                        categoryBytes.set(category, categoryBytes.get(category) + bytes);
                    }
                } catch (_) { }

                const accountedBytes = [...categoryBytes.values()].reduce((total, bytes) => total + bytes, 0);
                const measuredUsage = Number(estimate.usage) || accountedBytes;
                const sizeScale = accountedBytes > 0 ? measuredUsage / accountedBytes : 1;
                storageStats.usage = measuredUsage;
                storageStats.quota = Number(estimate.quota) || 0;
                storageStats.orphanedBytes = (orphanedEntryBytes + embeddedOrphanBytes) * sizeScale;
                storageStats.orphanedItems = orphanedKeys.main.length + orphanedKeys.legacy.length
                    + templateRuntimeKeys.length;
                storageStats.categories = categories
                    .map(category => ({ ...category, bytes: (categoryBytes.get(category.key) || 0) * sizeScale }))
                    .filter(category => category.bytes > 0);
                unusedSnapshot = {
                    mainKeys: orphanedKeys.main,
                    legacyKeys: orphanedKeys.legacy,
                    templateRuntimeKeys
                };
                storageStats.hasMeasured = true;
            } catch (error) {
                console.error('Failed to inspect storage:', error);
                storageStats.error = '读取存储信息失败，请稍后重试';
                storageStats.orphanedBytes = 0;
                storageStats.orphanedItems = 0;
                storageStats.categories = [];
                unusedSnapshot = { mainKeys: [], legacyKeys: [], templateRuntimeKeys: [] };
            } finally {
                storageStats.loading = false;
            }
        };

        const cleanupUnusedStorage = async () => {
            await refreshStorageStats();
            if (storageStats.error) return;
            if (storageStats.orphanedItems === 0) {
                toast('没有发现无用残留', 'info');
                return;
            }
            const snapshot = {
                mainKeys: [...unusedSnapshot.mainKeys],
                legacyKeys: [...unusedSnapshot.legacyKeys],
                templateRuntimeKeys: unusedSnapshot.templateRuntimeKeys.map(item => ({ ...item }))
            };
            const orphanedBytes = storageStats.orphanedBytes;
            const orphanedItems = storageStats.orphanedItems;
            confirm(
                `将清理 ${orphanedItems} 项无用残留（约 ${formatStorageSize(orphanedBytes)}）。现有角色的数据不会受到影响。`,
                async () => {
                    storageStats.cleaning = true;
                    try {
                        await Promise.all([
                            deleteStorageKeys(getMainDb(), snapshot.mainKeys),
                            deleteStorageKeys(getLegacyDb(), snapshot.legacyKeys)
                        ]);
                        snapshot.templateRuntimeKeys.forEach(({ templateIndex, characterId }) => {
                            const runtime = globalUiTemplates.value[templateIndex]?.runtimeByCharacter;
                            if (runtime) delete runtime[characterId];
                        });
                        await Promise.all([
                            saveStoredValue('global_ui_templates', globalUiTemplates.value)
                        ]);
                        await refreshStorageStats();
                        toast(`已清理 ${orphanedItems} 项无用残留，约 ${formatStorageSize(orphanedBytes)}`, 'success');
                    } catch (error) {
                        console.error('Failed to clean unused storage:', error);
                        toast('清理失败，请稍后重试', 'error');
                    } finally {
                        storageStats.cleaning = false;
                    }
                }
            );
        };

        return { cleanupUnusedStorage, formatStorageSize, refreshStorageStats, storageStats };
    };

    const INPUT_AUTO_HIDE_DEFAULTS = Object.freeze({
        minScrollableDistance: 160,
        bottomRevealThreshold: 72,
        hideDownDelta: 48,
        showUpDelta: 28,
        topSafeZone: 24
    });

    const evaluateInputAutoHideScroll = (state = {}, metrics = {}, config = INPUT_AUTO_HIDE_DEFAULTS) => {
        const scrollTop = Number(metrics.scrollTop) || 0;
        const scrollHeight = Number(metrics.scrollHeight) || 0;
        const clientHeight = Number(metrics.clientHeight) || 0;
        const maxScroll = Math.max(0, scrollHeight - clientHeight);
        const clampedTop = Math.max(0, Math.min(scrollTop, maxScroll));

        if (!metrics.enabled || metrics.locked || maxScroll < config.minScrollableDistance) {
            return { hidden: false, lastScrollTop: clampedTop, downAccum: 0, upAccum: 0 };
        }

        const distanceFromBottom = maxScroll - clampedTop;
        if (distanceFromBottom <= config.bottomRevealThreshold) {
            return { hidden: false, lastScrollTop: clampedTop, downAccum: 0, upAccum: 0 };
        }

        let hidden = Boolean(state.hidden);
        let downAccum = Number(state.downAccum) || 0;
        let upAccum = Number(state.upAccum) || 0;

        if (state.lastScrollTop === null || state.lastScrollTop === undefined || !Number.isFinite(Number(state.lastScrollTop))) {
            return { hidden, lastScrollTop: clampedTop, downAccum: 0, upAccum: 0 };
        }

        const delta = clampedTop - Number(state.lastScrollTop);
        if (delta > 0) {
            upAccum = 0;
            downAccum += delta;
            if (clampedTop > config.topSafeZone && downAccum >= config.hideDownDelta) {
                hidden = true;
                downAccum = 0;
            }
        } else if (delta < 0) {
            downAccum = 0;
            upAccum += -delta;
            if (upAccum >= config.showUpDelta) {
                hidden = false;
                upAccum = 0;
            }
        }

        return { hidden, lastScrollTop: clampedTop, downAccum, upAccum };
    };

    window.RPHubComposables = Object.freeze({
        evaluateInputAutoHideScroll,
        INPUT_AUTO_HIDE_DEFAULTS,
        useStorageManagement,
        useTokenUsage
    });
})();
