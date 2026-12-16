import type { Job } from './transcript';

// Supported extensions per https://docs.speechischeap.com/input-requirements/
const SUPPORTED_EXTENSIONS = new Set([
	'aac',
	'aif',
	'aiff',
	'amr',
	'asf',
	'avi',
	'flac',
	'flv',
	'm4a',
	'm4v',
	'mkv',
	'mov',
	'mp2',
	'mp3',
	'mp4',
	'mpeg',
	'mpg',
	'oga',
	'ogg',
	'ogv',
	'opus',
	'ts',
	'wav',
	'webm',
	'wma',
	'wmv',
]);

const MIME_TO_EXTENSION: Record<string, string> = {
	'audio/aac': 'aac',
	'audio/aiff': 'aiff',
	'audio/amr': 'amr',
	'audio/flac': 'flac',
	'audio/m4a': 'm4a',
	'audio/mp3': 'mp3',
	'audio/mp4': 'm4a',
	'audio/mpeg': 'mp3',
	'audio/ogg': 'ogg',
	'audio/opus': 'opus',
	'audio/wav': 'wav',
	'audio/wave': 'wav',
	'audio/webm': 'webm',
	'audio/x-aiff': 'aiff',
	'audio/x-flac': 'flac',
	'audio/x-m4a': 'm4a',
	'audio/x-ms-wma': 'wma',
	'audio/x-wav': 'wav',
	'video/mp4': 'mp4',
	'video/mpeg': 'mpeg',
	'video/ogg': 'ogv',
	'video/quicktime': 'mov',
	'video/webm': 'webm',
	'video/x-flv': 'flv',
	'video/x-matroska': 'mkv',
	'video/x-ms-asf': 'asf',
	'video/x-ms-wmv': 'wmv',
	'video/x-msvideo': 'avi',
};

function cleanExtension(ext?: string): string | undefined {
	if (!ext) {
		return undefined;
	}
	const normalized = ext.trim().replace(/^\./, '').toLowerCase();
	return SUPPORTED_EXTENSIONS.has(normalized) ? normalized : undefined;
}

/**
 * Ensures uploaded binary files carry a supported extension.
 * `upload.speechischeap.com` validates file content and preserves the filename's extension;
 * files with no extension (common on Twilio/PBX HTTP downloads) or unsupported aliases fail later.
 */
export function normalizeUploadFileName(
	fileName?: string,
	fileExtension?: string,
	mimeType?: string,
): string {
	const rawName = (fileName ?? '').trim();
	const match = rawName.match(/\.([a-z0-9]+)$/i);
	if (match && SUPPORTED_EXTENSIONS.has(match[1].toLowerCase())) {
		return rawName;
	}

	const normalizedMime = (mimeType ?? '').split(';')[0].trim().toLowerCase();
	const inferredExt =
		cleanExtension(fileExtension) ?? MIME_TO_EXTENSION[normalizedMime] ?? 'mp3';

	const baseName = rawName
		? rawName.replace(/\.[^.]+$/, '') || 'audio'
		: 'audio';

	return `${baseName}.${inferredExt}`;
}

/**
 * Parses the Server-Sent Events response from `POST https://upload.speechischeap.com/v2/jobs/`.
 * Without `can_stream_output`, the stream emits `upload` progress events followed by the `PENDING`
 * job object (or an `error` event if the upload or job creation failed mid-stream).
 */
export function parseUploadSseResponse(raw: string): Job {
	const trimmed = raw.trim();

	// Defensive fallback in case the endpoint returns plain JSON directly.
	if (trimmed.startsWith('{')) {
		const parsed = JSON.parse(trimmed) as Record<string, unknown>;
		if (parsed.status === 'error' || typeof parsed.error === 'string') {
			throw new Error(String(parsed.error ?? parsed.message ?? 'Upload failed'));
		}
		if (typeof parsed.id === 'string') {
			return parsed as unknown as Job;
		}
	}

	let job: Job | undefined;
	let streamError: string | undefined;

	for (const rawLine of raw.split(/\r?\n/)) {
		const line = rawLine.trim();
		if (!line.startsWith('data:')) {
			continue;
		}
		const payloadText = line.slice('data:'.length).trim();
		if (!payloadText) {
			continue;
		}

		let event: Record<string, unknown>;
		try {
			event = JSON.parse(payloadText) as Record<string, unknown>;
		} catch {
			continue;
		}

		if (event.status === 'error' || event.type === 'error') {
			streamError = String(event.error ?? event.message ?? 'Upload failed');
			continue;
		}

		if (typeof event.id === 'string' && typeof event.status === 'string') {
			job = {
				id: event.id,
				status: event.status as Job['status'],
				output: (event.output && typeof event.output === 'object'
					? event.output
					: {}) as Job['output'],
			};
		}
	}

	if (streamError) {
		throw new Error(streamError);
	}

	if (!job) {
		throw new Error('Upload completed, but no transcription job was returned in the response stream.');
	}

	return job;
}
