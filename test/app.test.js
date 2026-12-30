const { test } = require('node:test');
const assert = require('node:assert/strict');
const axios = require('axios');
const { createApp } = require('../index');

const secret = 'test-only-secret-must-not-render';
const config = { HUBSPOT_ACCESS_TOKEN: secret, HUBSPOT_OBJECT_TYPE: '2-123456' };
const valid = { project_name: '  Client portal  ', project_type: ' Website ', project_status: 'planned', project_description: ' Description ' };

async function withApp(t, adapter, run, env = config) {
    const original = axios.defaults.adapter;
    axios.defaults.adapter = adapter;
    const app = createApp(env);
    axios.defaults.adapter = original;
    const server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    t.after(() => new Promise(resolve => server.close(resolve)));
    const base = `http://127.0.0.1:${server.address().port}`;
    await run(async (path = '/', fields, headers = {}) => {
        const response = await fetch(base + path, fields ? {
            method: 'POST', body: new URLSearchParams(fields), redirect: 'manual', headers
        } : undefined);
        const html = await response.text();
        assert.ok(!html.includes(secret));
        return { response, html };
    });
}

function reply(data) { return { data, status: 200, headers: {}, statusText: 'OK' }; }

test('missing configuration renders actionable 503; static styles remain available', async t => {
    await withApp(t, () => { throw new Error('Must not call API'); }, async request => {
        const { response, html } = await request();
        assert.equal(response.status, 503);
        assert.match(html, /HUBSPOT_ACCESS_TOKEN/);
        assert.equal((await request('/vendor/bootstrap/bootstrap.min.css')).response.status, 200);
    }, {});
});

test('all properties and pages render; HubSpot content is escaped', async t => {
    let calls = 0;
    await withApp(t, async request => {
        assert.equal(request.headers.Authorization, `Bearer ${secret}`);
        assert.equal(request.params.properties, 'project_name,project_type,project_status,project_description');
        calls++;
        if (calls === 1) return reply({ results: [{ properties: { project_name: '<script>bad()</script>', project_type: 'Website', project_status: 'in_progress', project_description: 'First description' } }], paging: { next: { after: '100' } } });
        assert.equal(request.params.after, '100');
        return reply({ results: [{ properties: { project_name: 'Second project', project_status: 'completed' } }] });
    }, async request => {
        const { response, html } = await request();
        assert.equal(response.status, 200);
        for (const content of ['2 projects', 'Website', 'In Progress', 'First description', 'Second project', 'Completed', '&lt;script&gt;']) assert.ok(html.includes(content));
        assert.ok(!html.includes('<script>'));
        assert.equal(calls, 2);
    });
});

test('empty list and default creation form render', async t => {
    await withApp(t, async () => reply({ results: [] }), async request => {
        assert.match((await request()).html, /No projects yet/);
        const { response, html } = await request('/update-cobj');
        assert.equal(response.status, 200);
        assert.match(html, /value="planned" selected/);
        assert.match(html, /method="post" action="\/update-cobj"/);
    });
});

test('invalid fields and status fail before calling HubSpot', async t => {
    await withApp(t, () => { throw new Error('Must not call API'); }, async request => {
        for (const fields of [{ ...valid, project_name: ' ' }, { ...valid, project_type: '' }, { ...valid, project_status: 'invalid' }, { ...valid, project_description: 'x'.repeat(5001) }]) {
            const { response, html } = await request('/update-cobj', fields);
            assert.equal(response.status, 422);
            assert.match(html, /Review the highlighted fields/);
        }
        assert.equal((await request('/update-cobj', [['name', 'one'], ['name', 'two']])).response.status, 422);
    });
});

test('creation sends trimmed properties and redirects', async t => {
    await withApp(t, async request => {
        assert.equal(request.method, 'post');
        assert.equal(request.url, '/crm/v3/objects/2-123456');
        assert.deepEqual(JSON.parse(request.data), { properties: { project_name: 'Client portal', project_type: 'Website', project_status: 'planned', project_description: 'Description' } });
        return reply({ id: '1' });
    }, async request => {
        const { response } = await request('/update-cobj', valid);
        assert.equal(response.status, 303);
        assert.equal(response.headers.get('location'), '/');
    });
});

for (const status of [400, 401, 403, 404, 429, 500]) {
    test(`HTTP ${status} stays safe and preserves creation values`, async t => {
        await withApp(t, async () => { throw { response: { status, data: secret }, message: secret }; }, async request => {
            const result = await request('/update-cobj', valid);
            assert.equal(result.response.status, status === 429 ? 503 : 502);
            assert.match(result.html, /Client portal/);
            assert.equal((await request()).response.status, status === 429 ? 503 : 502);
        });
    });
}

test('malformed response and repeating cursor fail without partial project count', async t => {
    for (const data of [null, {}, { results: [], paging: { next: { after: 'same' } } }]) {
        await withApp(t, async () => reply(data), async request => {
            const { response, html } = await request();
            assert.equal(response.status, 502);
            assert.ok(!html.includes('0 projects'));
        });
    }
});

test('cross-site creation is rejected', async t => {
    await withApp(t, () => { throw new Error('Must not call API'); }, async request => {
        assert.equal((await request('/update-cobj', valid, { Origin: 'https://example.com' })).response.status, 403);
    });
});
