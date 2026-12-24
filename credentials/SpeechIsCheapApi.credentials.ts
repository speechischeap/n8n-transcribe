import type {
	IAuthenticateGeneric,
	ICredentialTestRequest,
	ICredentialType,
	INodeProperties,
} from 'n8n-workflow';

export class SpeechIsCheapApi implements ICredentialType {
	name = 'speechIsCheapApi';

	// Must use Title Case ('Is') to pass @n8n/scan-community-package
	// (cred-class-field-display-name-miscased ignores inline eslint-disable).
	displayName = 'Speech Is Cheap API';

	icon = {
		light: 'file:../nodes/SpeechIsCheap/speechischeap.svg',
		dark: 'file:../nodes/SpeechIsCheap/speechischeap.dark.svg',
	} as const;

	documentationUrl = 'https://docs.speechischeap.com/n8n/#add-your-credentials';

	properties: INodeProperties[] = [
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			required: true,
			description: 'Your Speech is Cheap API key (starts with sk_)',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: {
				Authorization: '=Bearer {{$credentials.apiKey}}',
			},
		},
	};

	test: ICredentialTestRequest = {
		request: {
			baseURL: 'https://api.speechischeap.com',
			url: '/v2/jobs/auth',
			method: 'GET',
		},
	};
}
