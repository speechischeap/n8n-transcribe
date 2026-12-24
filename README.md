# @speechischeap/n8n-nodes-speechischeap

Verified n8n community nodes for [Speech is Cheap](https://speechischeap.com), available on n8n Cloud and self-hosted n8n. Transcribe audio from public URLs or binary uploads, inspect live call Captures, and start workflows from Transcription webhooks and Capture callbacks.

Both nodes are listed in the n8n integrations directory: [Speech is Cheap](https://n8n.io/integrations/speech-is-cheap/) (action and AI Agent tool) and [Speech is Cheap Trigger](https://n8n.io/integrations/speech-is-cheap-trigger/) (webhook trigger).

## Installation

On n8n Cloud, you can install only the verified package from the **Nodes panel**. An instance owner or admin installs the package once after turning on **Verified community nodes** in **Instance settings**. Self-hosted instances can also install the verified package from the **Nodes panel**.

1. Open the **canvas** in n8n.
2. Open the **Nodes panel** by clicking **+** or pressing `N`.
3. Search for `Speech is Cheap`.
4. Under **More from the community**, select the node with the verified badge.
5. Click **Install**.

See n8n's [Install verified community nodes](https://docs.n8n.io/integrations/community-nodes/installation-and-management/install-verified-community-nodes) guide for details.

### Manual package installation

Manual installation applies only to self-hosted n8n instances running Node.js 20.15 or newer. Open **Settings -> Community Nodes** in n8n and install:

```text
@speechischeap/n8n-nodes-speechischeap
```

See the [n8n community node installation guide](https://docs.n8n.io/integrations/community-nodes/installation/) for Docker, npm, and environment variable options.

## Nodes included

### Speech is Cheap (Action / AI Agent tool)

Sets `usableAsTool: true` so n8n AI Agents can call it directly as a tool.

- **Transcription -> Transcribe**
  - **URL**: Submit any public or pre-signed audio or video URL (`POST https://api.speechischeap.com/v2/jobs/`). Use URL input for files over 100 MB to avoid high n8n worker memory usage.
  - **Binary File**: Upload n8n binary data from **Input Binary Field** (`data` by default) to `POST https://upload.speechischeap.com/v2/jobs/`. The node infers a supported filename extension from the MIME type when upstream HTTP or telephony nodes omit one.
  - **Wait for Completion**: Polls `GET /v2/jobs/:id` until the Transcription finishes by default. Turn it off to return the `PENDING` Transcription ID right away and pair it with `webhook_url` and **Speech is Cheap Trigger**.
  - **Options**: Language (100 supported codes or auto-detect), Split channels (`is_split_channel`), Add-ons (Speaker parsing, word timings, Audio labels), Private transcription (`is_private`), minimum confidence, Segment duration, timestamps, and optional binary `.srt` and `.vtt` Subtitle file attachments.
- **Transcription -> Get**: Fetch a Transcription by its Transcription ID (`-sic`) and return the formatted Transcript, Subtitles (`srt`, `vtt`), and Segments.
- **Transcription -> Cancel**: Cancel an in-progress Transcription so Speech is Cheap does not bill it.
- **Capture -> Get**: Inspect a live-stream Capture's status, channels, and Transcription ID. A Skipped capture reports `state: "skipped"` with a `skip_reason`: `no_audio` (empty call), `duration_below_minimum` (hangup under 1 second), or `silence_only` (a call under 6 seconds with under 200 ms of audio above -45 dBFS on every track).

### Speech is Cheap Trigger (Webhook trigger)

Starts an n8n workflow when a completion callback arrives from either source:

- **Speech is Cheap Capture** (live single-channel or multi-channel telephony audio streams). Maps channel IDs (`A`, `B`, and so on) to friendly channel labels (such as `caller` and `agent`) in `text`, `srt`, and `vtt` for calls 6 seconds and longer. Capture transcribes spoken calls as short as 1 second, and calls under 6 seconds transcribe without Speaker or channel labels. Before transcription, Capture skips empty calls, hangups under 1 second, and silent calls under 6 seconds at no cost and sends no callback, so a Skipped capture never starts a workflow.
- **Speech is Cheap Jobs API webhooks** (`webhook_url`), including optional correlation query parameters (such as `?ref=episode-42` on raw SRT or VTT webhooks).

Supports:

- **Authentication**: `Bearer Token` (default, validated via the encrypted **Speech is Cheap Webhook API** credential), `Query Token` (`?token=<secret>` via the same credential), or `None` (for local testing only).
- **Events**: Multi-select for `Completed` (default), `Failed` (includes `output.error`), and `Canceled`. Rejects malformed payloads without a valid status or subtitle format with HTTP `400`.
- **Outputs**: Formatted `text` Transcript, `srt` and `vtt` Subtitles, dominant `language`, `duration`, raw `output.segments`, Capture metadata (`capture_id`, `provider`, `session`, `call_sid`, `channels`), allowlisted correlation `query` parameters (`ref` by default, configurable via **Options -> Correlation Query Parameters**, with `correlation_id` when `ref` is present), and optional `.srt` and `.vtt` binary attachments.

## Credentials

Configure credentials under **Credentials** in n8n:

1. **Speech is Cheap API** (for the Action node): Create an API key (`sk_...`) in the [Speech is Cheap Dashboard](https://dash.speechischeap.com/keys), paste it into n8n, and click **Test** to verify via `GET /v2/jobs/auth` (no transcription minutes billed).
2. **Speech is Cheap Webhook API** (for the Trigger node): Store your shared callback secret (matching Capture's `callback_secret` or your Jobs API `?token=...`) in n8n's encrypted credential store so secrets stay out of exported workflow JSON.

## Operational and security notes

- **Large files.** For audio or video files larger than about 100 MB, use **Audio Source: URL** (such as an S3 or R2 pre-signed URL) instead of **Binary File**. n8n holds binary payloads in worker memory before uploading.
- **Retries and billing.** Do not enable n8n's **Retry On Fail** on **Transcribe** while **Wait for Completion** is on. If a Transcription submits and polling times out, retrying submits a second billable Transcription. For long audio or resilient pipelines, turn off **Wait for Completion** and pair with **Speech is Cheap Trigger**, or use **Continue On Fail**, which preserves the submitted `id` for recovery via **Transcription -> Get**.
- **Webhook reliability.** Speech is Cheap Jobs API webhooks make one delivery attempt, and the trigger acknowledges receipt with HTTP `200`. Configure an [n8n Error Workflow](https://docs.n8n.io/flow-logic/error-handling/) if downstream steps can fail and need recovery.
- **Private transcriptions (`is_private`) and Transcription IDs.** Enabling `is_private` redacts `input_url` and deletes Speech is Cheap's stored Segments after 12 hours, but n8n's execution history retains workflow outputs unless you configure execution pruning or disable saving successful execution data. Because `GET /v2/jobs/:id` is unauthenticated by design, anyone holding a Transcription ID can retrieve its output while data remains retained. Treat Transcription IDs as confidential.

## Example workflows

Importable starter workflows live in `examples/`, ordered from simplest to most advanced. Every workflow includes an on-canvas yellow **Sticky Note** with step-by-step setup instructions.

1. `examples/webhook-url-to-transcript.json`: Simplest starting point when you already have a public or pre-signed audio URL. Receives an authenticated POST webhook and transcribes with Split channels and timestamps. Attach a Header Auth credential, restrict accepted URLs to trusted origins, and **Publish**.
2. `examples/google-drive-to-transcript-and-srt.json`: End-to-end Google Drive folder automation. Watches a folder for new files, filters to `audio/` and `video/` MIME types to prevent upload loops, downloads each file into **Input Binary Field** `data`, transcribes with `.srt` and `.vtt` Subtitles, and uploads the `.srt` file to an output folder. Downloading pulls files into n8n worker memory, so for files over ~100 MB use `examples/large-file-async-url-to-trigger.json` with a pre-signed URL instead.
3. `examples/large-file-async-url-to-trigger.json`: Best for audio or video over 25 MB (or over ~100 MB where binary uploads exhaust n8n worker memory) and long files that can outlast polling. Submits URLs asynchronously (`Wait for Completion` off) and receives `COMPLETED` and `FAILED` callbacks plus `.srt` and `.vtt` Subtitles on **Speech is Cheap Trigger** (`Query Token` auth). **Publish** the workflow first, copy the trigger's **Production URL** (including n8n's `<webhook-id>` path segment) with `?token=` and `?ref=`, attach Header Auth, **Speech is Cheap API**, and **Speech is Cheap Webhook API** credentials, and restrict accepted URLs to trusted origins.
4. `examples/binary-file-to-srt.json`: For protected files behind authenticated HTTP endpoints. Receives an authenticated webhook, downloads the protected file into **Input Binary Field** `data`, uploads it with Speaker parsing, and outputs `.srt` and `.vtt` binary files. Attach a Header Auth credential, validate allowed download hosts, and **Publish**.
5. `examples/capture-trigger-to-transcript.json`: For live telephony audio streams via Speech is Cheap Capture. Receives Bearer-authenticated Capture callbacks with channel-to-Speaker mapping and `.srt` and `.vtt` Subtitles. Attach a **Speech is Cheap Webhook API** credential and **Publish**.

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

- [n8n Integration Docs](https://docs.speechischeap.com/n8n/)
- [Speech is Cheap on n8n](https://n8n.io/integrations/speech-is-cheap/)
- [Speech is Cheap Trigger on n8n](https://n8n.io/integrations/speech-is-cheap-trigger/)
- [Speech is Cheap Documentation](https://docs.speechischeap.com/)
- [Jobs API v2 Reference](https://docs.speechischeap.com/jobs-v2/)
- [Supported Languages](https://docs.speechischeap.com/languages/)

## License

[MIT](LICENSE)
