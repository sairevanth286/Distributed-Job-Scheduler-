# REST API reference

Base URL: `http://localhost:4000/api/v1`

Interactive Swagger UI is available at `/docs` while the API is running.

## Authentication

Except for registration and login, endpoints require:

```http
Authorization: Bearer <jwt>
Content-Type: application/json
```

### Register

`POST /auth/register`

```json
{
  "email": "operator@example.com",
  "password": "StrongPass123!",
  "displayName": "Asha Rao",
  "organizationName": "Acme Engineering"
}
```

Creates a user, organization and owner membership atomically.

### Login

`POST /auth/login`

```json
{"email":"operator@example.com","password":"StrongPass123!"}
```

Returns a 12-hour JWT plus user and organization details.

## Projects

| Method | Path | Description |
|---|---|---|
| GET | `/projects` | list organization projects with queue/job counts |
| POST | `/projects` | create a project, default policy and default queue |
| GET | `/projects/:id` | retrieve one project |

Create body:

```json
{"name":"Commerce Platform","description":"Order processing workloads"}
```

## Queues

| Method | Path | Description |
|---|---|---|
| GET | `/queues?projectId=<uuid>` | list queues and live statistics |
| POST | `/queues` | create a queue |
| PATCH | `/queues/:id` | update execution controls |
| POST | `/queues/:id/pause` | stop new claims |
| POST | `/queues/:id/resume` | resume claims |

Create body:

```json
{
  "projectId": "6ef35ef4-c8c8-4f43-b918-29a4fc713d55",
  "name": "email",
  "description": "Transactional email",
  "priority": 10,
  "concurrencyLimit": 20,
  "rateLimitPerMinute": 600
}
```

## Jobs

### List and filter

`GET /jobs?page=1&limit=25&status=RUNNING&queueId=<uuid>&search=invoice`

The response contains `data` and:

```json
{"pagination":{"page":1,"limit":25,"total":127}}
```

### Immediate job

`POST /jobs`

```json
{
  "queueId": "6ef35ef4-c8c8-4f43-b918-29a4fc713d55",
  "name": "Send welcome email",
  "taskType": "email",
  "payload": {
    "to": "customer@example.com",
    "subject": "Welcome",
    "body": "Thanks for joining."
  },
  "scheduleType": "immediate",
  "priority": 5,
  "maxAttempts": 5,
  "idempotencyKey": "welcome:user-813"
}
```

Submitting the same queue/key again returns the original job with `idempotentReplay: true`.

### Delayed job

```json
{
  "queueId": "<uuid>",
  "name": "Send reminder",
  "taskType": "email",
  "payload": {"to":"customer@example.com","subject":"Reminder"},
  "scheduleType": "delayed",
  "delaySeconds": 3600
}
```

### Scheduled job

```json
{
  "queueId": "<uuid>",
  "name": "Generate month-end report",
  "taskType": "report",
  "payload": {"reportName":"June revenue"},
  "scheduleType": "scheduled",
  "scheduledFor": "2026-07-31T18:30:00.000Z"
}
```

### Recurring job

```json
{
  "queueId": "<uuid>",
  "name": "Hourly health digest",
  "taskType": "report",
  "payload": {"reportName":"System health"},
  "scheduleType": "recurring",
  "cronExpression": "0 * * * *",
  "timezone": "Asia/Kolkata"
}
```

### Workflow dependencies

Add `"dependsOn": ["<job-uuid>", "<job-uuid>"]`. The claim function skips the job until every dependency has status `COMPLETED`.

### Batch

`POST /jobs/batch`

```json
{
  "queueId": "<uuid>",
  "namePrefix": "Rebuild customer index",
  "taskType": "echo",
  "maxAttempts": 3,
  "jobs": [
    {"payload":{"customerId":"c-1"},"idempotencyKey":"reindex:c-1"},
    {"payload":{"customerId":"c-2"},"idempotencyKey":"reindex:c-2","priority":10}
  ]
}
```

Up to 500 items can be submitted per request.

### Inspect and operate

| Method | Path | Description |
|---|---|---|
| GET | `/jobs/:id` | job, attempts, logs and dependencies |
| POST | `/jobs/:id/retry` | requeue a failed, DLQ or cancelled job |
| POST | `/jobs/:id/cancel` | cancel a job that has not started |

## Workers and metrics

| Method | Path | Description |
|---|---|---|
| GET | `/workers` | worker heartbeat and capacity status |
| GET | `/metrics/overview?hours=24` | counts, success rate, latency and hourly throughput |

The dashboard polls these endpoints every two to five seconds.

## Error format

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Request validation failed",
    "details": {}
  },
  "requestId": "d19a28ab-93f8-4762-afb1-5d6df2cc0b44"
}
```

Common HTTP statuses: `400` invalid input, `401` missing/invalid token, `403` role denied, `404` not found in the tenant, `409` invalid lifecycle transition or unique conflict, and `500` unexpected error.
