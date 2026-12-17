import { describe, expect, it } from 'vitest';

import {
	normalizeUploadFileName,
	parseUploadSseResponse,
} from '../nodes/SpeechIsCheap/shared/upload';

describe('upload helpers', () => {
	it('keeps supported extensions unchanged', () => {
		expect(normalizeUploadFileName('call-recording.wav', 'wav', 'audio/wav')).toBe(
			'call-recording.wav',
		);
		expect(normalizeUploadFileName('meeting.OGG', undefined, 'audio/ogg')).toBe('meeting.OGG');
	});

	it('infers extension from mimeType when filename lacks a supported extension', () => {
		expect(normalizeUploadFileName('RE0123456789', undefined, 'audio/mpeg')).toBe(
			'RE0123456789.mp3',
		);
		expect(normalizeUploadFileName('audio.m4b', undefined, 'audio/mp4')).toBe('audio.m4a');
		expect(normalizeUploadFileName(undefined, undefined, 'audio/x-wav; charset=binary')).toBe(
			'audio.wav',
		);
		expect(normalizeUploadFileName('', 'flac', undefined)).toBe('audio.flac');
	});

	it('parses upload SSE events and extracts the PENDING job', () => {
		const sse = [
			'data: {"type":"upload","message":"Uploading...","bytes_uploaded":0}',
			'',
			'data: {"type":"upload","message":"Uploading...","bytes_uploaded":16384}',
			'',
			'data: {"status":"PENDING","id":"abc-123-sic","output":{}}',
			'',
		].join('\n');

		const job = parseUploadSseResponse(sse);
		expect(job).toEqual({
			id: 'abc-123-sic',
			status: 'PENDING',
			output: {},
		});
	});

	it('throws error message when upload SSE stream emits an error event', () => {
		const sse = [
			'data: {"type":"upload","message":"Uploading...","bytes_uploaded":1024}',
			'',
			'data: {"status":"error","error":"Upload connection closed"}',
			'',
		].join('\n');

		expect(() => parseUploadSseResponse(sse)).toThrow('Upload connection closed');
	});

	it('throws when SSE stream closes without a job event', () => {
		const sse = 'data: {"type":"upload","message":"Uploading...","bytes_uploaded":0}\n\n';
		expect(() => parseUploadSseResponse(sse)).toThrow('no transcription job was returned');
	});
});
