/**
 * Constant-time string comparison without importing Node built-ins (safe for n8n Cloud verification).
 */
export function timingSafeEqualStrings(a: string, b: string): boolean {
	const encoder = new TextEncoder();
	const bytesA = encoder.encode(a);
	const bytesB = encoder.encode(b);

	const maxLen = Math.max(bytesA.length, bytesB.length);
	let diff = bytesA.length ^ bytesB.length;

	for (let i = 0; i < maxLen; i++) {
		diff |= (bytesA[i] ?? 0) ^ (bytesB[i] ?? 0);
	}

	return diff === 0;
}

export function extractBearerToken(headerValue?: string | string[]): string | null {
	const raw = Array.isArray(headerValue) ? headerValue[0] : headerValue;
	if (!raw) {
		return null;
	}
	const match = raw.match(/^Bearer\s+(.+)$/i);
	return match ? match[1].trim() : null;
}
