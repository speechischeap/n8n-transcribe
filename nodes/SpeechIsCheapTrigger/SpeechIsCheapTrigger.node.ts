import type {
	IBinaryKeyData,
	ICredentialsDecrypted,
	ICredentialTestFunctions,
	IDataObject,
	IHookFunctions,
	INodeCredentialTestResult,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
	IWebhookFunctions,
	IWebhookResponseData,
} from 'n8n-workflow';
import { NodeConnectionTypes } from 'n8n-workflow';

import { extractBearerToken, timingSafeEqualStrings } from '../SpeechIsCheap/shared/auth';
import {
	buildSpeakerLabelMap,
	buildSubtitles,
	buildTranscript,
	dominantLanguage,
	type CaptureChannel,
	type JobOutput,
	type Segment,
} from '../SpeechIsCheap/shared/transcript';

const VALID_TERMINAL_STATUSES = new Set(['COMPLETED', 'FAILED', 'CANCELED']);
const SRT_TIMING_RE = /\d{2}:\d{2}:\d{2},\d{3}\s*-->\s*\d{2}:\d{2}:\d{2},\d{3}/;
const VTT_TIMING_RE = /\d{2}:\d{2}:\d{2}\.\d{3}\s*-->\s*\d{2}:\d{2}:\d{2}\.\d{3}/;

export interface NormalizedWebhookResult {
	json: IDataObject;
	srt: string;
	status: string;
	vtt: string;
}

export interface NormalizeWebhookOptions {
	correlationQuery?: Record<string, string>;
	includeTimestamps: boolean;
	useChannelLabels: boolean;
}

const DEFAULT_CORRELATION_PARAMS = ['ref'];

export function parseCorrelationAllowlist(raw?: string): string[] {
	if (typeof raw !== 'string') {
		return DEFAULT_CORRELATION_PARAMS;
	}
	const parsed = raw
		.split(',')
		.map((entry) => entry.trim().toLowerCase())
		.filter((entry) => entry.length > 0);
	return parsed.length > 0 ? parsed : DEFAULT_CORRELATION_PARAMS;
}

export function sanitizeCorrelationQuery(
	queryData: Record<string, unknown> | undefined,
	excludedSecretParam?: string,
	allowedParams: string[] = DEFAULT_CORRELATION_PARAMS,
): Record<string, string> {
	const result: Record<string, string> = {};
	if (!queryData || typeof queryData !== 'object') {
		return result;
	}

	const excluded = excludedSecretParam?.trim().toLowerCase();
	const allowlist = new Set(allowedParams.map((name) => name.trim().toLowerCase()).filter(Boolean));
	if (allowlist.size === 0) {
		return result;
	}

	for (const [key, rawVal] of Object.entries(queryData)) {
		const lowerKey = key.toLowerCase();
		if (excluded && lowerKey === excluded) {
			continue;
		}
		if (!allowlist.has(lowerKey)) {
			continue;
		}
		if (typeof rawVal === 'string' && rawVal.trim()) {
			result[key] = rawVal.trim();
		} else if (Array.isArray(rawVal) && typeof rawVal[0] === 'string' && rawVal[0].trim()) {
			result[key] = rawVal[0].trim();
		}
	}

	return result;
}

/**
 * Validates and normalizes an incoming Speech is Cheap Capture callback or Jobs API webhook.
 * Returns `null` for malformed payloads (missing/unknown status or non-subtitle raw strings).
 */
export function normalizeIncomingWebhook(
	body: unknown,
	contentType: string,
	options: NormalizeWebhookOptions,
): NormalizedWebhookResult | null {
	const normalizedContentType = contentType.toLowerCase();
	const query = options.correlationQuery ?? {};
	const hasQuery = Object.keys(query).length > 0;

	// Jobs API webhook when `output_format=srt` or `output_format=vtt` sends raw subtitle text.
	if (typeof body === 'string') {
		const trimmed = body.trimStart();
		const isVtt =
			(normalizedContentType.includes('text/vtt') || trimmed.startsWith('WEBVTT')) &&
			(trimmed.startsWith('WEBVTT') || VTT_TIMING_RE.test(body));
		const isSrt =
			!isVtt &&
			(normalizedContentType.includes('subrip') || SRT_TIMING_RE.test(body)) &&
			SRT_TIMING_RE.test(body);

		if (!isVtt && !isSrt) {
			return null;
		}

		const json: IDataObject = {
			source: 'jobs_webhook',
			id: '',
			status: 'COMPLETED',
			text: body,
			srt: isSrt ? body : '',
			vtt: isVtt ? body : '',
			language: null,
			duration: null,
			output: body,
		};

		if (hasQuery) {
			json.query = query;
			if (query.ref) {
				json.correlation_id = query.ref;
			}
		}

		return {
			status: 'COMPLETED',
			srt: isSrt ? body : '',
			vtt: isVtt ? body : '',
			json,
		};
	}

	if (!body || typeof body !== 'object' || Array.isArray(body)) {
		return null;
	}

	const payload = body as Record<string, unknown>;
	const rawStatus =
		typeof payload.status === 'string' ? payload.status.trim().toUpperCase() : '';

	if (!VALID_TERMINAL_STATUSES.has(rawStatus)) {
		return null;
	}

	const isCaptureCallback = typeof payload.capture_id === 'string' && payload.capture_id.trim() !== '';
	const jobId =
		(typeof payload.job_id === 'string' ? payload.job_id.trim() : undefined) ??
		(typeof payload.id === 'string' ? payload.id.trim() : '') ??
		'';

	// Require either a Capture ID or a Jobs API ID so empty/unrelated JSON objects are rejected.
	if (!isCaptureCallback && !jobId) {
		return null;
	}

	const channels = Array.isArray(payload.channels)
		? (payload.channels as CaptureChannel[])
		: undefined;
	const speakerLabels =
		options.useChannelLabels && channels ? buildSpeakerLabelMap(channels) : undefined;

	const rawOutput = payload.output;
	let text = '';
	let srt = '';
	let vtt = '';
	let language: string | null = null;
	let duration: number | null = null;
	let errorMessage: string | undefined =
		typeof payload.error === 'string' && payload.error.trim() ? payload.error.trim() : undefined;

	if (typeof rawOutput === 'string') {
		const isVtt = rawOutput.trimStart().startsWith('WEBVTT');
		text = rawOutput;
		srt = isVtt ? '' : rawOutput;
		vtt = isVtt ? rawOutput : '';
	} else if (rawOutput && typeof rawOutput === 'object' && !Array.isArray(rawOutput)) {
		const outputObj = rawOutput as JobOutput;
		const segments = Array.isArray(outputObj.segments) ? (outputObj.segments as Segment[]) : [];

		text = buildTranscript(segments, {
			timestamps: options.includeTimestamps,
			speakerLabels,
		});
		srt = buildSubtitles(segments, 'srt', speakerLabels);
		vtt = buildSubtitles(segments, 'vtt', speakerLabels);
		language = dominantLanguage(segments);
		duration =
			typeof outputObj.duration === 'number' && Number.isFinite(outputObj.duration)
				? outputObj.duration
				: null;

		if (!errorMessage && typeof outputObj.error === 'string' && outputObj.error.trim()) {
			errorMessage = outputObj.error.trim();
		}
	}

	const json: IDataObject = {
		source: isCaptureCallback ? 'capture' : 'jobs_webhook',
		id: jobId,
		job_id: jobId,
		status: rawStatus,
		text,
		srt,
		vtt,
		language,
		duration,
		output: (rawOutput ?? {}) as IDataObject,
	};

	if (errorMessage) {
		json.error = errorMessage;
	}

	if (hasQuery) {
		json.query = query;
		if (query.ref) {
			json.correlation_id = query.ref;
		}
	}

	if (isCaptureCallback) {
		json.capture_id = (payload.capture_id as string).trim();
		if (typeof payload.provider === 'string') {
			json.provider = payload.provider;
		}
		if (payload.session !== undefined) {
			json.session = payload.session as string | null;
		}
		if (payload.call_sid !== undefined) {
			json.call_sid = payload.call_sid as string | null;
		}
		if (channels) {
			json.channels = channels as unknown as IDataObject[];
		}
	}

	return { json, srt, status: rawStatus, vtt };
}

export class SpeechIsCheapTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Speech is Cheap Trigger',
		name: 'speechIsCheapTrigger',
		icon: {
			light: 'file:speechischeap.svg',
			dark: 'file:speechischeap.dark.svg',
		},
		group: ['trigger'],
		version: 1,
		subtitle: '={{$parameter["events"].join(", ")}}',
		description:
			'Starts a workflow when a Speech is Cheap transcription webhook or live capture callback arrives',
		codex: {
			categories: ['Communication', 'Utility'],
			resources: {
				credentialDocumentation: [
					{
						url: 'https://docs.speechischeap.com/n8n/webhooks-and-capture/#configure-authentication',
					},
				],
				primaryDocumentation: [
					{
						url: 'https://docs.speechischeap.com/n8n/webhooks-and-capture/',
					},
				],
			},
			alias: [
				'speech to text',
				'transcription webhook',
				'capture callback',
				'audio callback',
				'call transcript',
				'telephony',
			],
		},
		defaults: {
			name: 'Speech is Cheap Trigger',
		},
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [
			{
				name: 'speechIsCheapWebhookApi',
				required: true,
				testedBy: 'speechIsCheapWebhookApiTest',
				displayOptions: {
					show: {
						authentication: ['bearerToken', 'queryToken'],
					},
				},
			},
		],
		webhooks: [
			{
				name: 'default',
				httpMethod: 'POST',
				responseMode: 'onReceived',
				path: 'speech-is-cheap',
			},
		],
		properties: [
			{
				displayName: 'Events',
				name: 'events',
				type: 'multiOptions',
				options: [
					{
						name: 'Canceled',
						value: 'CANCELED',
						description: 'Trigger when a transcription is canceled',
					},
					{
						name: 'Completed',
						value: 'COMPLETED',
						description: 'Trigger when a transcription completes successfully',
					},
					{
						name: 'Failed',
						value: 'FAILED',
						description: 'Trigger when a transcription fails (includes output.error)',
					},
				],
				default: ['COMPLETED'],
				required: true,
				description: 'Which transcription terminal events should trigger this workflow',
			},
			{
				displayName: 'Authentication',
				name: 'authentication',
				type: 'options',
				options: [
					{
						name: 'Bearer Token',
						value: 'bearerToken',
						description:
							'Validate the Authorization: Bearer header against your Speech is Cheap Webhook API credential (matches Capture callback_secret)',
					},
					{
						name: 'None',
						value: 'none',
						description: 'Accept incoming callbacks without secret validation (not recommended for production)',
					},
					{
						name: 'Query Token',
						value: 'queryToken',
						description:
							'Validate a query string token against your Speech is Cheap Webhook API credential (matches Jobs API ?token=...)',
					},
				],
				default: 'bearerToken',
				required: true,
				description: 'How to authenticate incoming callbacks before starting the workflow',
			},
			{
				displayName: 'Query Parameter Name',
				name: 'queryParamName',
				type: 'string',
				default: 'token',
				required: true,
				displayOptions: {
					show: {
						authentication: ['queryToken'],
					},
				},
				description: 'Name of the query parameter carrying the secret token (for example, ?token=...)',
			},
			{
				displayName: 'Options',
				name: 'options',
				type: 'collection',
				placeholder: 'Add Option',
				default: {},
				options: [
					{
						displayName: 'Correlation Query Parameters',
						name: 'correlationQueryParams',
						type: 'string',
						default: 'ref',
						description:
							'Comma-separated allowlist of query parameter names to expose in the trigger output (for example, ref, call_id). Other query parameters are ignored so secrets are not leaked.',
					},
					{
						displayName: 'Include Timestamps',
						name: 'includeTimestamps',
						type: 'boolean',
						default: false,
						description: 'Whether to prefix each segment line in the text output with its start timestamp',
					},
					{
						displayName: 'Output Subtitle Files',
						name: 'outputSubtitleFiles',
						type: 'boolean',
						default: false,
						description: 'Whether to attach generated SRT and VTT subtitles as binary files on the output item',
					},
					{
						displayName: 'Use Channel Labels',
						name: 'useChannelLabels',
						type: 'boolean',
						default: true,
						description:
							'Whether to replace speaker IDs (A, B, ...) with friendly channel labels (such as caller, agent) on Capture callbacks',
					},
				],
			},
		],
	};

	methods = {
		credentialTest: {
			async speechIsCheapWebhookApiTest(
				this: ICredentialTestFunctions,
				credential: ICredentialsDecrypted,
			): Promise<INodeCredentialTestResult> {
				const token =
					typeof credential.data?.secretToken === 'string'
						? credential.data.secretToken.trim()
						: '';

				if (!token) {
					return {
						status: 'Error',
						message: 'Secret Token is required.',
					};
				}

				return {
					status: 'OK',
					message: 'Webhook secret is configured.',
				};
			},
		},
	};

	webhookMethods = {
		default: {
			// Speech is Cheap webhooks are supplied per job (`webhook_url`) or per Capture stream
			// (`callback_url`) rather than registered in a central subscription API.
			async checkExists(this: IHookFunctions): Promise<boolean> {
				return true;
			},
			async create(this: IHookFunctions): Promise<boolean> {
				return true;
			},
			async delete(this: IHookFunctions): Promise<boolean> {
				return true;
			},
		},
	};

	async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
		const req = this.getRequestObject();
		const res = this.getResponseObject();

		const authentication = this.getNodeParameter('authentication', 'bearerToken') as
			| 'bearerToken'
			| 'none'
			| 'queryToken';

		const queryData = this.getQueryData() as Record<string, unknown>;
		let secretQueryParamName: string | undefined;

		if (authentication !== 'none') {
			const credentials = await this.getCredentials('speechIsCheapWebhookApi');
			const expectedSecret =
				typeof credentials?.secretToken === 'string' ? credentials.secretToken.trim() : '';
			let providedSecret: string | null = null;

			if (authentication === 'bearerToken') {
				providedSecret = extractBearerToken(req.headers.authorization);
			} else if (authentication === 'queryToken') {
				const paramName = (this.getNodeParameter('queryParamName', 'token') as string).trim();
				secretQueryParamName = paramName;
				const rawVal = queryData?.[paramName];
				if (typeof rawVal === 'string') {
					providedSecret = rawVal.trim();
				} else if (Array.isArray(rawVal) && typeof rawVal[0] === 'string') {
					providedSecret = rawVal[0].trim();
				}
			}

			if (!expectedSecret || !providedSecret || !timingSafeEqualStrings(providedSecret, expectedSecret)) {
				res.status(401).json({ error: 'Unauthorized' });
				return { noWebhookResponse: true };
			}
		}

		const events = this.getNodeParameter('events', ['COMPLETED']) as string[];
		const options = this.getNodeParameter('options', {}) as {
			correlationQueryParams?: string;
			includeTimestamps?: boolean;
			outputSubtitleFiles?: boolean;
			useChannelLabels?: boolean;
		};

		const contentTypeHeader = req.headers['content-type'];
		const contentType = Array.isArray(contentTypeHeader)
			? (contentTypeHeader[0] ?? '')
			: (contentTypeHeader ?? '');

		const allowedCorrelationParams = parseCorrelationAllowlist(options.correlationQueryParams);
		const correlationQuery = sanitizeCorrelationQuery(
			queryData,
			secretQueryParamName,
			allowedCorrelationParams,
		);

		const normalized = normalizeIncomingWebhook(this.getBodyData(), contentType, {
			correlationQuery,
			includeTimestamps: Boolean(options.includeTimestamps),
			useChannelLabels: options.useChannelLabels !== false,
		});

		if (!normalized) {
			res.status(400).json({ error: 'Invalid webhook payload' });
			return { noWebhookResponse: true };
		}

		if (!events.includes(normalized.status)) {
			res.status(200).json({
				received: true,
				ignored: true,
				status: normalized.status,
			});
			return { noWebhookResponse: true };
		}

		const outputItem: INodeExecutionData = {
			json: normalized.json,
		};

		if (options.outputSubtitleFiles) {
			const binary: IBinaryKeyData = {};
			const idForName = String(
				normalized.json.id ||
					normalized.json.capture_id ||
					normalized.json.correlation_id ||
					'transcription',
			);
			const safeBase = idForName.replace(/[^a-zA-Z0-9_-]/g, '') || 'transcription';

			if (normalized.srt) {
				binary.srt = await this.helpers.prepareBinaryData(
					Buffer.from(normalized.srt, 'utf8'),
					`${safeBase}.srt`,
					'application/x-subrip',
				);
			}
			if (normalized.vtt) {
				binary.vtt = await this.helpers.prepareBinaryData(
					Buffer.from(normalized.vtt, 'utf8'),
					`${safeBase}.vtt`,
					'text/vtt',
				);
			}
			if (Object.keys(binary).length > 0) {
				outputItem.binary = binary;
			}
		}

		res.status(200).json({
			received: true,
			status: normalized.status,
		});

		return {
			noWebhookResponse: true,
			workflowData: [[outputItem]],
		};
	}
}
