import type {
	IDataObject,
	IExecuteFunctions,
	IHttpRequestOptions,
	IN8nHttpFullResponse,
} from 'n8n-workflow';
import { NodeOperationError, sleep } from 'n8n-workflow';

import { PRODUCTION_ENDPOINTS, type SpeechIsCheapEndpoints } from './constants';
import type { Job } from './transcript';
import { parseUploadSseResponse } from './upload';

export interface CreateJobOptions {
	can_label_audio?: boolean;
	can_parse_speakers?: boolean;
	can_parse_words?: boolean;
	input_url?: string;
	is_private?: boolean;
	is_split_channel?: boolean;
	language?: string;
	minimum_confidence?: number;
	segment_duration?: number;
	webhook_url?: string;
}

export async function getEndpoints(ctx: IExecuteFunctions): Promise<SpeechIsCheapEndpoints> {
	await ctx.getCredentials('speechIsCheapApi');
	return PRODUCTION_ENDPOINTS;
}

export function extractErrorMessage(error: unknown): string {
	if (!error) {
		return 'Unknown error';
	}

	if (typeof error === 'string') {
		return error;
	}

	const errObj = error as {
		description?: string;
		message?: string;
		response?: { body?: unknown; data?: unknown };
	};

	const responseBody = errObj.response?.body ?? errObj.response?.data;
	if (typeof responseBody === 'string' && responseBody.trim()) {
		try {
			const parsed = JSON.parse(responseBody) as Record<string, unknown>;
			if (typeof parsed.error === 'string' && parsed.error.trim()) {
				return parsed.error.trim();
			}
			if (typeof parsed.message === 'string' && parsed.message.trim()) {
				return parsed.message.trim();
			}
		} catch {
			return responseBody.trim();
		}
	}

	if (responseBody && typeof responseBody === 'object') {
		const record = responseBody as Record<string, unknown>;
		if (typeof record.error === 'string' && record.error.trim()) {
			return record.error.trim();
		}
		if (typeof record.message === 'string' && record.message.trim()) {
			return record.message.trim();
		}
	}

	if (typeof errObj.description === 'string' && errObj.description.trim()) {
		return errObj.description.trim();
	}

	if (typeof errObj.message === 'string' && errObj.message.trim()) {
		return errObj.message.trim();
	}

	return 'Unknown error';
}

function parseJsonBody<T>(body: unknown): T {
	if (typeof body === 'string') {
		return JSON.parse(body) as T;
	}
	return body as T;
}

export async function createJobFromUrl(
	ctx: IExecuteFunctions,
	endpoints: SpeechIsCheapEndpoints,
	payload: CreateJobOptions,
): Promise<Job> {
	const options: IHttpRequestOptions = {
		method: 'POST',
		url: `${endpoints.apiBaseUrl}/v2/jobs/`,
		body: payload as unknown as IDataObject,
		json: true,
		disableFollowRedirect: true,
	};

	const response = await ctx.helpers.httpRequestWithAuthentication.call(
		ctx,
		'speechIsCheapApi',
		options,
	);

	return parseJsonBody<Job>(response);
}

export async function createJobFromBinary(
	ctx: IExecuteFunctions,
	endpoints: SpeechIsCheapEndpoints,
	buffer: Buffer,
	fileName: string,
	mimeType: string,
	payload: CreateJobOptions,
): Promise<Job> {
	const form = new FormData();
	// Use a zero-copy view over the Buffer's underlying memory instead of cloning it.
	const bytes = new Uint8Array(
		buffer.buffer as ArrayBuffer,
		buffer.byteOffset,
		buffer.byteLength,
	);
	form.append(
		'input_file',
		new Blob([bytes], { type: mimeType || 'application/octet-stream' }),
		fileName,
	);

	for (const [key, value] of Object.entries(payload)) {
		if (key === 'input_url' || value === undefined || value === null || value === '') {
			continue;
		}
		form.append(key, String(value));
	}

	const options: IHttpRequestOptions = {
		method: 'POST',
		url: `${endpoints.uploadBaseUrl}/v2/jobs/`,
		body: form,
		json: false,
		disableFollowRedirect: true,
	};

	const response = await ctx.helpers.httpRequestWithAuthentication.call(
		ctx,
		'speechIsCheapApi',
		options,
	);

	if (typeof response !== 'string') {
		return parseJsonBody<Job>(response);
	}

	return parseUploadSseResponse(response);
}

export async function getJob(
	ctx: IExecuteFunctions,
	endpoints: SpeechIsCheapEndpoints,
	jobId: string,
	allowNotFound = false,
	timeoutMs?: number,
): Promise<Job | null> {
	const requestOptions: IHttpRequestOptions = {
		method: 'GET',
		url: `${endpoints.apiBaseUrl}/v2/jobs/${encodeURIComponent(jobId)}`,
		json: false,
		returnFullResponse: true,
		ignoreHttpStatusErrors: true,
		disableFollowRedirect: true,
	};

	if (timeoutMs !== undefined && timeoutMs > 0) {
		requestOptions.timeout = timeoutMs;
	}

	const response = (await ctx.helpers.httpRequest(requestOptions)) as IN8nHttpFullResponse;

	if (response.statusCode === 404) {
		if (allowNotFound) {
			return null;
		}
		throw new Error(`No transcription found with ID ${jobId}.`);
	}

	if (response.statusCode >= 400) {
		const message =
			typeof response.body === 'string' && response.body.trim()
				? response.body.trim()
				: `API returned status ${response.statusCode}`;
		throw new Error(message);
	}

	return parseJsonBody<Job>(response.body);
}

export async function cancelJob(
	ctx: IExecuteFunctions,
	endpoints: SpeechIsCheapEndpoints,
	jobId: string,
): Promise<Job> {
	const url = `${endpoints.apiBaseUrl}/v2/jobs/${encodeURIComponent(jobId)}`;

	// Only a PENDING job owned by this API key can be canceled.
	// The API returns 404 for already-finished jobs, unknown IDs, and other accounts' jobs alike,
	// so we read the job back to report an accurate status or error.
	const cancelResponse = (await ctx.helpers.httpRequestWithAuthentication.call(
		ctx,
		'speechIsCheapApi',
		{
			method: 'DELETE',
			url,
			json: false,
			returnFullResponse: true,
			ignoreHttpStatusErrors: true,
			disableFollowRedirect: true,
		},
	)) as IN8nHttpFullResponse;

	if (cancelResponse.statusCode >= 400 && cancelResponse.statusCode !== 404) {
		const message =
			typeof cancelResponse.body === 'string' && cancelResponse.body.trim()
				? cancelResponse.body.trim()
				: `API returned status ${cancelResponse.statusCode}`;
		throw new Error(message);
	}

	const job = await getJob(ctx, endpoints, jobId, true);
	if (!job) {
		throw new Error(`No transcription found with ID ${jobId}.`);
	}

	if (cancelResponse.statusCode === 404 && job.status === 'PENDING') {
		throw new Error(
			`Transcription ${jobId} is still in progress, but it belongs to a different Speech is Cheap account or API key.`,
		);
	}

	return job;
}

export async function getCapture(
	ctx: IExecuteFunctions,
	endpoints: SpeechIsCheapEndpoints,
	captureId: string,
	provider?: string,
): Promise<IDataObject> {
	const qs: IDataObject = {};
	if (provider?.trim()) {
		qs.provider = provider.trim();
	}

	const response = await ctx.helpers.httpRequestWithAuthentication.call(ctx, 'speechIsCheapApi', {
		method: 'GET',
		url: `${endpoints.captureBaseUrl}/v1/captures/${encodeURIComponent(captureId)}`,
		qs,
		json: true,
		disableFollowRedirect: true,
	});

	return parseJsonBody<IDataObject>(response);
}

export async function pollJobUntilTerminal(
	ctx: IExecuteFunctions,
	endpoints: SpeechIsCheapEndpoints,
	jobId: string,
	pollIntervalSeconds: number,
	pollTimeoutSeconds: number,
	itemIndex: number,
	onTerminalStatus?: (status: string) => void,
): Promise<Job> {
	const intervalMs = Math.max(pollIntervalSeconds, 1) * 1000;
	const timeoutMs = Math.max(pollTimeoutSeconds, 1) * 1000;
	const finalGraceMs = Math.min(1000, Math.floor(timeoutMs / 2));
	const deadline = Date.now() + timeoutMs;
	let consecutiveErrors = 0;
	let attempts = 0;

	while (true) {
		const remainingBeforeSleep = deadline - Date.now();
		if (remainingBeforeSleep <= 0) {
			break;
		}
		if (attempts > 0 && remainingBeforeSleep <= finalGraceMs) {
			break;
		}

		const isFinalCheck = remainingBeforeSleep <= intervalMs;
		const sleepMs = isFinalCheck
			? Math.max(0, remainingBeforeSleep - finalGraceMs)
			: intervalMs;

		if (sleepMs > 0) {
			await sleep(sleepMs);
		}

		const remainingForRequest = deadline - Date.now();
		if (remainingForRequest <= 0) {
			break;
		}

		let job: Job | null;
		attempts += 1;
		try {
			const requestTimeoutMs = Math.max(1, Math.min(30_000, remainingForRequest));
			job = await getJob(ctx, endpoints, jobId, false, requestTimeoutMs);
			consecutiveErrors = 0;
		} catch (error) {
			consecutiveErrors += 1;
			if (consecutiveErrors >= 3) {
				throw new NodeOperationError(
					ctx.getNode(),
					`Polling transcription ${jobId} failed 3 times in a row: ${extractErrorMessage(error)}`,
					{ itemIndex },
				);
			}
			if (isFinalCheck) {
				break;
			}
			continue;
		}

		if (!job) {
			throw new NodeOperationError(
				ctx.getNode(),
				`Transcription ${jobId} was not found while polling.`,
				{ itemIndex },
			);
		}

		if (job.status === 'COMPLETED') {
			onTerminalStatus?.('COMPLETED');
			return job;
		}

		if (job.status === 'FAILED') {
			onTerminalStatus?.('FAILED');
			const reason =
				job.output?.error ??
				`Transcription ${jobId} failed (GET /v2/jobs/:id does not include the failure reason; use a webhook URL to capture output.error).`;
			throw new NodeOperationError(ctx.getNode(), reason, { itemIndex });
		}

		if (job.status === 'CANCELED') {
			onTerminalStatus?.('CANCELED');
			throw new NodeOperationError(
				ctx.getNode(),
				`Transcription ${jobId} was canceled before it finished.`,
				{ itemIndex },
			);
		}

		if (isFinalCheck) {
			break;
		}
	}

	throw new NodeOperationError(
		ctx.getNode(),
		`Transcription ${jobId} timed out after ${pollTimeoutSeconds} seconds. The job may still be running; use Transcription -> Get with ID ${jobId}, increase Poll Timeout, or turn off Wait for Completion and use a Speech is Cheap Trigger node.`,
		{ itemIndex },
	);
}
