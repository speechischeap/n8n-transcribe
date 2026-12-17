import { describe, expect, it } from 'vitest';

import { extractBearerToken, timingSafeEqualStrings } from '../nodes/SpeechIsCheap/shared/auth';

describe('auth helpers', () => {
	it('compares strings in constant time', () => {
		expect(timingSafeEqualStrings('secret-123', 'secret-123')).toBe(true);
		expect(timingSafeEqualStrings('secret-123', 'secret-124')).toBe(false);
		expect(timingSafeEqualStrings('short', 'much-longer-secret')).toBe(false);
		expect(timingSafeEqualStrings('', '')).toBe(true);
	});

	it('extracts bearer tokens case-insensitively', () => {
		expect(extractBearerToken('Bearer my-token-123')).toBe('my-token-123');
		expect(extractBearerToken('bearer   spaced-token  ')).toBe('spaced-token');
		expect(extractBearerToken('Basic abc123')).toBeNull();
		expect(extractBearerToken(undefined)).toBeNull();
	});
});
