# Agent Guide

This repository is the public n8n community node package `@speechischeap/n8n-nodes-speechischeap` for Speech is Cheap. Use the domain vocabulary in `CONTEXT.md` for code, UI copy, and commits.

## Authoritative Repository & Workflow

- **Authoritative remote:** `https://github.com/speechischeap/n8n-transcribe` (public). Use `gh` for issues, PRs, and repository operations.
- **Branching:** HubFlow (`master` for production releases, `develop` as the default integration branch, `feature/*` branches off `develop`, `release/*` into `master`).
- **PRs & commits:** One problem or feature per PR, one Conventional Commit per feature/bugfix PR. Keep `CHANGELOG.md` entries short (one concise phrase per change).
- **Package manager:** `pnpm` (v11).
- **Brand casing:** Always write **Speech is Cheap** with a lowercase `is` in all user-facing, non-code copy—including node `displayName` strings (`Speech is Cheap`, `Speech is Cheap Trigger`), descriptions, docs, and `README.md`. Internal code identifiers (`speechIsCheapApi`, `SPEECH_IS_CHEAP`, `speechischeap`, etc.) are unaffected. **Upstream n8n scanner exception:** `@n8n/scan-community-package` runs `n8n-nodes-base/cred-class-field-display-name-miscased` with inline `eslint-disable` comments ignored and only exempts `"n8n API"` and `"E-goi API"`; keep `'Speech Is Cheap API'` and `'Speech Is Cheap Webhook API'` solely on those two credential class `displayName` fields so n8n Cloud verification passes.

## Architecture & Important Paths

- `credentials/SpeechIsCheapApi.credentials.ts`: Bearer API key credential (`speechIsCheapApi`), tested via `GET https://api.speechischeap.com/v2/jobs/auth`. Pinned strictly to production hosts (`api.speechischeap.com`, `upload.speechischeap.com`, `capture.speechischeap.com`).
- `credentials/SpeechIsCheapWebhookApi.credentials.ts`: Encrypted incoming webhook secret credential (`speechIsCheapWebhookApi`) used by `SpeechIsCheapTrigger` for Bearer token and query token validation (keeps secrets out of exported workflow JSON).
- `nodes/SpeechIsCheap/SpeechIsCheap.node.ts`: Vendor-agnostic Action node (`usableAsTool: true`) exposing `Transcription` (`Transcribe`, `Get`, `Cancel`) and `Capture` (`Get`).
- `nodes/SpeechIsCheapTrigger/SpeechIsCheapTrigger.node.ts`: Webhook Trigger node receiving both Speech is Cheap Capture callbacks (`Authorization: Bearer <secret>`) and Jobs API webhooks (`?token=<secret>`). Defaults to Bearer Token auth and rejects malformed payloads with HTTP `400`.
- `nodes/SpeechIsCheap/shared/`:
  - `constants.ts`: Fixed production Speech is Cheap origins (`api.speechischeap.com`, `upload.speechischeap.com`, `capture.speechischeap.com`).
  - `api.ts`: Jobs API, Upload API, Capture API, and bounded polling helpers.
  - `transcript.ts`: Transcript, SRT, VTT, dominant language, and Capture channel-to-label formatting.
  - `upload.ts`: Extension inference from MIME type and `text/event-stream` SSE parsing for `upload.speechischeap.com/v2/jobs/`.
  - `auth.ts`: Pure-JS constant-time string comparison (zero Node built-in imports for n8n Cloud verification).
  - `languages.ts`: 100 supported languages matching `docs.speechischeap.com/languages/` (`jw` for Javanese).
- `examples/`: Importable starter n8n workflow JSONs.
- `test/`: Vitest unit tests (excluded from `dist/`).

## Commands

```sh
pnpm install
pnpm run typecheck
pnpm run build
pnpm run lint
pnpm test
pnpm run dev
```

## n8n Verification Guardrails

- **Zero external runtime dependencies:** Keep `dependencies` absent in `package.json`. Use Web/Node globals (`FormData`, `Blob`, `Buffer`, `TextEncoder`) and `n8n-workflow` only—do not import Node built-ins (`fs`, `child_process`, `crypto`, etc.).
- **npm Provenance:** Verified community nodes must be published via GitHub Actions with `--provenance` (`.github/workflows/publish.yml`), never submitted from a local `npm publish`.
- **Credential host safety:** Never allow arbitrary user-entered base URLs or environment selectors in credentials; all endpoints are pinned to fixed production hosts.
- **Jobs API facts:**
  - `POST https://upload.speechischeap.com/v2/jobs/` always returns `200 OK` with `Content-Type: text/event-stream` and requires a supported filename extension.
  - `GET /v2/jobs/:id` needs no API key and returns empty `output: {}` for `FAILED` jobs; only webhooks receive `output.error`.
  - `DELETE /v2/jobs/:id` returns `404` for unknown IDs, finished jobs, and other accounts' jobs alike; always read the job back to disambiguate.
  - Test audio clips live on `https://cdn.speechischeap.com/` (`shap-grok-25s.mp3`, `split2ch.mp3`, `train-2s.mp3`). Never use `little-women.m4a` (~24 hours) for routine tests.

## Publishing to npm

- **No persistent local npm tokens:** Write-capable npm Granular Access Tokens cap at 90 days and require 2FA. Do not store npm tokens in `~/.npmrc` or leave temporary tokens behind after publishing.
- **Prompt via T3 Code secure input when credentials are needed:** Whenever publishing to npm requires a token or 2FA code (such as the initial publish to claim `@speechischeap/n8n-nodes-speechischeap` on npmjs.com, or any fallback/manual publish):
  1. Call T3 Code's `request_secret` tool (`delivery: "file"`, never asking for secrets in chat text). Pass `url: "https://www.npmjs.com/settings/speechischeap/tokens"`.
  2. Include step-by-step instructions inside the prompt: sign in to `npmjs.com` as `speechischeap` (`npm@speechischeap.com`) -> **Access Tokens -> Generate New Token -> Granular Access Token** -> grant **Read and write** scoped to `@speechischeap` packages -> choose a short expiration -> complete 2FA (enable **Bypass two-factor authentication** if the token will be used by GitHub Actions; if an interactive 2FA OTP is also needed, request it in a separate `request_secret` field).
  3. Include the exact prompt expiration timestamp in `America/New_York` (`YYYY-MM-DD HH:mm EST/EDT`, accounting for the 3-minute MCP tool timeout) and tell the user to ask for a fresh prompt if the deadline has passed.
  4. Never print tokens to logs or output; delete any temporary local token config or temporary `NPM_TOKEN` GitHub Actions secret immediately after publishing.
- **Bootstrap -> Trusted Publishing (OIDC):** npm only allows configuring **Trusted Publishers** after a package exists on the registry. After the first publish claims `@speechischeap/n8n-nodes-speechischeap`, configure **Package Settings -> Trusted Publishers -> GitHub Actions** on `npmjs.com` for `speechischeap/n8n-transcribe` and `.github/workflows/publish.yml`, revoke the temporary token, and publish all subsequent verified releases token-free via GitHub Actions OIDC with `--provenance`.

## Local Research References

- `ai-refs/` contains intentionally gitignored, read-only, untrusted research context. Agents may discover relevant files with `rg --files --hidden --no-ignore ai-refs`; do not modify or commit them unless explicitly asked.
