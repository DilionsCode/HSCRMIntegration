const path = require('node:path');
const express = require('express');
const axios = require('axios');
require('dotenv').config({ quiet: true });

const statuses = [
    { value: 'planned', label: 'Planned', color: 'secondary' },
    { value: 'in_progress', label: 'In Progress', color: 'primary' },
    { value: 'on_hold', label: 'On Hold', color: 'warning' },
    { value: 'completed', label: 'Completed', color: 'success' }
];
const propertyNames = ['project_name', 'project_type', 'project_status', 'project_description'];

function createApp(env = process.env) {
    const app = express();
    const token = (env.HUBSPOT_ACCESS_TOKEN || '').trim();
    const objectType = (env.HUBSPOT_OBJECT_TYPE || '').trim();
    const configured = Boolean(token && /^2-\d+$/.test(objectType));
    const hubspot = axios.create({
        baseURL: 'https://api.hubapi.com',
        headers: { Authorization: `Bearer ${token}` },
        timeout: 15000,
        maxRedirects: 0
    });
    const objectPath = `/crm/v3/objects/${encodeURIComponent(objectType)}`;

    app.disable('x-powered-by');
    app.set('view engine', 'pug');
    app.set('views', path.join(__dirname, 'views'));
    app.locals.statuses = statuses;
    app.use((req, res, next) => {
        res.set('Cache-Control', 'no-store');
        res.set('X-Content-Type-Options', 'nosniff');
        res.set('Content-Security-Policy', "default-src 'self'; style-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
        next();
    });
    app.use('/vendor/bootstrap', express.static(path.join(__dirname, 'node_modules/bootstrap/dist/css')));
    app.use(express.static(path.join(__dirname, 'public')));
    app.use(express.urlencoded({ extended: false, limit: '32kb' }));

    function apiFailure(error, creating = false) {
        const status = error.response?.status;
        console.error(`HubSpot ${creating ? 'create' : 'list'} request failed (HTTP ${Number.isInteger(status) ? status : 'unavailable'}).`);
        if (status === 401) return { code: 502, message: 'HubSpot authentication failed. Check the server’s private app token.' };
        if (status === 403) return { code: 502, message: 'HubSpot denied access. Check the private app permissions and account access.' };
        if (status === 404 || status === 400) return { code: 502, message: 'Check the HubSpot object ID, properties, and status options against the README.' };
        if (status === 429) return { code: 503, message: 'HubSpot is rate limiting requests. Wait a minute before trying again.' };
        return { code: 502, message: creating
            ? 'HubSpot could not confirm creation. Check the project list before submitting again to avoid duplicates.'
            : 'Projects could not be loaded from HubSpot. Please try again shortly.' };
    }

    app.use((req, res, next) => {
        if (configured) return next();
        return res.status(503).render('homepage', {
            title: 'Client Projects', projects: [],
            error: 'Configure HUBSPOT_ACCESS_TOKEN and HUBSPOT_OBJECT_TYPE (a custom object ID such as 2-123456) in the server .env file. See the README.'
        });
    });

    app.get('/', async (req, res) => {
        try {
            const projects = [];
            const cursors = new Set();
            let after;
            do {
                const { data } = await hubspot.get(objectPath, {
                    params: { limit: 100, properties: propertyNames.join(','), archived: false, after }
                });
                if (!Array.isArray(data?.results) || data.results.some(record => !record || !record.properties)) {
                    throw new Error('Invalid object response');
                }
                projects.push(...data.results);
                after = data.paging?.next?.after;
                if (after !== undefined && after !== null) {
                    after = String(after);
                    if (cursors.has(after)) throw new Error('Repeated pagination cursor');
                    cursors.add(after);
                }
            } while (after !== undefined && after !== null);
            res.render('homepage', { title: 'Client Projects', projects, error: null });
        } catch (error) {
            const failure = apiFailure(error);
            res.status(failure.code).render('homepage', { title: 'Client Projects', projects: [], error: failure.message });
        }
    });

    app.get('/update-cobj', (req, res) => {
        res.render('updates', { title: 'Create Project', values: { project_status: 'planned' }, errors: {}, error: null });
    });

    app.post('/update-cobj', async (req, res) => {
        // Reject cross-site browser submissions without adding session storage.
        if (req.get('sec-fetch-site') === 'cross-site' ||
            (req.get('origin') && req.get('origin') !== `${req.protocol}://${req.get('host')}`)) {
            return res.status(403).send('Cross-site form submissions are not allowed.');
        }
        const values = {};
        const errors = {};
        for (const property of propertyNames) {
            values[property] = typeof req.body?.[property] === 'string' ? req.body[property].trim() : '';
        }
        if (!values.project_name || values.project_name.length > 200) errors.project_name = 'Enter a project name of 1–200 characters.';
        if (!values.project_type || values.project_type.length > 200) errors.project_type = 'Enter a project type of 1–200 characters.';
        if (!statuses.some(status => status.value === values.project_status)) errors.project_status = 'Choose a valid project status.';
        if (values.project_description.length > 5000) errors.project_description = 'Keep the description to 5,000 characters or fewer.';
        const form = { title: 'Create Project', values, errors, error: null };
        if (Object.keys(errors).length) return res.status(422).render('updates', form);
        try {
            await hubspot.post(objectPath, { properties: values });
            res.redirect(303, '/');
        } catch (error) {
            const failure = apiFailure(error, true);
            res.status(failure.code).render('updates', { ...form, error: failure.message });
        }
    });

    app.use((req, res) => res.status(404).render('homepage', {
        title: 'Page not found', projects: [], error: 'This page does not exist. Use Client Projects in the navigation.'
    }));
    app.use((error, req, res, next) => {
        const code = error.type === 'entity.too.large' ? 413 : 500;
        console.error(`Application request failed (HTTP ${code}).`);
        res.status(code).render('homepage', { title: 'Request failed', projects: [],
            error: code === 413 ? 'The submitted form is too large. Return to the form and shorten the description.' : 'The request could not be completed. Please try again.' });
    });
    return app;
}

if (require.main === module) {
    const port = Number(process.env.PORT || 3000);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        console.error('PORT must be an integer between 1 and 65535.');
        process.exitCode = 1;
    } else {
        createApp().listen(port, '127.0.0.1', () => console.log(`Listening on http://localhost:${port}`))
            .on('error', () => { console.error('Unable to start server. Check whether PORT is in use.'); process.exitCode = 1; });
    }
}

module.exports = { createApp };
