# ChatGPT Recruitment Agent MCP Server Integration Guide

This guide documents the remote Model Context Protocol (MCP) server and ChatGPT Custom Actions interface hosted securely on Cloudflare Workers for Coherence Mlambo's Recruitment Agent.

---

## 1. Architecture & Security Isolation

- **Endpoint**: `https://coherence-mlambo.st10448252.workers.dev/mcp`
- **OpenAPI 3.1 Spec**: `https://coherence-mlambo.st10448252.workers.dev/api/mcp/openapi.json`
- **Security Boundaries**:
  - The human recruitment dashboard at `/recruitment` remains protected exclusively by **Cloudflare Zero Trust Access** (`mcoherence@gmail.com`).
  - ChatGPT connects via a dedicated, scoped Bearer token or OAuth 2.1 integration identity.
  - Zero Google tokens, encryption keys, Worker secrets, or private storage URLs are exposed.
  - Consequential actions (such as resuming into unattended automatic execution) are blocked and strictly require manual prerequisites and explicit confirmation.
  - Failure of the ChatGPT connection or external MCP client cannot stop scheduled job discovery or database operations.

---

## 2. Authentication Setup for ChatGPT

You can connect ChatGPT in either of two ways:

### Option A: Custom GPT Actions with API Key (Recommended & Easiest)
1. In ChatGPT, open your **Custom GPT** editor (or create one: *Recruitment Assistant*).
2. Go to the **Configure** tab → Scroll down to **Actions** → Click **Create new action**.
3. Under **Schema**, click **Import from URL** and paste:
   ```text
   https://coherence-mlambo.st10448252.workers.dev/api/mcp/openapi.json
   ```
4. Click **Import**. ChatGPT will parse all 12 tools automatically.
5. Under **Authentication**:
   - Authentication Type: **API Key**
   - Auth Type: **Bearer**
   - API Key: `mcp_sec_rmD30Nq5zM-nTE26Kw7WNisctM1u1UDH5CgzOxypWRc`
6. Save and test!

---

### Option B: Remote MCP Connector (Model Context Protocol)
If using an MCP-compatible client or remote MCP gateway:
- **Server URL**: `https://coherence-mlambo.st10448252.workers.dev/mcp`
- **Protocol**: JSON-RPC 2.0 (spec `2024-11-05`)
- **Transport**: HTTP POST / Server-Sent Events (`GET /mcp` or `GET /api/mcp/sse`)
- **Headers**:
  ```http
  Authorization: Bearer mcp_sec_rmD30Nq5zM-nTE26Kw7WNisctM1u1UDH5CgzOxypWRc
  Content-Type: application/json
  ```

---

### Option C: OAuth 2.1 Flow
- **Authorization URL**: `https://coherence-mlambo.st10448252.workers.dev/api/mcp/oauth/authorize`
- **Token URL**: `https://coherence-mlambo.st10448252.workers.dev/api/mcp/oauth/token`
- **Supported Grants**: `authorization_code` (with PKCE), `client_credentials`

---

## 3. Available Tools & Capabilities

### Read-Only Tools:
| Tool Name | Description | Parameters |
| :--- | :--- | :--- |
| `get_agent_status` | Operational state, daily application counters, integration health. | None |
| `get_daily_statistics` | Daily metrics (discovered, shortlisted, applications sent, remaining quota). | `date` (optional YYYY-MM-DD) |
| `list_applications` | Recent applications and submission statuses (sanitized). | `status` (all, draft, sent, etc.), `limit` (1-50) |
| `list_discovered_jobs` | Discovered vacancies with match scores and original URLs. | `market`, `status`, `minScore`, `limit` |
| `get_application_details` | Full application history and audit logs for an ID. | `applicationId` (required) |
| `get_recent_activity` | System audit logs and administrative events. | `limit` (1-50) |
| `get_errors` | Recent discovery failures or draft creation warnings. | `limit` (1-30) |
| `get_daily_application_limit` | Details on the strict 50 submissions/day South African limit. | None |
| `generate_daily_report` | Markdown executive summary briefing for the day. | `date` (optional YYYY-MM-DD) |

### Controlled Management Tools:
| Tool Name | Description | Safeguard |
| :--- | :--- | :--- |
| `pause_agent` | Immediately pauses recruitment operations. | Logged in audit trail. |
| `resume_agent` | Resumes agent or updates operational state. | **Requires explicit `confirm: true`**. Unattended automatic sending remains locked until multi-step prerequisites are satisfied. |
| `run_job_discovery` | Triggers Adzuna + Remotive vacancy discovery. | Strictly enforces the **1 completed run per day** partner rate limit. |

---

## 4. Guardrails & Safety Guarantees

1. **Daily Application Limit**: Hard database constraint of 50 submissions per South African calendar day (`Africa/Johannesburg`). Neither ChatGPT nor manual requests can exceed this.
2. **Duplicate Prevention**: Unique constraints on job URL and application per vacancy prevent duplicate submissions.
3. **No Credential Exposure**: Worker secrets, AES encryption keys, Google refresh tokens, and internal D1 connection details are stripped from all outputs.
4. **Rate Limiting**: Rate-limited to 60 requests/minute per client.
5. **Full Audit Logging**: Every invocation is recorded with actor `chatgpt_mcp` in `recruitment_audit_log`.
