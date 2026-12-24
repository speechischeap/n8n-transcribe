import type {
	IBinaryKeyData,
	IDataObject,
	IExecuteFunctions,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
} from 'n8n-workflow';
import { NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';

import {
	cancelJob,
	createJobFromBinary,
	createJobFromUrl,
	extractErrorMessage,
	getCapture,
	getEndpoints,
	getJob,
	pollJobUntilTerminal,
	type CreateJobOptions,
} from './shared/api';
import { LANGUAGE_OPTIONS } from './shared/languages';
import { formatJobResult } from './shared/transcript';
import { normalizeUploadFileName } from './shared/upload';

async function attachSubtitleBinaries(
	ctx: IExecuteFunctions,
	srt: string,
	vtt: string,
	jobId: string,
): Promise<IBinaryKeyData | undefined> {
	const binary: IBinaryKeyData = {};
	const safeBase = jobId.replace(/[^a-zA-Z0-9_-]/g, '') || 'transcription';

	if (srt) {
		binary.srt = await ctx.helpers.prepareBinaryData(
			Buffer.from(srt, 'utf8'),
			`${safeBase}.srt`,
			'application/x-subrip',
		);
	}

	if (vtt) {
		binary.vtt = await ctx.helpers.prepareBinaryData(
			Buffer.from(vtt, 'utf8'),
			`${safeBase}.vtt`,
			'text/vtt',
		);
	}

	return Object.keys(binary).length > 0 ? binary : undefined;
}

export class SpeechIsCheap implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Speech is Cheap',
		name: 'speechIsCheap',
		icon: {
			light: 'file:speechischeap.svg',
			dark: 'file:speechischeap.dark.svg',
		},
		group: ['transform'],
		version: 1,
		subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
		description: 'Transcribe audio files and inspect live audio captures with Speech is Cheap',
		usableAsTool: true,
		codex: {
			categories: ['Communication', 'Utility'],
			resources: {
				credentialDocumentation: [
					{
						url: 'https://docs.speechischeap.com/n8n/#add-your-credentials',
					},
				],
				primaryDocumentation: [
					{
						url: 'https://docs.speechischeap.com/n8n/transcribe-audio/',
					},
				],
			},
			alias: [
				'speech to text',
				'stt',
				'asr',
				'transcription',
				'audio',
				'subtitles',
				'srt',
				'vtt',
				'diarization',
				'split channel',
			],
		},
		defaults: {
			name: 'Speech is Cheap',
		},
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [
			{
				name: 'speechIsCheapApi',
				required: true,
			},
		],
		properties: [
			{
				displayName: 'Resource',
				name: 'resource',
				type: 'options',
				noDataExpression: true,
				options: [
					{
						name: 'Capture',
						value: 'capture',
					},
					{
						name: 'Transcription',
						value: 'transcription',
					},
				],
				default: 'transcription',
			},
			// Capture operations
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: {
					show: {
						resource: ['capture'],
					},
				},
				options: [
					{
						name: 'Get',
						value: 'get',
						description: 'Get capture status, channel metadata, and transcription ID or skip reason',
						action: 'Get a capture',
					},
				],
				default: 'get',
			},
			// Transcription operations
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: {
					show: {
						resource: ['transcription'],
					},
				},
				options: [
					{
						name: 'Cancel',
						value: 'cancel',
						description: 'Cancel an in-progress transcription so it is not billed',
						action: 'Cancel a transcription',
					},
					{
						name: 'Get',
						value: 'get',
						description: 'Get an existing transcription by its Transcription ID',
						action: 'Get a transcription',
					},
					{
						name: 'Transcribe',
						value: 'transcribe',
						description: 'Transcribe an audio or video file from a URL or binary data',
						action: 'Transcribe audio',
					},
				],
				default: 'transcribe',
			},
			// Capture -> Get fields
			{
				displayName: 'Capture ID',
				name: 'captureId',
				type: 'string',
				default: '',
				required: true,
				displayOptions: {
					show: {
						resource: ['capture'],
						operation: ['get'],
					},
				},
				description: 'The unique identifier of the live audio capture',
			},
			{
				displayName: 'Options',
				name: 'captureOptions',
				type: 'collection',
				placeholder: 'Add Option',
				default: {},
				displayOptions: {
					show: {
						resource: ['capture'],
						operation: ['get'],
					},
				},
				options: [
					{
						displayName: 'Provider',
						name: 'provider',
						type: 'string',
						default: '',
						description: 'Optional stream provider namespace if not using the default capture namespace',
					},
				],
			},
			// Transcription -> Transcribe fields
			{
				displayName: 'Audio Source',
				name: 'audioSource',
				type: 'options',
				required: true,
				options: [
					{
						name: 'Binary File',
						value: 'binaryFile',
					},
					{
						name: 'URL',
						value: 'url',
					},
				],
				default: 'url',
				displayOptions: {
					show: {
						resource: ['transcription'],
						operation: ['transcribe'],
					},
				},
				description: 'Whether to transcribe from a public/pre-signed URL or n8n binary data',
			},
			{
				displayName: 'Audio URL',
				name: 'audioUrl',
				type: 'string',
				default: '',
				required: true,
				placeholder: 'https://example.com/audio.mp3',
				displayOptions: {
					show: {
						resource: ['transcription'],
						operation: ['transcribe'],
						audioSource: ['url'],
					},
				},
				description: 'Direct public or pre-signed download URL for the audio or video file',
			},
			{
				displayName: 'Input Binary Field',
				name: 'binaryPropertyName',
				type: 'string',
				default: 'data',
				required: true,
				displayOptions: {
					show: {
						resource: ['transcription'],
						operation: ['transcribe'],
						audioSource: ['binaryFile'],
					},
				},
				description:
					'Name of the binary property containing the audio or video file (uploaded via upload.speechischeap.com; for recordings over 100 MB, prefer Audio Source: URL to avoid high n8n memory usage)',
			},
			{
				displayName: 'Wait for Completion',
				name: 'waitForCompletion',
				type: 'boolean',
				required: true,
				default: true,
				displayOptions: {
					show: {
						resource: ['transcription'],
						operation: ['transcribe'],
					},
				},
				description:
					'Whether to poll until the transcription finishes instead of returning the pending Transcription ID immediately',
			},
			{
				displayName: 'Options',
				name: 'options',
				type: 'collection',
				placeholder: 'Add Option',
				default: {},
				displayOptions: {
					show: {
						resource: ['transcription'],
						operation: ['transcribe'],
					},
				},
				options: [
					{
						displayName: 'Audio Labels (Add-On)',
						name: 'can_label_audio',
						type: 'boolean',
						default: false,
						description: 'Whether to tag non-speech sounds such as music in the transcript and subtitles (billed add-on)',
					},
					{
						displayName: 'Include Timestamps',
						name: 'includeTimestamps',
						type: 'boolean',
						default: false,
						description: 'Whether to prefix each segment line in the text output with its start timestamp',
					},
					{
						displayName: 'Keep Transcription Private',
						name: 'is_private',
						type: 'boolean',
						default: false,
						description: 'Whether to redact the input URL and delete stored segments 12 hours after completion',
					},
					{
						displayName: 'Language',
						name: 'language',
						type: 'options',
						options: LANGUAGE_OPTIONS,
						default: '',
						description: 'Force one language for all segments, or leave on Auto-Detect',
					},
					{
						displayName: 'Minimum Confidence',
						name: 'minimum_confidence',
						type: 'number',
						typeOptions: {
							minValue: 0,
							maxValue: 1,
							numberPrecision: 2,
						},
						default: 0.5,
						description: 'Filter out segments below this confidence threshold (0.0 to 1.0)',
					},
					{
						displayName: 'Output Subtitle Files',
						name: 'outputSubtitleFiles',
						type: 'boolean',
						default: false,
						description: 'Whether to attach generated SRT and VTT subtitles as binary files on the output item',
					},
					{
						displayName: 'Poll Interval (Seconds)',
						name: 'pollInterval',
						type: 'number',
						typeOptions: {
							minValue: 1,
							maxValue: 60,
						},
						default: 5,
						description: 'Seconds between status checks when Wait for Completion is enabled',
					},
					{
						displayName: 'Poll Timeout (Seconds)',
						name: 'pollTimeout',
						type: 'number',
						typeOptions: {
							minValue: 10,
							maxValue: 3600,
						},
						default: 600,
						description: 'Maximum seconds to wait for completion before timing out',
					},
					{
						displayName: 'Segment Duration (Seconds)',
						name: 'segment_duration',
						type: 'number',
						typeOptions: {
							minValue: 6,
							maxValue: 30,
						},
						default: 30,
						description: 'Maximum length of each transcription segment in seconds (6 to 30)',
					},
					{
						displayName: 'Speaker Parsing (Add-On)',
						name: 'can_parse_speakers',
						type: 'boolean',
						default: false,
						description: 'Whether to identify speakers by voice and label them in segments and subtitles (billed add-on)',
					},
					{
						displayName: 'Split Channels',
						name: 'is_split_channel',
						type: 'boolean',
						default: false,
						description: 'Whether to treat each audio channel as its own speaker (such as in stereo call recordings)',
					},
					{
						displayName: 'Webhook URL',
						name: 'webhook_url',
						type: 'string',
						default: '',
						placeholder: 'https://example.com/webhook',
						description: 'Optional public URL to receive a POST callback when the transcription finishes',
					},
					{
						displayName: 'Word Timings (Add-On)',
						name: 'can_parse_words',
						type: 'boolean',
						default: false,
						description: 'Whether to include word-level timestamps in each segment (billed add-on)',
					},
				],
			},
			// Transcription -> Get / Cancel fields
			{
				displayName: 'Transcription ID',
				name: 'transcriptionId',
				type: 'string',
				default: '',
				required: true,
				placeholder: '00000000-1111-7222-b333-444444444444-sic',
				displayOptions: {
					show: {
						resource: ['transcription'],
						operation: ['get', 'cancel'],
					},
				},
				description: 'The Transcription ID ending in -sic',
			},
			{
				displayName: 'Options',
				name: 'getOptions',
				type: 'collection',
				placeholder: 'Add Option',
				default: {},
				displayOptions: {
					show: {
						resource: ['transcription'],
						operation: ['get'],
					},
				},
				options: [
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
				],
			},
			{
				displayName: 'Options',
				name: 'cancelOptions',
				type: 'collection',
				placeholder: 'Add Option',
				default: {},
				displayOptions: {
					show: {
						resource: ['transcription'],
						operation: ['cancel'],
					},
				},
				options: [
					{
						displayName: 'Include Timestamps',
						name: 'includeTimestamps',
						type: 'boolean',
						default: false,
						description: 'Whether to prefix each segment line in the text output with its start timestamp',
					},
				],
			},
		],
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const returnData: INodeExecutionData[] = [];
		const endpoints = await getEndpoints(this);

		for (let i = 0; i < items.length; i++) {
			let submittedJobId: string | undefined;
			let terminalJobStatus: string | undefined;
			try {
				const resource = this.getNodeParameter('resource', i) as string;
				const operation = this.getNodeParameter('operation', i) as string;

				if (resource === 'capture' && operation === 'get') {
					const captureId = (this.getNodeParameter('captureId', i) as string).trim();
					if (!captureId) {
						throw new NodeOperationError(this.getNode(), 'Capture ID is required.', {
							itemIndex: i,
						});
					}
					const captureOptions = this.getNodeParameter('captureOptions', i, {}) as {
						provider?: string;
					};
					const capture = await getCapture(this, endpoints, captureId, captureOptions.provider);
					returnData.push({ json: capture, pairedItem: { item: i } });
					continue;
				}

				if (resource === 'transcription' && operation === 'get') {
					const transcriptionId = (this.getNodeParameter('transcriptionId', i) as string).trim();
					if (!transcriptionId) {
						throw new NodeOperationError(this.getNode(), 'Transcription ID is required.', {
							itemIndex: i,
						});
					}
					const getOptions = this.getNodeParameter('getOptions', i, {}) as {
						includeTimestamps?: boolean;
						outputSubtitleFiles?: boolean;
					};

					const job = await getJob(this, endpoints, transcriptionId, false);
					if (!job) {
						throw new NodeOperationError(
							this.getNode(),
							`No transcription found with ID ${transcriptionId}.`,
							{ itemIndex: i },
						);
					}

					const formatted = formatJobResult(job, {
						timestamps: Boolean(getOptions.includeTimestamps),
					});

					const outputItem: INodeExecutionData = {
						json: formatted,
						pairedItem: { item: i },
					};

					if (getOptions.outputSubtitleFiles) {
						const binary = await attachSubtitleBinaries(this, formatted.srt, formatted.vtt, job.id);
						if (binary) {
							outputItem.binary = binary;
						}
					}

					returnData.push(outputItem);
					continue;
				}

				if (resource === 'transcription' && operation === 'cancel') {
					const transcriptionId = (this.getNodeParameter('transcriptionId', i) as string).trim();
					if (!transcriptionId) {
						throw new NodeOperationError(this.getNode(), 'Transcription ID is required.', {
							itemIndex: i,
						});
					}
					const cancelOptions = this.getNodeParameter('cancelOptions', i, {}) as {
						includeTimestamps?: boolean;
					};

					const job = await cancelJob(this, endpoints, transcriptionId);
					const formatted = formatJobResult(job, {
						timestamps: Boolean(cancelOptions.includeTimestamps),
					});
					returnData.push({ json: formatted, pairedItem: { item: i } });
					continue;
				}

				if (resource === 'transcription' && operation === 'transcribe') {
					const audioSource = this.getNodeParameter('audioSource', i) as 'binaryFile' | 'url';
					const waitForCompletion = this.getNodeParameter('waitForCompletion', i) as boolean;
					const options = this.getNodeParameter('options', i, {}) as {
						can_label_audio?: boolean;
						can_parse_speakers?: boolean;
						can_parse_words?: boolean;
						includeTimestamps?: boolean;
						is_private?: boolean;
						is_split_channel?: boolean;
						language?: string;
						minimum_confidence?: number;
						outputSubtitleFiles?: boolean;
						pollInterval?: number;
						pollTimeout?: number;
						segment_duration?: number;
						webhook_url?: string;
					};

					const payload: CreateJobOptions = {};

					if (options.language?.trim()) {
						payload.language = options.language.trim().toLowerCase();
					}
					if (options.can_parse_speakers !== undefined) {
						payload.can_parse_speakers = options.can_parse_speakers;
					}
					if (options.can_parse_words !== undefined) {
						payload.can_parse_words = options.can_parse_words;
					}
					if (options.can_label_audio !== undefined) {
						payload.can_label_audio = options.can_label_audio;
					}
					if (options.is_split_channel !== undefined) {
						payload.is_split_channel = options.is_split_channel;
					}
					if (options.is_private !== undefined) {
						payload.is_private = options.is_private;
					}
					if (options.minimum_confidence !== undefined) {
						if (options.minimum_confidence < 0 || options.minimum_confidence > 1) {
							throw new NodeOperationError(
								this.getNode(),
								'Minimum confidence must be between 0.0 and 1.0.',
								{ itemIndex: i },
							);
						}
						payload.minimum_confidence = options.minimum_confidence;
					}
					if (options.segment_duration !== undefined) {
						if (options.segment_duration < 6 || options.segment_duration > 30) {
							throw new NodeOperationError(
								this.getNode(),
								'Segment duration must be between 6 and 30 seconds.',
								{ itemIndex: i },
							);
						}
						payload.segment_duration = Math.round(options.segment_duration);
					}
					if (options.webhook_url?.trim()) {
						payload.webhook_url = options.webhook_url.trim();
					}

					let createdJob;
					if (audioSource === 'binaryFile') {
						const binaryPropertyName = (
							this.getNodeParameter('binaryPropertyName', i) as string
						).trim();
						const binaryMeta = this.helpers.assertBinaryData(i, binaryPropertyName);
						const buffer = await this.helpers.getBinaryDataBuffer(i, binaryPropertyName);
						const fileName = normalizeUploadFileName(
							binaryMeta.fileName,
							binaryMeta.fileExtension,
							binaryMeta.mimeType,
						);
						createdJob = await createJobFromBinary(
							this,
							endpoints,
							buffer,
							fileName,
							binaryMeta.mimeType || 'application/octet-stream',
							payload,
						);
					} else {
						const audioUrl = (this.getNodeParameter('audioUrl', i) as string).trim();
						if (!audioUrl) {
							throw new NodeOperationError(this.getNode(), 'Audio URL is required.', {
								itemIndex: i,
							});
						}
						payload.input_url = audioUrl;
						createdJob = await createJobFromUrl(this, endpoints, payload);
					}

					if (!createdJob?.id) {
						throw new NodeOperationError(
							this.getNode(),
							'Transcription was submitted, but no Transcription ID was returned.',
							{ itemIndex: i },
						);
					}

					submittedJobId = createdJob.id;

					if (!waitForCompletion) {
						returnData.push({
							json: formatJobResult(createdJob, {
								timestamps: Boolean(options.includeTimestamps),
							}),
							pairedItem: { item: i },
						});
						continue;
					}

					const finalJob = await pollJobUntilTerminal(
						this,
						endpoints,
						createdJob.id,
						options.pollInterval ?? 5,
						options.pollTimeout ?? 600,
						i,
						(status) => {
							terminalJobStatus = status;
						},
					);
					terminalJobStatus = finalJob.status;

					const formatted = formatJobResult(finalJob, {
						timestamps: Boolean(options.includeTimestamps),
					});

					const outputItem: INodeExecutionData = {
						json: formatted,
						pairedItem: { item: i },
					};

					if (options.outputSubtitleFiles) {
						const binary = await attachSubtitleBinaries(
							this,
							formatted.srt,
							formatted.vtt,
							finalJob.id,
						);
						if (binary) {
							outputItem.binary = binary;
						}
					}

					returnData.push(outputItem);
					continue;
				}

				throw new NodeOperationError(
					this.getNode(),
					`Unsupported operation "${operation}" for resource "${resource}".`,
					{ itemIndex: i },
				);
			} catch (error) {
				if (this.continueOnFail()) {
					const failureJson: IDataObject = { error: extractErrorMessage(error) };
					if (submittedJobId) {
						failureJson.id = submittedJobId;
					}
					if (terminalJobStatus) {
						failureJson.status = terminalJobStatus;
					}
					returnData.push({
						json: failureJson,
						pairedItem: { item: i },
					});
					continue;
				}

				throw new NodeOperationError(this.getNode(), extractErrorMessage(error), {
					itemIndex: i,
				});
			}
		}

		return [returnData];
	}
}
