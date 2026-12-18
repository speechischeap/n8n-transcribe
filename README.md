# @speechischeap/n8n-nodes-speechischeap

Official n8n community nodes for [Speech is Cheap](https://speechischeap.com)—transcribe audio and video from public URLs or binary uploads, inspect live call captures, and trigger workflows from transcription webhooks and Capture callbacks.

## Nodes included

### Speech is Cheap (Action / AI Agent Tool)

Supports `usableAsTool: true` so n8n AI Agents can call it directly as a tool.

- **Transcription -> Transcribe**
  - **URL**: Submit any public or pre-signed audio/video URL (`POST https://api.speechischeap.com/v2/jobs/`). Recommended for recordings over 100 MB to avoid high n8n worker memory usage.
  - **Binary File**: Upload n8n binary data (`POST https://upload.speechischeap.com/v2/jobs/`). Automatically infers a supported filename extension from MIME type when upstream HTTP or telephony nodes omit one.
  - **Wait for Completion**: Polls until finished by default (`GET /v2/jobs/:id`), or returns the `PENDING` Transcription ID immediately when turned off (optionally paired with `webhook_url` and **Speech is Cheap Trigger**).
  - **Options**: Language (100 supported codes or auto-detect), split channels (`is_split_channel`), speaker parsing, word timings, audio labels, private transcriptions (`is_private`), minimum confidence, segment duration, timestamps, and optional binary `.srt` / `.vtt` file attachments.
- **Transcription -> Get**: Fetch a transcription by its Transcription ID (`-sic`) and return formatted text, SRT, VTT, and segments.
- **Transcription -> Cancel**: Cancel an in-progress transcription so it is not billed.
- **Capture -> Get**: Inspect a live-stream Capture's status, channels, and Transcription ID. A skipped Capture reports `state: "skipped"` with a `skip_reason`: `no_audio` (empty call), `duration_below_minimum` (hangup under 1 second), or `silence_only` (a call under 6 seconds with under 200 ms of audio above -45 dBFS on every track).

### Speech is Cheap Trigger (Webhook Trigger)

Starts an n8n workflow when a completion callback arrives from either:

- **Speech is Cheap Capture** (live single-channel or multi-channel telephony audio streams). Automatically maps channel IDs (`A`, `B`, ...) to friendly channel labels (such as `caller` and `agent`) in `text`, `srt`, and `vtt` for calls 6 seconds and longer. Capture transcribes spoken calls as short as 1 second (calls under 6 seconds transcribe without speaker or channel labels). Before transcription, it skips empty calls, hangups under 1 second, and silent calls under 6 seconds at no cost, and sends no callback for them, so these calls never start a workflow.
- **Speech is Cheap Jobs API webhooks** (`webhook_url`), including optional correlation query parameters (such as `?ref=episode-42` on raw SRT/VTT webhooks).

Supports:

- **Authentication**: `Bearer Token` (default, validated via the encrypted **Speech is Cheap Webhook API** credential), `Query Token` (`?token=<secret>` via the same credential), or `None` (for local testing only).
- **Events**: Multi-select for `Completed` (default), `Failed` (includes `output.error`), and `Canceled`. Malformed payloads without a valid status or subtitle format are rejected with HTTP `400`.
- **Outputs**: Formatted `text`, `srt`, `vtt`, dominant `language`, `duration`, raw `output.segments`, Capture metadata (`capture_id`, `provider`, `session`, `call_sid`, `channels`), allowlisted correlation `query` parameters (`ref` by default, configurable via **Options -> Correlation Query Parameters**, with `correlation_id` when `ref` is present), and optional `.srt` / `.vtt` binary attachments.

## Installation

Follow the [n8n community node installation guide](https://docs.n8n.io/integrations/community-nodes/installation/) and install:

```text
@speechischeap/n8n-nodes-speechischeap
```

## Credentials

1. **Speech is Cheap API** (for the Action node): Create an API key (`sk_...`) in the [Speech is Cheap Dashboard](https://dash.speechischeap.com/keys), paste it into n8n, and click **Test** to verify via `GET /v2/jobs/auth` (no transcription minutes billed).
2. **Speech is Cheap Webhook API** (for the Trigger node): Store your shared callback secret (matching Capture's `callback_secret` or your Jobs API `?token=...`) in n8n's encrypted credential store so secrets are never exported in workflow JSON.

## Operational & security notes

- **Large files:** For audio/video recordings larger than ~100 MB, prefer **Audio Source: URL** (for example an S3/R2 pre-signed URL) over **Binary File**, because n8n materializes binary payloads in memory before upload.
- **Retries and billing:** Avoid enabling n8n's **Retry On Fail** on **Transcribe** with **Wait for Completion** enabled—if a job is submitted and polling later times out, retrying the node submits a second billable job. For long recordings or resilient pipelines, turn off **Wait for Completion** and pair with **Speech is Cheap Trigger** (or use **Continue On Fail**, which preserves the submitted `id` for recovery via **Transcription -> Get**).
- **Webhook reliability:** Speech is Cheap Jobs API webhooks make one delivery attempt and the trigger acknowledges with HTTP `200` on receipt. Configure an [n8n Error Workflow](https://docs.n8n.io/flow-logic/error-handling/) if downstream steps can fail and need recovery.
- **Privacy (`is_private`) & Transcription IDs:** Enabling `is_private` redacts `input_url` and deletes Speech is Cheap's stored segments after 12 hours, but n8n's own execution history retains workflow outputs independently unless you configure execution pruning or disable saving successful execution data. In addition, `GET /v2/jobs/:id` is unauthenticated by design—anyone holding a Transcription ID can retrieve its output while data remains retained, so treat Transcription IDs as confidential.

## Example workflows

Importable starter workflows live in `examples/`:

- `examples/webhook-url-to-transcript.json` — Receive an authenticated recording URL webhook and transcribe with split channels. Attach a Header Auth credential on the Webhook node and restrict accepted URLs to trusted origins before activating.
- `examples/binary-file-to-srt.json` — Receive an authenticated webhook, download a protected recording into binary data, upload it, and output `.srt` / `.vtt` binary files. Attach a Header Auth credential and validate allowed download hosts before activating.
- `examples/capture-trigger-to-transcript.json` — Receive Bearer-authenticated Capture callbacks with channel-to-speaker label mapping (attach a **Speech is Cheap Webhook API** credential).

## Development

```sh
pnpm install
pnpm run typecheck
pnpm run build
pnpm run lint
pnpm run scan
pnpm test
pnpm run dev
```

## Resources

- [Speech is Cheap Documentation](https://docs.speechischeap.com/)
- [Jobs API v2 Reference](https://docs.speechischeap.com/jobs-v2/)
- [Supported Languages](https://docs.speechischeap.com/languages/)

## License

[MIT](LICENSE)
