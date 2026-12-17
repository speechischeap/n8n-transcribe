import { describe, expect, it } from 'vitest';

import {
	buildSpeakerLabelMap,
	buildSubtitles,
	buildTranscript,
	dominantLanguage,
	formatClock,
	formatJobResult,
	type Segment,
} from '../nodes/SpeechIsCheap/shared/transcript';

const SAMPLE_SEGMENTS: Segment[] = [
	{
		confidence: 0.96,
		end: 3.1,
		id: 1,
		language: 'en (99.60%)',
		speaker_id: 'A',
		start: 0.4,
		text: 'Hi, I need help with my account.',
		words: [],
	},
	{
		confidence: 0.95,
		end: 6.2,
		id: 2,
		language: 'en (99.40%)',
		speaker_id: 'B',
		start: 3.4,
		text: 'Sure, I can look that up',
		words: [],
	},
	{
		confidence: 0.94,
		end: 8.0,
		id: 3,
		language: 'en (99.10%)',
		speaker_id: 'B',
		start: 6.3,
		text: 'right away for you.',
		words: [],
	},
	{
		confidence: 0.9,
		end: 9.0,
		id: 4,
		label: 'silence',
		language: null,
		start: 8.0,
		text: '',
		words: [],
	},
	{
		confidence: 0.88,
		end: 10.5,
		id: 5,
		label: 'music',
		language: null,
		start: 9.0,
		text: '',
		words: [],
	},
];

describe('transcript formatting', () => {
	it('formats clocks below and above an hour', () => {
		expect(formatClock(4)).toBe('0:04');
		expect(formatClock(65)).toBe('1:05');
		expect(formatClock(3723)).toBe('1:02:03');
	});

	it('merges continuing segments by same speaker and omits silence', () => {
		const text = buildTranscript(SAMPLE_SEGMENTS, { timestamps: false });
		expect(text).toBe(
			'Speaker A: Hi, I need help with my account.\n\nSpeaker B: Sure, I can look that up right away for you.\n\n[music]',
		);
	});

	it('applies Capture channel labels when provided', () => {
		const speakerLabels = buildSpeakerLabelMap([
			{ channel: 'A', label: 'caller' },
			{ channel: 'B', label: 'agent' },
		]);

		const text = buildTranscript(SAMPLE_SEGMENTS, { timestamps: true, speakerLabels });
		expect(text).toBe(
			[
				'[0:00] caller: Hi, I need help with my account.',
				'[0:03] agent: Sure, I can look that up',
				'[0:06] agent: right away for you.',
				'[0:09] [music]',
			].join('\n'),
		);
	});

	it('builds SRT and VTT subtitles with speaker labels', () => {
		const speakerLabels = { A: 'caller', B: 'agent' };
		const srt = buildSubtitles(SAMPLE_SEGMENTS.slice(0, 2), 'srt', speakerLabels);
		expect(srt).toContain('1\n00:00:00,400 --> 00:00:03,100\ncaller: Hi, I need help with my account.');
		expect(srt).toContain('2\n00:00:03,400 --> 00:00:06,200\nagent: Sure, I can look that up');

		const vtt = buildSubtitles(SAMPLE_SEGMENTS.slice(0, 1), 'vtt', speakerLabels);
		expect(vtt).toBe(
			'WEBVTT\n\n00:00:00.400 --> 00:00:03.100\ncaller: Hi, I need help with my account.\n',
		);
	});

	it('computes dominant language weighted by speaking time', () => {
		const mixed: Segment[] = [
			{ confidence: 0.9, end: 2, id: 1, language: 'es (99%)', start: 0, text: 'Hola.', words: [] },
			{ confidence: 0.9, end: 12, id: 2, language: 'en (99%)', start: 2, text: 'Hello.', words: [] },
		];
		expect(dominantLanguage(mixed)).toBe('en');
		expect(dominantLanguage([])).toBeNull();
	});

	it('formats full job output consistently', () => {
		const formatted = formatJobResult(
			{
				id: '00000000-1111-7222-b333-444444444444-sic',
				status: 'COMPLETED',
				output: {
					duration: 10.5,
					segments: SAMPLE_SEGMENTS.slice(0, 1),
				},
			},
			{ timestamps: false },
		);

		expect(formatted.id).toBe('00000000-1111-7222-b333-444444444444-sic');
		expect(formatted.status).toBe('COMPLETED');
		expect(formatted.language).toBe('en');
		expect(formatted.duration).toBe(10.5);
		expect(formatted.text).toBe('Speaker A: Hi, I need help with my account.');
		expect(formatted.srt).toContain('00:00:00,400 --> 00:00:03,100');
		expect(formatted.vtt).toContain('WEBVTT');
	});

	it('escapes WebVTT special characters and collapses blank lines inside cues', () => {
		const risky: Segment[] = [
			{
				confidence: 0.9,
				end: 2.5,
				id: 1,
				language: 'en (99%)',
				speaker_id: 'A',
				start: 0.5,
				text: 'Tom & Jerry <v> -->\n\nline two',
				words: [],
			},
		];

		const vtt = buildSubtitles(risky, 'vtt', { A: 'R&D <lead>' });
		expect(vtt).toBe(
			'WEBVTT\n\n00:00:00.500 --> 00:00:02.500\nR&amp;D &lt;lead&gt;: Tom &amp; Jerry &lt;v&gt; --&gt;\nline two\n',
		);
	});

	it('handles malformed segment and channel types safely without throwing', () => {
		const speakerLabels = buildSpeakerLabelMap([
			null,
			{ channel: 123, label: 'bad' },
			{ channel: 'A', label: 'caller' },
		]);
		expect(speakerLabels).toEqual({ A: 'caller' });

		const malformed = [
			null,
			{
				confidence: 0.5,
				end: -5,
				id: 1,
				language: 42,
				speaker_id: 'A',
				start: Number.NaN,
				text: 12345,
				words: null,
			},
			{
				confidence: 0.9,
				end: 1.0,
				id: 2,
				language: 'en (99%)',
				speaker_id: 'A',
				start: 3.0,
				text: 'Valid line.',
				words: [],
			},
		] as unknown as Segment[];

		const vtt = buildSubtitles(malformed, 'vtt', speakerLabels);
		// Reversed timestamps (start=3, end=1) clamp end to start=3
		expect(vtt).toBe('WEBVTT\n\n00:00:03.000 --> 00:00:03.000\ncaller: Valid line.\n');
	});
});
