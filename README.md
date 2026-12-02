# HubSpot CRM Integration

A small Express application for viewing and creating Client Projects in a HubSpot developer test account. Uses Node.js, Axios, Pug, Dotenv, and locally served Bootstrap 5. Based on the [HubSpot Academy starter](https://github.com/HubSpot-Academy/integrating-with-hubspot-i-foundations-practicum).

## Installation and local use

Use Node.js 20 or newer:

```bash
npm install
cp .env.example .env
```

Fill in `.env` on the server:

```env
HUBSPOT_ACCESS_TOKEN=your-private-app-access-token
HUBSPOT_OBJECT_TYPE=2-your-custom-object-id
PORT=3000
```

Use the actual `objectTypeId` returned by HubSpot (for example, `2-123456`), not the object label. The token and object must belong to the same developer test account. Never commit `.env` or share the token.

```bash
npm start
# Alternatively:
node index.js
```

Open http://localhost:3000. The application binds to loopback only. Missing or invalid configuration produces a setup message with HTTP 503; invalid PORT prevents startup. Bootstrap is served locally, so the interface does not depend on a CDN.

## HubSpot configuration

Configuration has not been performed or verified against a live account. Use a developer test account, not a production account, with access to custom objects.

Create a private app in that test account and grant these scopes:

- `crm.schemas.custom.read`
- `crm.schemas.custom.write`
- `crm.objects.custom.read`
- `crm.objects.custom.write`
- `crm.objects.contacts.read`
- `crm.objects.contacts.write`

Create a custom object named `client_projects` with singular label **Client Project**, plural label **Client Projects**, and primary display property `name`. Allow associations with Contacts. Create these properties with exactly these internal names and field types:

| Label | Internal name | Type / field type |
| --- | --- | --- |
| Name | `name` | string / text |
| Project Type | `project_type` | string / text |
| Status | `project_status` | enumeration / select |
| Description | `project_description` | string / textarea |

Configure Status options as follows; the application sends the internal values, not the labels:

| Label | Internal value |
| --- | --- |
| Planned | `planned` |
| In Progress | `in_progress` |
| On Hold | `on_hold` |
| Completed | `completed` |

You can create this through HubSpot's custom object settings or send the following JSON to `POST https://api.hubapi.com/crm/v3/schemas` using an API client with your private token stored securely as a Bearer credential. Do not paste the token into source files. Check existing schemas first (`GET /crm/v3/schemas`) to avoid creating a duplicate.

```json
{
  "name": "client_projects",
  "labels": { "singular": "Client Project", "plural": "Client Projects" },
  "primaryDisplayProperty": "name",
  "requiredProperties": ["name", "project_type", "project_status"],
  "searchableProperties": ["name", "project_type"],
  "secondaryDisplayProperties": ["project_type", "project_status"],
  "associatedObjects": ["CONTACT"],
  "properties": [
    { "name": "name", "label": "Name", "type": "string", "fieldType": "text" },
    { "name": "project_type", "label": "Project Type", "type": "string", "fieldType": "text" },
    {
      "name": "project_status", "label": "Status", "type": "enumeration", "fieldType": "select",
      "options": [
        { "label": "Planned", "value": "planned", "displayOrder": 0 },
        { "label": "In Progress", "value": "in_progress", "displayOrder": 1 },
        { "label": "On Hold", "value": "on_hold", "displayOrder": 2 },
        { "label": "Completed", "value": "completed", "displayOrder": 3 }
      ]
    },
    { "name": "project_description", "label": "Description", "type": "string", "fieldType": "textarea" }
  ]
}
```

Copy the resulting `objectTypeId` into `.env`. Confirm the schema using `GET /crm/v3/schemas/{objectTypeId}` and verify its properties and Contact association before running the app. See HubSpot's [custom object/private app guide](https://developers.hubspot.com/blog/how-to-build-a-custom-object-using-private-apps).

Custom object list view (replace **both** identifiers with your test account values):

[Open custom object list](https://app.hubspot.com/contacts/<account-id>/objects/<custom-object-id>/views/all/list)

```text
https://app.hubspot.com/contacts/<account-id>/objects/<custom-object-id>/views/all/list
```

Supply your test account ID and custom object ID in the list-view URL. Contact associations are enabled by the schema; managing them in the app is outside this app's three-route scope.

## Routes and behavior

| Method | Route | Behavior |
| --- | --- | --- |
| GET | `/` | Fetch all non-archived projects, following pagination, and show their count |
| GET | `/update-cobj` | Show the creation form, defaulting to Planned |
| POST | `/update-cobj` | Validate, create a HubSpot record, and redirect with HTTP 303 |

The server calls the actual CRM v3 Objects API and explicitly requests all four custom properties. Text is trimmed. Name and type require 1–200 characters; description allows up to 5,000. Invalid submissions return 422. API failures preserve submitted values and return 502, or 503 for rate limiting. No automatic creation retry is made because a timeout may happen after HubSpot stores the record; check the list before resubmitting. API headers and raw error bodies are never rendered or logged.

## Verification and limitations

Run `npm test` for isolated HTTP tests using Node's built-in test runner and an Axios test adapter. Test data exists only in the test suite; the application has no fake-data mode. Tests cover pagination, field rendering, escaping, empty results, missing configuration, validation, request payloads, redirects, API failures, value preservation, malformed responses, and cross-site submission rejection.

Live schema creation, authentication, retrieval, real record creation, and read-after-create must still be verified with test-account credentials. To verify: start the configured app, create a distinctly named test project, check all four properties in both the homepage and HubSpot, then remove that test record in HubSpot. Check pagination with more than 100 records in the test account.

The UI uses responsive Bootstrap containers, wrapping form actions, and a horizontally scrollable table. Browser-based desktop/tablet/mobile visual verification remains outstanding. The app fetches all records per page load and is intended for small lists. It has no application login and must remain local; shared hosting would require access control. No deployment or production account changes are included.
