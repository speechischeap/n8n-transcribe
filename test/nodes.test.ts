import type { IExecuteFunctions, INode, IWebhookFunctions } from 'n8n-workflow';
import { describe, expect, it, vi } from 'vitest';

import { SpeechIsCheapApi } from '../credentials/SpeechIsCheapApi.credentials';
import { SpeechIsCheapWebhookApi } from '../credentials/SpeechIsCheapWebhookApi.credentials';
import binaryFileExample from '../examples/binary-file-to-srt.json';
import captureTriggerExample from '../examples/capture-trigger-to-transcript.json';
import googleDriveExample from '../examples/google-drive-to-transcript-and-srt.json';
import largeFileAsyncExample from '../examples/large-file-async-url-to-trigger.json';
import webhookUrlExample from '../examples/webhook-url-to-transcript.json';
import { SpeechIsCheap } from '../nodes/SpeechIsCheap/SpeechIsCheap.node';
import speechIsCheapCodex from '../nodes/SpeechIsCheap/SpeechIsCheap.node.json';
import { SpeechIsCheapTrigger } from '../nodes/SpeechIsCheapTrigger/SpeechIsCheapTrigger.node';
import speechIsCheapTriggerCodex from '../nodes/SpeechIsCheapTrigger/SpeechIsCheapTrigger.node.json';

const MOCK_NODE: INode = {
	id: 'node-1',
	name: 'Speech is Cheap',
	type: '@speechischeap/n8n-nodes-speechischeap.speechIsCheap',
	typeVersion: 1,
	position: [0, 0],
	parameters: {},
};

function createExecuteContext(
	params: Record<string, unknown>,
	mocks: {
		binaryBuffer?: Buffer;
		binaryMeta?: { fileExtension?: string; fileName?: string; mimeType?: string };
		continueOnFail?: boolean;
		httpRequest?: ReturnType<typeof vi.fn>;
		httpRequestWithAuthentication?: ReturnType<typeof vi.fn>;
		itemCount?: number;
	} = {},
): IExecuteFunctions {
	const count = mocks.itemCount ?? 1;
	return {
		getInputData: () => Array.from({ length: count }, () => ({ json: {} })),
		getNode: () => MOCK_NODE,
		getCredentials: vi.fn().mockResolvedValue({
			apiKey: 'sk_test_123',
		}),
		getNodeParameter: (name: string, _index: number, fallback?: unknown) =>
			name in params ? params[name] : fallback,
		continueOnFail: () => Boolean(mocks.continueOnFail),
		helpers: {
			httpRequest: mocks.httpRequest ?? vi.fn(),
			httpRequestWithAuthentication: mocks.httpRequestWithAuthentication ?? vi.fn(),
			assertBinaryData: vi.fn().mockReturnValue(mocks.binaryMeta ?? { mimeType: 'audio/mpeg' }),
			getBinaryDataBuffer: vi.fn().mockResolvedValue(mocks.binaryBuffer ?? Buffer.from('fake-mp3')),
			prepareBinaryData: vi
				.fn()
				.mockImplementation(async (buf: Buffer, fileName: string, mimeType: string) => ({
					data: buf.toString('base64'),
					fileName,
					mimeType,
				})),
		},
	} as unknown as IExecuteFunctions;
}

describe('SpeechIsCheap action node', () => {
	it('submits URL transcription async without polling when waitForCompletion is false', async () => {
		const httpRequestWithAuthentication = vi.fn().mockResolvedValue({
			id: 'job-123-sic',
			status: 'PENDING',
			output: {},
		});

		const ctx = createExecuteContext(
			{
				resource: 'transcription',
				operation: 'transcribe',
				audioSource: 'url',
				audioUrl: 'https://cdn.speechischeap.com/shap-grok-25s.mp3',
				waitForCompletion: false,
				options: {
					language: 'en',
					is_split_channel: true,
					webhook_url: 'https://n8n.example/webhook/speech-is-cheap',
				},
			},
			{ httpRequestWithAuthentication },
		);

		const node = new SpeechIsCheap();
		const [result] = await node.execute.call(ctx);

		expect(httpRequestWithAuthentication).toHaveBeenCalledWith(
			'speechIsCheapApi',
			expect.objectContaining({
				method: 'POST',
				url: 'https://api.speechischeap.com/v2/jobs/',
				body: {
					input_url: 'https://cdn.speechischeap.com/shap-grok-25s.mp3',
					language: 'en',
					is_split_channel: true,
					webhook_url: 'https://n8n.example/webhook/speech-is-cheap',
				},
			}),
		);
		expect(result[0].json.id).toBe('job-123-sic');
		expect(result[0].json.status).toBe('PENDING');
	});

	it('uploads binary file via upload.speechischeap.com and attaches SRT/VTT binaries when polled to completion', async () => {
		const sseResponse = [
			'data: {"type":"upload","bytes_uploaded":100}',
			'data: {"status":"PENDING","id":"job-bin-sic","output":{}}',
		].join('\n\n');

		const httpRequestWithAuthentication = vi.fn().mockResolvedValue(sseResponse);
		const httpRequest = vi.fn().mockResolvedValue({
			statusCode: 200,
			body: JSON.stringify({
				id: 'job-bin-sic',
				status: 'COMPLETED',
				output: {
					duration: 25.0,
					segments: [
						{
							confidence: 0.99,
							end: 4.5,
							id: 1,
							language: 'en (100%)',
							start: 0.0,
							text: 'Hello from binary upload.',
							words: [],
						},
					],
				},
			}),
		});

		const ctx = createExecuteContext(
			{
				resource: 'transcription',
				operation: 'transcribe',
				audioSource: 'binaryFile',
				binaryPropertyName: 'data',
				waitForCompletion: true,
				options: {
					pollInterval: 1,
					pollTimeout: 10,
					outputSubtitleFiles: true,
				},
			},
			{
				httpRequestWithAuthentication,
				httpRequest,
				binaryMeta: { fileName: 'RE123456', mimeType: 'audio/mpeg' },
			},
		);

		const node = new SpeechIsCheap();
		const [result] = await node.execute.call(ctx);

		expect(httpRequestWithAuthentication).toHaveBeenCalledWith(
			'speechIsCheapApi',
			expect.objectContaining({
				method: 'POST',
				url: 'https://upload.speechischeap.com/v2/jobs/',
			}),
		);
		expect(result[0].json.text).toBe('Hello from binary upload.');
		expect(result[0].binary?.srt?.fileName).toBe('job-bin-sic.srt');
		expect(result[0].binary?.vtt?.fileName).toBe('job-bin-sic.vtt');
	});

	it('respects a short polling deadline even when pollInterval exceeds pollTimeout and preserves job id under continueOnFail', async () => {
		const httpRequestWithAuthentication = vi
			.fn()
			.mockResolvedValueOnce({ id: 'job-timeout-1-sic', status: 'PENDING', output: {} })
			.mockResolvedValueOnce({ id: 'job-ok-2-sic', status: 'PENDING', output: {} });

		const pollRequestsForTimeoutJob: Array<{ timeout?: number; url: string }> = [];
		const httpRequest = vi
			.fn()
			// First item keeps returning PENDING; should make only 1 final check and never spin
			.mockImplementation(async (opts: { timeout?: number; url: string }) => {
				if (opts.url.includes('job-timeout-1-sic')) {
					pollRequestsForTimeoutJob.push(opts);
					return {
						statusCode: 200,
						body: JSON.stringify({ id: 'job-timeout-1-sic', status: 'PENDING', output: {} }),
					};
				}
				return {
					statusCode: 200,
					body: JSON.stringify({
						id: 'job-ok-2-sic',
						status: 'COMPLETED',
						output: {
							duration: 8,
							segments: [
								{
									confidence: 0.99,
									end: 2,
									id: 1,
									language: 'en (100%)',
									start: 0,
									text: 'Second item succeeded.',
									words: [],
								},
							],
						},
					}),
				};
			});

		const ctx = createExecuteContext(
			{
				resource: 'transcription',
				operation: 'transcribe',
				audioSource: 'url',
				audioUrl: 'https://cdn.speechischeap.com/shap-grok-25s.mp3',
				waitForCompletion: true,
				options: {
					pollInterval: 60, // larger than timeout
					pollTimeout: 1,
				},
			},
			{ httpRequestWithAuthentication, httpRequest, continueOnFail: true, itemCount: 2 },
		);

		const start = Date.now();
		const node = new SpeechIsCheap();
		const [results] = await node.execute.call(ctx);
		const elapsedMs = Date.now() - start;

		// Must finish close to 1s timeout, not 60s pollInterval, with at most 1 final check
		expect(elapsedMs).toBeLessThan(2500);
		expect(pollRequestsForTimeoutJob).toHaveLength(1);
		expect(pollRequestsForTimeoutJob[0].timeout).toBeLessThanOrEqual(1000);
		expect(results).toHaveLength(2);
		expect(results[0].json.id).toBe('job-timeout-1-sic');
		expect(results[0].json.status).toBeUndefined();
		expect(String(results[0].json.error)).toContain('timed out');
		expect(results[0].pairedItem).toEqual({ item: 0 });

		expect(results[1].json.id).toBe('job-ok-2-sic');
		expect(results[1].json.status).toBe('COMPLETED');
		expect(results[1].json.text).toBe('Second item succeeded.');
		expect(results[1].pairedItem).toEqual({ item: 1 });
	});

	it('reports actual terminal status (FAILED / CANCELED / COMPLETED) instead of PENDING under continueOnFail', async () => {
		const httpRequestWithAuthentication = vi
			.fn()
			.mockResolvedValueOnce({ id: 'job-failed-sic', status: 'PENDING', output: {} })
			.mockResolvedValueOnce({ id: 'job-canceled-sic', status: 'PENDING', output: {} })
			.mockResolvedValueOnce({ id: 'job-suberr-sic', status: 'PENDING', output: {} });

		const httpRequest = vi.fn().mockImplementation(async (opts: { url: string }) => {
			if (opts.url.includes('job-failed-sic')) {
				return {
					statusCode: 200,
					body: JSON.stringify({ id: 'job-failed-sic', status: 'FAILED', output: {} }),
				};
			}
			if (opts.url.includes('job-canceled-sic')) {
				return {
					statusCode: 200,
					body: JSON.stringify({ id: 'job-canceled-sic', status: 'CANCELED', output: {} }),
				};
			}
			return {
				statusCode: 200,
				body: JSON.stringify({
					id: 'job-suberr-sic',
					status: 'COMPLETED',
					output: {
						duration: 5,
						segments: [
							{
								confidence: 0.99,
								end: 2,
								id: 1,
								language: 'en (100%)',
								start: 0,
								text: 'Done.',
								words: [],
							},
						],
					},
				}),
			};
		});

		const ctx = createExecuteContext(
			{
				resource: 'transcription',
				operation: 'transcribe',
				audioSource: 'url',
				audioUrl: 'https://cdn.speechischeap.com/shap-grok-25s.mp3',
				waitForCompletion: true,
				options: {
					outputSubtitleFiles: true,
					pollInterval: 1,
					pollTimeout: 1,
				},
			},
			{ httpRequestWithAuthentication, httpRequest, continueOnFail: true, itemCount: 3 },
		);

		// Simulate subtitle attachment failure after job completes
		ctx.helpers.prepareBinaryData = vi.fn().mockRejectedValue(new Error('Disk full'));

		const node = new SpeechIsCheap();
		const [results] = await node.execute.call(ctx);

		expect(results).toHaveLength(3);
		expect(results[0].json.id).toBe('job-failed-sic');
		expect(results[0].json.status).toBe('FAILED');
		expect(results[1].json.id).toBe('job-canceled-sic');
		expect(results[1].json.status).toBe('CANCELED');
		expect(results[2].json.id).toBe('job-suberr-sic');
		expect(results[2].json.status).toBe('COMPLETED');
		expect(String(results[2].json.error)).toContain('Disk full');
	});

	it('disambiguates cancel 404 when job is still pending under another account', async () => {
		const httpRequestWithAuthentication = vi.fn().mockResolvedValue({
			statusCode: 404,
			body: 'Not Found',
		});
		const httpRequest = vi.fn().mockResolvedValue({
			statusCode: 200,
			body: JSON.stringify({
				id: 'other-job-sic',
				status: 'PENDING',
				output: {},
			}),
		});

		const ctx = createExecuteContext(
			{
				resource: 'transcription',
				operation: 'cancel',
				transcriptionId: 'other-job-sic',
				cancelOptions: {},
			},
			{ httpRequestWithAuthentication, httpRequest },
		);

		const node = new SpeechIsCheap();
		await expect(node.execute.call(ctx)).rejects.toThrow('different Speech is Cheap account');
	});

	it('targets production capture.speechischeap.com for Capture Get', async () => {
		const httpRequestWithAuthentication = vi.fn().mockResolvedValue({
			capture_id: 'cap-01',
			state: 'completed',
			job_id: 'job-cap-sic',
		});

		const ctx = createExecuteContext(
			{
				resource: 'capture',
				operation: 'get',
				captureId: 'cap-01',
				captureOptions: {},
			},
			{ httpRequestWithAuthentication },
		);

		const node = new SpeechIsCheap();
		const [result] = await node.execute.call(ctx);

		expect(httpRequestWithAuthentication).toHaveBeenCalledWith(
			'speechIsCheapApi',
			expect.objectContaining({
				method: 'GET',
				url: 'https://capture.speechischeap.com/v1/captures/cap-01',
			}),
		);
		expect(result[0].json.job_id).toBe('job-cap-sic');
	});
});

describe('SpeechIsCheapTrigger webhook node', () => {
	function createWebhookContext(options: {
		body: unknown;
		credentialSecret?: string;
		headers?: Record<string, string>;
		params: Record<string, unknown>;
		query?: Record<string, string>;
	}) {
		const statusFn = vi.fn();
		const jsonFn = vi.fn();
		statusFn.mockReturnValue({ json: jsonFn });

		const ctx = {
			getCredentials: vi.fn().mockResolvedValue({
				secretToken: options.credentialSecret ?? '',
			}),
			getNodeParameter: (name: string, fallback?: unknown) =>
				name in options.params ? options.params[name] : fallback,
			getRequestObject: () => ({
				headers: options.headers ?? { 'content-type': 'application/json' },
			}),
			getResponseObject: () => ({
				status: statusFn,
			}),
			getQueryData: () => options.query ?? {},
			getBodyData: () => options.body,
			helpers: {
				prepareBinaryData: vi
					.fn()
					.mockImplementation(async (buf: Buffer, fileName: string, mimeType: string) => ({
						data: buf.toString('base64'),
						fileName,
						mimeType,
					})),
			},
		} as unknown as IWebhookFunctions;

		return { ctx, statusFn, jsonFn };
	}

	it('validates Bearer token from SpeechIsCheapWebhookApi credential and maps Capture channel labels', async () => {
		const { ctx, statusFn } = createWebhookContext({
			credentialSecret: 'super-secret',
			params: {
				authentication: 'bearerToken',
				events: ['COMPLETED'],
				options: { useChannelLabels: true, outputSubtitleFiles: true },
			},
			headers: {
				authorization: 'Bearer super-secret',
				'content-type': 'application/json',
			},
			body: {
				capture_id: 'cap-abc',
				provider: 'provider_01',
				session: 'sess-1',
				call_sid: 'CA123',
				job_id: 'job-cap-sic',
				status: 'COMPLETED',
				channels: [
					{ channel: 'A', label: 'caller', track: 'inbound' },
					{ channel: 'B', label: 'agent', track: 'outbound' },
				],
				output: {
					duration: 12.5,
					segments: [
						{
							confidence: 0.95,
							end: 3.0,
							id: 1,
							language: 'en (100%)',
							speaker_id: 'A',
							start: 0.5,
							text: 'Hello there.',
							words: [],
						},
						{
							confidence: 0.97,
							end: 6.0,
							id: 2,
							language: 'en (100%)',
							speaker_id: 'B',
							start: 3.5,
							text: 'How can I help?',
							words: [],
						},
					],
				},
			},
		});

		const trigger = new SpeechIsCheapTrigger();
		const response = await trigger.webhook.call(ctx);

		expect(statusFn).toHaveBeenCalledWith(200);
		const item = response.workflowData?.[0]?.[0];
		expect(item?.json.source).toBe('capture');
		expect(item?.json.capture_id).toBe('cap-abc');
		expect(item?.json.text).toBe('caller: Hello there.\n\nagent: How can I help?');
		expect(item?.binary?.srt?.fileName).toBe('job-cap-sic.srt');
	});

	it('rejects requests with an invalid Bearer token or empty configured secret with HTTP 401', async () => {
		const trigger = new SpeechIsCheapTrigger();

		const badToken = createWebhookContext({
			credentialSecret: 'expected-secret',
			params: { authentication: 'bearerToken', events: ['COMPLETED'] },
			headers: { authorization: 'Bearer wrong-secret', 'content-type': 'application/json' },
			body: { id: 'job-1-sic', status: 'COMPLETED', output: {} },
		});
		const badRes = await trigger.webhook.call(badToken.ctx);
		expect(badToken.statusFn).toHaveBeenCalledWith(401);
		expect(badRes.workflowData).toBeUndefined();

		const emptySecret = createWebhookContext({
			credentialSecret: '',
			params: { authentication: 'bearerToken', events: ['COMPLETED'] },
			headers: { authorization: 'Bearer anything', 'content-type': 'application/json' },
			body: { id: 'job-1-sic', status: 'COMPLETED', output: {} },
		});
		const emptyRes = await trigger.webhook.call(emptySecret.ctx);
		expect(emptySecret.statusFn).toHaveBeenCalledWith(401);
		expect(emptyRes.workflowData).toBeUndefined();
	});

	it('rejects malformed payloads ({}, missing status, arbitrary string) with HTTP 400', async () => {
		const trigger = new SpeechIsCheapTrigger();

		for (const badBody of [{}, { hello: 'world' }, { status: 'COMPLETED' }, 'hello world']) {
			const { ctx, statusFn, jsonFn } = createWebhookContext({
				params: { authentication: 'none', events: ['COMPLETED'] },
				headers: {
					'content-type': typeof badBody === 'string' ? 'text/plain' : 'application/json',
				},
				body: badBody,
			});

			const res = await trigger.webhook.call(ctx);
			expect(statusFn).toHaveBeenCalledWith(400);
			expect(jsonFn).toHaveBeenCalledWith({ error: 'Invalid webhook payload' });
			expect(res.workflowData).toBeUndefined();
		}
	});

	it('validates Query Token auth, allowlists correlation params (ref by default), and drops arbitrary query secrets on raw VTT webhooks', async () => {
		const { ctx, statusFn } = createWebhookContext({
			credentialSecret: 'q-secret',
			params: {
				authentication: 'queryToken',
				queryParamName: 'token',
				events: ['COMPLETED'],
			},
			headers: { 'content-type': 'text/vtt' },
			query: { token: 'q-secret', ref: 'episode-42', api_key: 'should-not-leak' },
			body: 'WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nHello world\n',
		});

		const trigger = new SpeechIsCheapTrigger();
		const response = await trigger.webhook.call(ctx);

		expect(statusFn).toHaveBeenCalledWith(200);
		const item = response.workflowData?.[0]?.[0];
		expect(item?.json.status).toBe('COMPLETED');
		expect(item?.json.correlation_id).toBe('episode-42');
		expect(item?.json.query).toEqual({ ref: 'episode-42' });
		expect(item?.json.vtt).toContain('WEBVTT');

		// Custom allowlist forwards listed params while still excluding the configured auth query param
		const custom = createWebhookContext({
			credentialSecret: 'q-secret',
			params: {
				authentication: 'queryToken',
				queryParamName: 'token',
				events: ['COMPLETED'],
				options: { correlationQueryParams: 'ref, call_id, token' },
			},
			headers: { 'content-type': 'text/vtt' },
			query: { token: 'q-secret', ref: 'ep-9', call_id: 'call-77', extra: 'dropped' },
			body: 'WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nHello world\n',
		});
		const customRes = await trigger.webhook.call(custom.ctx);
		expect(customRes.workflowData?.[0]?.[0]?.json.query).toEqual({
			ref: 'ep-9',
			call_id: 'call-77',
		});
	});

	it('ignores unselected events with HTTP 200 and emits FAILED payloads when FAILED is selected', async () => {
		const trigger = new SpeechIsCheapTrigger();

		const ignored = createWebhookContext({
			credentialSecret: 'q-secret',
			params: {
				authentication: 'queryToken',
				queryParamName: 'token',
				events: ['COMPLETED'],
			},
			query: { token: 'q-secret' },
			body: {
				id: 'job-short-sic',
				status: 'FAILED',
				output: { error: 'Expected at least 6 seconds; got 2.5 seconds' },
			},
		});
		const ignoredRes = await trigger.webhook.call(ignored.ctx);
		expect(ignored.statusFn).toHaveBeenCalledWith(200);
		expect(ignored.jsonFn).toHaveBeenCalledWith({
			received: true,
			ignored: true,
			status: 'FAILED',
		});
		expect(ignoredRes.workflowData).toBeUndefined();

		const failed = createWebhookContext({
			params: { authentication: 'none', events: ['COMPLETED', 'FAILED'] },
			body: {
				id: 'job-short-sic',
				status: 'FAILED',
				output: { error: 'Expected at least 6 seconds; got 2.5 seconds' },
			},
		});
		const failedRes = await trigger.webhook.call(failed.ctx);
		const item = failedRes.workflowData?.[0]?.[0];
		expect(item?.json.status).toBe('FAILED');
		expect(item?.json.error).toBe('Expected at least 6 seconds; got 2.5 seconds');
	});
});

describe('documentation metadata', () => {
	it('points credentials, inline node codex, and .node.json files to docs.speechischeap.com/n8n/', () => {
		const apiCred = new SpeechIsCheapApi();
		const webhookCred = new SpeechIsCheapWebhookApi();
		const actionNode = new SpeechIsCheap();
		const triggerNode = new SpeechIsCheapTrigger();

		expect(apiCred.documentationUrl).toBe('https://docs.speechischeap.com/n8n/#add-your-credentials');
		expect(webhookCred.documentationUrl).toBe(
			'https://docs.speechischeap.com/n8n/webhooks-and-capture/#configure-authentication',
		);

		expect(speechIsCheapCodex.resources.primaryDocumentation[0].url).toBe(
			'https://docs.speechischeap.com/n8n/transcribe-audio/',
		);
		expect(speechIsCheapCodex.resources.credentialDocumentation[0].url).toBe(
			'https://docs.speechischeap.com/n8n/#add-your-credentials',
		);
		expect(actionNode.description.codex?.categories).toEqual(speechIsCheapCodex.categories);
		expect(actionNode.description.codex?.resources).toEqual(speechIsCheapCodex.resources);

		expect(speechIsCheapTriggerCodex.resources.primaryDocumentation[0].url).toBe(
			'https://docs.speechischeap.com/n8n/webhooks-and-capture/',
		);
		expect(speechIsCheapTriggerCodex.resources.credentialDocumentation[0].url).toBe(
			'https://docs.speechischeap.com/n8n/webhooks-and-capture/#configure-authentication',
		);
		expect(triggerNode.description.codex?.categories).toEqual(speechIsCheapTriggerCodex.categories);
		expect(triggerNode.description.codex?.resources).toEqual(speechIsCheapTriggerCodex.resources);
	});
});

describe('example workflows', () => {
	it('include yellow setup Sticky Notes, enable auth, and never embed secrets or credential IDs', () => {
		const examples = [
			webhookUrlExample,
			binaryFileExample,
			captureTriggerExample,
			largeFileAsyncExample,
			googleDriveExample,
		] as Array<{
			name: string;
			nodes: Array<{
				credentials?: unknown;
				name: string;
				parameters?: Record<string, unknown>;
				type: string;
				typeVersion: number;
			}>;
		}>;

		for (const wf of examples) {
			const stickyNotes = wf.nodes.filter((n) => n.type === 'n8n-nodes-base.stickyNote');
			expect(stickyNotes.length, `${wf.name} should have a Sticky Note`).toBe(1);
			const note = stickyNotes[0];
			expect(note.typeVersion).toBe(1);
			expect(note.parameters?.color).toBeUndefined();
			const content = String(note.parameters?.content ?? '');
			expect(content).toContain('### How it works');
			expect(content).toContain('### Setup');
			expect(content).not.toMatch(/[—–]/);
			expect(content).not.toMatch(/\bactivat(e|ed|ing)\b/i);
			const wordCount = content.trim().split(/\s+/).length;
			expect(wordCount, `${wf.name} Sticky Note word count`).toBeGreaterThanOrEqual(100);
			expect(wordCount, `${wf.name} Sticky Note word count`).toBeLessThanOrEqual(220);

			for (const node of wf.nodes) {
				expect(node.credentials).toBeUndefined();
				expect(node.parameters?.secretToken).toBeUndefined();
				if (node.type === 'n8n-nodes-base.webhook') {
					expect(node.parameters?.authentication).toBe('headerAuth');
				}
				if (node.type.endsWith('.speechIsCheapTrigger')) {
					expect(['bearerToken', 'queryToken']).toContain(node.parameters?.authentication);
				}
			}
		}

		const captureTrigger = captureTriggerExample.nodes.find((n) =>
			n.type.endsWith('.speechIsCheapTrigger'),
		);
		expect(captureTrigger?.parameters?.authentication).toBe('bearerToken');

		const asyncAction = largeFileAsyncExample.nodes.find((n) => n.type.endsWith('.speechIsCheap'));
		const asyncTrigger = largeFileAsyncExample.nodes.find((n) =>
			n.type.endsWith('.speechIsCheapTrigger'),
		);
		expect(asyncAction?.parameters?.waitForCompletion).toBe(false);
		expect(
			String((asyncAction?.parameters?.options as Record<string, unknown> | undefined)?.webhook_url),
		).toContain('/webhook/REPLACE_WITH_TRIGGER_WEBHOOK_ID/speech-is-cheap');
		expect(asyncTrigger?.parameters?.authentication).toBe('queryToken');

		const gdriveTrigger = googleDriveExample.nodes.find(
			(n) => n.type === 'n8n-nodes-base.googleDriveTrigger',
		);
		expect(
			(gdriveTrigger?.parameters?.folderToWatch as Record<string, unknown> | undefined)?.value,
		).toBe('REPLACE_WITH_GOOGLE_DRIVE_FOLDER_ID');

		const gdriveFilter = googleDriveExample.nodes.find((n) => n.type === 'n8n-nodes-base.filter');
		expect(gdriveFilter?.name).toBe('Keep Audio and Video');
		expect(gdriveFilter?.typeVersion).toBe(2.2);
		const filterConditions = gdriveFilter?.parameters?.conditions as
			| {
					combinator?: string;
					conditions?: Array<{ operator?: { operation?: string }; rightValue?: string }>;
					options?: { version?: number };
			  }
			| undefined;
		expect(filterConditions?.options?.version).toBe(2);
		expect(filterConditions?.combinator).toBe('or');
		expect(filterConditions?.conditions?.map((c) => c.rightValue)).toEqual(['audio/', 'video/']);
		expect(filterConditions?.conditions?.every((c) => c.operator?.operation === 'startsWith')).toBe(
			true,
		);

		const gdriveUpload = googleDriveExample.nodes.find(
			(n) => n.type === 'n8n-nodes-base.googleDrive' && n.parameters?.operation === 'upload',
		);
		expect(gdriveUpload?.name).toBe('Upload SRT Subtitle');
		expect(gdriveUpload?.typeVersion).toBe(3);
		expect(gdriveUpload?.parameters?.inputDataFieldName).toBe('srt');
		expect(
			(gdriveUpload?.parameters?.folderId as Record<string, unknown> | undefined)?.value,
		).toBe('REPLACE_WITH_OUTPUT_FOLDER_ID');
	});
});
