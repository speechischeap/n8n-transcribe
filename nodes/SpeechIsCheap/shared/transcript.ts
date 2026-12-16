import type { IDataObject } from 'n8n-workflow';

export type JobStatus = 'CANCELED' | 'COMPLETED' | 'FAILED' | 'PENDING';

export interface Word {
	end: number;
	start: number;
	text: string;
}

export interface Segment {
	confidence: number;
	end: number;
	id: number;
	label?: string;
	language: string | null;
	processing_duration_in_s?: number;
	speaker_id?: string;
	start: number;
	text: string;
	words: Word[] | null;
}

export interface JobOutput {
	duration?: number;
	error?: string;
	request?: Record<string, unknown>;
	segments?: Segment[];
}

export interface Job {
	id: string;
	output: JobOutput;
	status: JobStatus;
}

export interface CaptureChannel {
	bytes?: number;
	channel: string;
	channels?: number;
	duration_ms?: number;
	encoding?: string;
	idx?: number;
	label?: string;
	offset_ms?: number;
	sample_rate?: number;
	stream_sid?: string;
	track?: string;
	track_key?: string;
}

export interface CaptureCallbackPayload {
	call_sid?: string | null;
	capture_id: string;
	channels?: CaptureChannel[];
	error?: string;
	job_id?: string | null;
	output?: JobOutput | string | null;
	provider?: string;
	session?: string | null;
	status: string;
}

export interface TranscriptFormatOptions {
	speakerLabels?: Record<string, string>;
	timestamps: boolean;
}

export type SubtitleFormat = 'srt' | 'vtt';

const SENTENCE_END = /[.!?…。．！？؟।]["'”’」』)）\]]*$/;

function safeString(value: unknown): string {
	return typeof value === 'string' ? value : '';
}

function safeNonNegativeSeconds(value: unknown): number {
	return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0;
}

function normalizeSegmentTiming(segment: Segment): { end: number; start: number } {
	const start = safeNonNegativeSeconds(segment.start);
	const rawEnd = safeNonNegativeSeconds(segment.end);
	const end = rawEnd >= start ? rawEnd : start;
	return { start, end };
}

function contentOf(segment: Segment): string {
	const text = safeString(segment.text).trim();

	if (text) {
		return text;
	}

	const label = safeString(segment.label).trim();
	if (label && label !== 'speech' && label !== 'silence') {
		return `[${label}]`;
	}

	return '';
}

function speakerIdOf(segment: Segment): string {
	return safeString(segment.speaker_id).trim();
}

function speakerPrefix(segment: Segment, speakerLabels?: Record<string, string>): string {
	const speakerId = speakerIdOf(segment);
	if (!speakerId) {
		return '';
	}

	const customLabel = safeString(speakerLabels?.[speakerId]).trim();
	if (customLabel) {
		return `${customLabel}: `;
	}

	return `Speaker ${speakerId}: `;
}

function normalizeCueLineBreaks(value: string): string {
	return value
		.replace(/\r\n?/g, '\n')
		.replace(/\n{2,}/g, '\n')
		.trim();
}

function escapeVttText(value: string): string {
	return normalizeCueLineBreaks(value)
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;');
}

function normalizeSegments(rawSegments: unknown): Segment[] {
	if (!Array.isArray(rawSegments)) {
		return [];
	}

	return rawSegments.filter(
		(item): item is Segment => Boolean(item) && typeof item === 'object' && !Array.isArray(item),
	);
}

export function buildSpeakerLabelMap(channels?: unknown): Record<string, string> {
	const map: Record<string, string> = {};
	if (!Array.isArray(channels)) {
		return map;
	}

	for (const entry of channels) {
		if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
			continue;
		}
		const ch = entry as Partial<CaptureChannel>;
		const channelId = safeString(ch.channel).trim();
		const label = safeString(ch.label).trim();
		if (channelId && label) {
			map[channelId] = label;
		}
	}

	return map;
}

export function formatClock(seconds: number): string {
	const total = Math.floor(safeNonNegativeSeconds(seconds));
	const hours = Math.floor(total / 3600);
	const minutes = Math.floor((total % 3600) / 60);
	const secs = String(total % 60).padStart(2, '0');

	return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${secs}` : `${minutes}:${secs}`;
}

export function buildTranscript(
	rawSegments: Segment[],
	{ speakerLabels, timestamps }: TranscriptFormatOptions,
): string {
	const segments = normalizeSegments(rawSegments);
	const visible = segments
		.map((segment) => ({ content: contentOf(segment), segment }))
		.filter(({ content }) => content);

	if (timestamps) {
		return visible
			.map(({ content, segment }) => {
				const { start } = normalizeSegmentTiming(segment);
				return `[${formatClock(start)}] ${speakerPrefix(segment, speakerLabels)}${content}`;
			})
			.join('\n');
	}

	const paragraphs: string[] = [];
	let previous: { content: string; segment: Segment } | undefined;

	for (const current of visible) {
		const continues =
			previous &&
			!SENTENCE_END.test(previous.content) &&
			speakerIdOf(previous.segment) === speakerIdOf(current.segment) &&
			safeString(previous.segment.text).trim() !== '' &&
			safeString(current.segment.text).trim() !== '';

		if (continues) {
			paragraphs[paragraphs.length - 1] += ` ${current.content}`;
		} else {
			paragraphs.push(`${speakerPrefix(current.segment, speakerLabels)}${current.content}`);
		}

		previous = current;
	}

	return paragraphs.join('\n\n');
}

export function dominantLanguage(rawSegments: Segment[]): string | null {
	const segments = normalizeSegments(rawSegments);
	const totals = new Map<string, number>();

	for (const segment of segments) {
		const langStr = safeString(segment.language);
		const code = langStr.match(/^([a-z]{2,3})\b/i)?.[1]?.toLowerCase();

		if (code) {
			const { start, end } = normalizeSegmentTiming(segment);
			totals.set(code, (totals.get(code) ?? 0) + Math.max(end - start, 0));
		}
	}

	let best: string | null = null;

	for (const [code, seconds] of totals) {
		if (best === null || seconds > (totals.get(best) ?? 0)) {
			best = code;
		}
	}

	return best;
}

function formatCueTime(seconds: number, format: SubtitleFormat): string {
	const totalMs = Math.max(Math.round(safeNonNegativeSeconds(seconds) * 1000), 0);
	const ms = String(totalMs % 1000).padStart(3, '0');
	const totalSeconds = Math.floor(totalMs / 1000);
	const hh = String(Math.floor(totalSeconds / 3600)).padStart(2, '0');
	const mm = String(Math.floor((totalSeconds % 3600) / 60)).padStart(2, '0');
	const ss = String(totalSeconds % 60).padStart(2, '0');

	return `${hh}:${mm}:${ss}${format === 'srt' ? ',' : '.'}${ms}`;
}

export function buildSubtitles(
	rawSegments: Segment[],
	format: SubtitleFormat,
	speakerLabels?: Record<string, string>,
): string {
	const segments = normalizeSegments(rawSegments);
	const cues = segments
		.map((segment) => ({ content: contentOf(segment), segment }))
		.filter(({ content }) => content)
		.map(({ content, segment }, index) => {
			const { start, end } = normalizeSegmentTiming(segment);
			const timing = `${formatCueTime(start, format)} --> ${formatCueTime(end, format)}`;
			const rawLine = `${speakerPrefix(segment, speakerLabels)}${content}`;
			const formattedLine =
				format === 'vtt' ? escapeVttText(rawLine) : normalizeCueLineBreaks(rawLine);
			const cue = `${timing}\n${formattedLine}`;

			return format === 'srt' ? `${index + 1}\n${cue}` : cue;
		});

	if (!cues.length) {
		return '';
	}

	return `${format === 'vtt' ? 'WEBVTT\n\n' : ''}${cues.join('\n\n')}\n`;
}

export interface FormattedTranscription extends IDataObject {
	duration: number | null;
	error?: string;
	id: string;
	language: string | null;
	output: IDataObject;
	srt: string;
	status: string;
	text: string;
	vtt: string;
}

export function formatJobResult(
	job: Job,
	options: TranscriptFormatOptions,
): FormattedTranscription {
	const output =
		job.output && typeof job.output === 'object' && !Array.isArray(job.output) ? job.output : {};
	const segments = normalizeSegments(output.segments);

	const result: FormattedTranscription = {
		id: safeString(job.id),
		status: safeString(job.status),
		text: buildTranscript(segments, options),
		srt: buildSubtitles(segments, 'srt', options.speakerLabels),
		vtt: buildSubtitles(segments, 'vtt', options.speakerLabels),
		language: dominantLanguage(segments),
		duration:
			typeof output.duration === 'number' && Number.isFinite(output.duration)
				? output.duration
				: null,
		output: output as unknown as IDataObject,
	};

	const errorText = safeString(output.error).trim();
	if (errorText) {
		result.error = errorText;
	}

	return result;
}
