'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../assets/js/api-utils.js'), 'utf8');
const token = 't'.repeat(40);

const makeClient = fetch => {
    const session = new Map();
    const window = {
        sessionStorage: {
            getItem: key => session.get(key) ?? null,
            setItem: (key, value) => session.set(key, value),
            removeItem: key => session.delete(key),
        },
        RPHubUtils: {
            extractApiErrorMessage: data => data?.error?.message || '',
            formatApiErrorMessage: status => `HTTP ${status}`,
            getApiUsagePayload: data => data?.usage || null,
        },
        RPHubCardUtils: {
            extractNativeReasoning: () => '',
            isNativeReasoningPart: () => false,
        },
    };
    vm.runInNewContext(source, { window, fetch, URL, Headers, AbortController, TextDecoder,
        setTimeout, clearTimeout, setInterval, clearInterval, console });
    return { client: window.RPHubApiClient, utils: window.RPHubApiUtils, session };
};

test('routes only selected HTTPS model origins and preserves provider authorization', async () => {
    const requests = [];
    const { client, session } = makeClient(async (url, init) => {
        requests.push({ url, init });
        return new Response('{"data":[]}', { headers: { 'Content-Type': 'application/json' } });
    });
    const status = client.configureGateway({
        url: 'https://rphub-gateway-preview.example.workers.dev/proxy',
        token, providerOrigins: 'https://api.example.com',
    });
    assert.equal(status.enabled, true);
    assert.equal('token' in status, false);
    assert.equal(session.size, 1);
    await client.requestJson({ url: 'https://api.example.com/v1/embeddings', apiKey: 'provider-key', body: { input: 'x' } });
    await client.requestJson({ url: 'https://direct.example.com/v1/models', apiKey: 'other-key' });
    assert.equal(requests[0].url, 'https://rphub-gateway-preview.example.workers.dev/proxy');
    assert.equal(requests[0].init.headers.get('X-RPHub-Target'), 'https://api.example.com/v1/embeddings');
    assert.equal(requests[0].init.headers.get('X-RPHub-Gateway-Token'), token);
    assert.equal(requests[0].init.headers.get('Authorization'), 'Bearer provider-key');
    assert.equal(requests[1].url, 'https://direct.example.com/v1/models');
    assert.equal(requests[1].init.headers.get('Authorization'), 'Bearer other-key');
    client.clearGatewayConfig();
    assert.equal(client.getGatewayStatus().enabled, false);
    assert.equal(session.size, 0);
});

test('adds OpenCode Go headers only to the Go API and keeps sessions stable', async () => {
    const requests = [];
    const { client, utils } = makeClient(async (url, init) => {
        requests.push({ url: String(url), init });
        if (String(url).endsWith('/models')) return new Response('{"data":[]}', { headers: { 'Content-Type': 'application/json' } });
        return new Response('{"choices":[{"message":{"content":"ok"}}]}', { headers: { 'Content-Type': 'application/json' } });
    });
    assert.equal(
        utils.buildApiEndpoint('https://opencode.ai/inference/go', 'chat/completions'),
        'https://opencode.ai/inference/go/openai/v1/chat/completions',
    );
    assert.equal(
        utils.buildApiEndpoint('https://opencode.ai/inference/go', 'models'),
        'https://opencode.ai/inference/go/v1/models',
    );
    assert.equal(
        utils.buildApiEndpoint('https://opencode.ai/zen/go', 'chat/completions'),
        'https://opencode.ai/zen/go/v1/chat/completions',
    );
    const sessionA = 'character-a__branch__branch-1';
    const sessionB = 'character-b__branch__branch-2';
    await client.requestChatCompletion({
        url: 'https://opencode.ai/inference/go/openai/v1/chat/completions',
        apiKey: 'key', model: 'go-model', sessionId: sessionA,
        messages: [{ role: 'user', content: 'hello' }],
    });
    await client.requestJson({
        url: 'https://opencode.ai/inference/go/v1/models', apiKey: 'key', sessionId: sessionA,
    });
    await client.requestChatCompletion({
        url: 'https://opencode.ai/zen/go/v1/chat/completions',
        apiKey: 'key', model: 'go-model', sessionId: sessionB,
        messages: [{ role: 'user', content: 'hello' }],
    });
    await client.requestJson({ url: 'https://example.test/v1/models', apiKey: 'key', sessionId: sessionA });
    const headerA1 = requests[0].init.headers.get('x-opencode-session');
    const headerA2 = requests[1].init.headers.get('x-opencode-session');
    const headerB = requests[2].init.headers.get('x-opencode-session');
    assert.match(headerA1, /^ses_rphub_[0-9a-f]{8}_[0-9a-f]+$/);
    assert.equal(headerA1, headerA2);
    assert.equal(headerA1, client.stableOpenCodeSession(sessionA));
    assert.equal(headerB, client.stableOpenCodeSession(sessionB));
    assert.notEqual(headerA1, headerB);
    assert.equal(requests[3].init.headers.has('x-opencode-session'), false);
    assert.equal(requests[1].url, 'https://opencode.ai/inference/go/v1/models');
});

test('adds the OpenCode Go session header to Responses requests', async () => {
    const requests = [];
    const { client } = makeClient(async (url, init) => {
        requests.push({ url: String(url), init });
        return new Response('{"output":[{"type":"message","content":[{"type":"output_text","text":"ok"}]}],"usage":{}}', {
            headers: { 'Content-Type': 'application/json' },
        });
    });
    await client.requestChatCompletion({
        url: 'https://opencode.ai/inference/go/openai/v1/responses',
        protocol: 'openai-responses', apiKey: 'key', model: 'go-model',
        sessionId: 'character__branch__branch', messages: [{ role: 'user', content: 'hello' }],
    });
    assert.match(requests[0].init.headers.get('x-opencode-session'), /^ses_rphub_[0-9a-f]{8}_[0-9a-f]+$/);
    assert.equal(JSON.parse(requests[0].init.body).input[0].content, 'hello');
});

test('rejects unsafe gateway configuration and unsupported proxied paths', async () => {
    const { client, session } = makeClient(async () => { throw new Error('must not fetch'); });
    for (const input of [
        { url: 'http://gateway.example/proxy', token, providerOrigins: 'https://api.example.com' },
        { url: 'https://gateway.example/proxy?key=x', token, providerOrigins: 'https://api.example.com' },
        { url: 'https://gateway.example/proxy', token: 'short', providerOrigins: 'https://api.example.com' },
        { url: 'https://gateway.example/proxy', token, providerOrigins: 'https://api.example.com/path' },
    ]) assert.throws(() => client.configureGateway(input));
    assert.equal(session.size, 0);
    client.configureGateway({ url: 'https://gateway.example/proxy', token,
        providerOrigins: 'https://api.example.com' });
    assert.throws(() => client.fetchModelApi('https://api.example.com/admin', {}), /模型端点/);
    assert.throws(() => client.fetchModelApi('https://api.example.com/v1/models?redirect=1', {}), /HTTPS 地址/);
});

test('recovers JSON completion or upstream errors mislabeled as text/event-stream and streams classic summaries', async () => {
    const encoder = new TextEncoder();
    const sseResponse = (chunks) => new Response(new ReadableStream({
        start(controller) {
            for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
            controller.close();
        }
    }), { status: 200, headers: { 'Content-Type': 'text/event-stream' } });

    let mode = 'json';
    const { client } = makeClient(async () => {
        if (mode === 'json') {
            return sseResponse(['\uFEFF{"choices":[{"message":{"content":"摘要完成"}}]}']);
        }
        if (mode === 'error') {
            return sseResponse(['{"error":{"message":"channel timeout"}}']);
        }
        return sseResponse([': keep-alive\n\ndata: [DONE]\n\n']);
    });

    const okResult = await client.requestChatCompletion({
        url: 'https://api.example.com/v1/chat/completions',
        apiKey: 'key', model: 'test-model', stream: true,
        messages: [{ role: 'user', content: 'hi' }],
    });
    assert.equal(okResult.content, '摘要完成');

    mode = 'error';
    await assert.rejects(() => client.requestChatCompletion({
        url: 'https://api.example.com/v1/chat/completions',
        apiKey: 'key', model: 'test-model', stream: true,
        messages: [{ role: 'user', content: 'hi' }],
    }), /channel timeout/);

    mode = 'empty-sse';
    await assert.rejects(() => client.requestChatCompletion({
        url: 'https://api.example.com/v1/chat/completions',
        apiKey: 'key', model: 'test-model', stream: true,
        messages: [{ role: 'user', content: 'hi' }],
    }), /API 未返回有效的模型响应/);

    const appSource = fs.readFileSync(path.join(__dirname, '../assets/js/app.js'), 'utf8');
    const summaryStart = appSource.indexOf('const requestClassicMemoryCompletion = ');
    const summaryEnd = appSource.indexOf('const requestClassicMemorySummary = ');
    assert.ok(summaryStart >= 0 && summaryEnd > summaryStart);
    assert.match(appSource.slice(summaryStart, summaryEnd), /stream:\s*!!settings\.stream,/);
});

test('handles versioned provider URLs, caches stream_options fallback, ignores success wrapper message, and streams novel comments', async () => {
    const requests = [];
    const { client, utils } = makeClient(async (_url, init) => {
        const body = JSON.parse(init.body);
        requests.push(body);
        if (body.stream_options) {
            return new Response(JSON.stringify({ error: { message: 'Unknown parameter: stream_options' } }), {
                status: 400, headers: { 'Content-Type': 'application/json' },
            });
        }
        return new Response('data: {"choices":[{"delta":{"content":"兼容成功"}}]}\n\ndata: [DONE]\n\n', {
            status: 200, headers: { 'Content-Type': 'text/event-stream' },
        });
    });

    assert.equal(utils.buildApiEndpoint('https://open.bigmodel.cn/api/paas/v4', 'chat/completions'), 'https://open.bigmodel.cn/api/paas/v4/chat/completions');
    assert.equal(utils.buildApiEndpoint('https://ark.cn-beijing.volces.com/api/v3', 'chat/completions'), 'https://ark.cn-beijing.volces.com/api/v3/chat/completions');
    assert.equal(utils.buildApiEndpoint('https://generativelanguage.googleapis.com/v1beta/openai', 'chat/completions'), 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions');
    assert.equal(utils.buildApiEndpoint('https://api.example.com/v1/chat/completions', 'models'), 'https://api.example.com/v1/models');
    assert.equal(utils.buildApiEndpoint('https://opencode.ai/inference/go', 'models'), 'https://opencode.ai/inference/go/v1/models');
    assert.equal(utils.buildApiEndpoint('https://api.example.com', 'models'), 'https://api.example.com/v1/models');

    const first = await client.requestChatCompletion({
        url: 'https://compat.example/v1/chat/completions',
        apiKey: 'key', model: 'glm-test', stream: true,
        messages: [{ role: 'user', content: 'hi' }],
    });
    assert.equal(first.content, '兼容成功');
    assert.equal(requests.length, 2);
    assert.deepEqual(requests[0].stream_options, { include_usage: true });
    assert.equal('stream_options' in requests[1], false);

    const second = await client.requestChatCompletion({
        url: 'https://compat.example/v1/chat/completions',
        apiKey: 'key', model: 'glm-test', stream: true,
        messages: [{ role: 'user', content: 'hi again' }],
    });
    assert.equal(second.content, '兼容成功');
    assert.equal(requests.length, 3);
    assert.equal('stream_options' in requests[2], false);

    const coreSrc = fs.readFileSync(path.join(__dirname, '../assets/js/core-utils.js'), 'utf8');
    const coreWin = { RPHubBuiltinContent: { prompts: {} } };
    vm.runInNewContext(coreSrc, {
        window: coreWin,
        document: { createElement: () => ({}) },
        localStorage: { getItem: () => null },
        console,
        Object,
        Array,
        Set,
        Map,
        RegExp,
        String,
        Number,
        Boolean,
        JSON,
    });
    assert.equal(coreWin.RPHubUtils.extractApiErrorMessage({ choices: [{ message: { content: 'ok' } }], message: 'success' }), '');
    assert.equal(coreWin.RPHubUtils.extractApiErrorMessage({ data: [{ id: 'm1' }], message: 'ok' }), '');
    assert.match(coreWin.RPHubUtils.extractApiErrorMessage({ error: { message: 'bad' } }), /bad/);
    assert.match(coreWin.RPHubUtils.extractApiErrorMessage({ message: 'Invalid token' }), /Invalid token/);

    const novelHtml = fs.readFileSync(path.join(__dirname, '../novel/index.html'), 'utf8');
    assert.doesNotMatch(novelHtml, /stream:\s*false/);
});

test('omits messages.name on outbound chat requests and drops optional fields flagged via error.param', async () => {
    const appSource = fs.readFileSync(path.join(__dirname, '../assets/js/app.js'), 'utf8');
    const apiMsgStart = appSource.indexOf('const apiMessages = messages.map(');
    const apiMsgEnd = appSource.indexOf('const prepareRequest = () =>', apiMsgStart);
    assert.ok(apiMsgStart >= 0 && apiMsgEnd > apiMsgStart);
    assert.doesNotMatch(appSource.slice(apiMsgStart, apiMsgEnd), /\bname\b/);

    const coreSrc = fs.readFileSync(path.join(__dirname, '../assets/js/core-utils.js'), 'utf8');
    const coreWin = { RPHubBuiltinContent: { prompts: {} } };
    vm.runInNewContext(coreSrc, {
        window: coreWin,
        document: { createElement: () => ({}) },
        localStorage: { getItem: () => null },
        console,
        Object,
        Array,
        Set,
        Map,
        RegExp,
        String,
        Number,
        Boolean,
        JSON,
    });
    const formattedParamError = coreWin.RPHubUtils.extractApiErrorMessage({
        error: { message: 'The request contains an unsupported or invalid field', code: 'invalid_request', param: 'messages.2.name' }
    }, 400);
    assert.match(formattedParamError, /messages\.2\.name/);

    const seenBodies = [];
    const { client } = makeClient(async (_url, init) => {
        const body = JSON.parse(init.body);
        seenBodies.push(body);
        if (body.model !== 'other-model') {
            for (const field of ['stream_options', 'reasoning_effort', 'parallel_tool_calls']) {
                if (field in body) {
                    return new Response(JSON.stringify({
                        error: { message: 'The request contains an unsupported or invalid field', code: 'invalid_request', param: field }
                    }), { status: 400, headers: { 'Content-Type': 'application/json' } });
                }
            }
        }
        return new Response('data: {"choices":[{"delta":{"content":"适配通过"}}]}\n\ndata: [DONE]\n\n', {
            status: 200, headers: { 'Content-Type': 'text/event-stream' },
        });
    });

    const tool = { type: 'function', function: { name: 'lookup', parameters: { type: 'object', properties: {} } } };
    const first = await client.requestChatCompletion({
        url: 'https://strict.example/api/v1/chat/completions',
        apiKey: 'key', model: 'strict-model', stream: true, reasoningEffort: 'medium', tools: [tool],
        messages: [{ role: 'user', content: 'hi' }],
    });
    assert.equal(first.content, '适配通过');
    assert.equal(seenBodies.length, 4);
    assert.equal('stream_options' in seenBodies[3], false);
    assert.equal('reasoning_effort' in seenBodies[3], false);
    assert.equal('parallel_tool_calls' in seenBodies[3], false);

    const second = await client.requestChatCompletion({
        url: 'https://strict.example/api/v1/chat/completions',
        apiKey: 'key', model: 'strict-model', stream: true, reasoningEffort: 'medium', tools: [tool],
        messages: [{ role: 'user', content: 'hi again' }],
    });
    assert.equal(second.content, '适配通过');
    assert.equal(seenBodies.length, 5);
    assert.equal('stream_options' in seenBodies[4], false);
    assert.equal('reasoning_effort' in seenBodies[4], false);
    assert.equal('parallel_tool_calls' in seenBodies[4], false);

    // Same URL with a different model must keep optional fields intact
    const third = await client.requestChatCompletion({
        url: 'https://strict.example/api/v1/chat/completions',
        apiKey: 'key', model: 'other-model', stream: true, reasoningEffort: 'medium', tools: [tool],
        messages: [{ role: 'user', content: 'different model' }],
    });
    assert.equal(third.content, '适配通过');
    assert.equal(seenBodies.length, 6);
    assert.deepEqual(seenBodies[5].stream_options, { include_usage: true });
    assert.equal(seenBodies[5].reasoning_effort, 'medium');
    assert.equal(seenBodies[5].parallel_tool_calls, false);

    // Responses protocol auto-drops reasoning when error.param is "reasoning" or "reasoning.effort"
    const respBodies = [];
    const { client: respClient } = makeClient(async (_url, init) => {
        const body = JSON.parse(init.body);
        respBodies.push(body);
        if (body.reasoning) {
            return new Response(JSON.stringify({
                error: { message: 'Unsupported parameter', param: 'reasoning.effort' }
            }), { status: 400, headers: { 'Content-Type': 'application/json' } });
        }
        return new Response('data: {"type":"response.output_text.delta","delta":"响应通过"}\n\ndata: {"type":"response.completed","response":{"output":[]}}\n\n', {
            status: 200, headers: { 'Content-Type': 'text/event-stream' },
        });
    });
    const respOut = await respClient.requestChatCompletion({
        url: 'https://strict.example/api/v1/responses',
        apiKey: 'key', model: 'resp-model', protocol: 'openai-responses', stream: true, reasoningEffort: 'low',
        messages: [{ role: 'user', content: 'hi' }],
    });
    assert.equal(respOut.content, '响应通过');
    assert.equal(respBodies.length, 2);
    assert.equal('reasoning' in respBodies[1], false);
});

test('marks inline HTTP 200 SSE error frames with streaming metadata while leaving HTTP 500 clean', async () => {
    const coreSrc = fs.readFileSync(path.join(__dirname, '../assets/js/core-utils.js'), 'utf8');
    const coreWin = { RPHubBuiltinContent: { prompts: {} } };
    vm.runInNewContext(coreSrc, {
        window: coreWin,
        document: { createElement: () => ({}) },
        localStorage: { getItem: () => null },
        console,
        Object,
        Array,
        Set,
        Map,
        RegExp,
        String,
        Number,
        Boolean,
        JSON,
    });

    const apiSrc = fs.readFileSync(path.join(__dirname, '../assets/js/api-utils.js'), 'utf8');
    const encoder = new TextEncoder();
    let mode = 'sse-trailing-error';
    const win = {
        sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
        RPHubUtils: coreWin.RPHubUtils,
        RPHubCardUtils: { extractNativeReasoning: () => '', isNativeReasoningPart: () => false },
    };
    const fetchMock = async () => {
        if (mode === 'http-500') {
            return new Response(JSON.stringify({ error: { message: 'Upstream down' } }), {
                status: 500, headers: { 'Content-Type': 'application/json' },
            });
        }
        return new Response(new ReadableStream({
            start(controller) {
                controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"有效正文"}}]}\n\n'));
                controller.enqueue(encoder.encode('data: {"error":{"message":"The model provider did not return a valid completion"}}\n\n'));
                controller.close();
            },
        }), { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
    };
    vm.runInNewContext(apiSrc, {
        window: win, fetch: fetchMock, URL, Headers, AbortController, TextDecoder,
        setTimeout, clearTimeout, setInterval, clearInterval, console,
    });

    let capturedSseErr = null;
    try {
        await win.RPHubApiClient.requestChatCompletion({
            url: 'https://api.example.com/v1/chat/completions',
            apiKey: 'key', model: 'test-model', stream: true,
            messages: [{ role: 'user', content: 'hi' }],
        });
    } catch (err) {
        capturedSseErr = err;
    }
    assert.ok(capturedSseErr, 'SSE trailing error frame must throw');
    assert.equal(capturedSseErr.status, 200);
    assert.equal(capturedSseErr.fromSseFrame, true);
    assert.equal(capturedSseErr.hadStreamedContent, true);
    assert.match(capturedSseErr.message, /API Error: 200/);
    assert.match(capturedSseErr.message, /The model provider did not return a valid completion/);

    mode = 'http-500';
    let captured500Err = null;
    try {
        await win.RPHubApiClient.requestChatCompletion({
            url: 'https://api.example.com/v1/chat/completions',
            apiKey: 'key', model: 'test-model', stream: true,
            messages: [{ role: 'user', content: 'hi' }],
        });
    } catch (err) {
        captured500Err = err;
    }
    assert.ok(captured500Err);
    assert.equal(captured500Err.status, 500);
    assert.notEqual(captured500Err.fromSseFrame, true);
});
