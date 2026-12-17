export interface SpeechIsCheapEndpoints {
	apiBaseUrl: string;
	captureBaseUrl: string;
	uploadBaseUrl: string;
}

export const PRODUCTION_API_URL = 'https://api.speechischeap.com';
export const UPLOAD_API_URL = 'https://upload.speechischeap.com';
export const PRODUCTION_CAPTURE_URL = 'https://capture.speechischeap.com';

export const PRODUCTION_ENDPOINTS: SpeechIsCheapEndpoints = {
	apiBaseUrl: PRODUCTION_API_URL,
	captureBaseUrl: PRODUCTION_CAPTURE_URL,
	uploadBaseUrl: UPLOAD_API_URL,
};
