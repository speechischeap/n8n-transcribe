import type { ICredentialType, INodeProperties } from 'n8n-workflow';

export class SpeechIsCheapWebhookApi implements ICredentialType {
	name = 'speechIsCheapWebhookApi';

	// Must use Title Case ('Is') to pass @n8n/scan-community-package
	// (cred-class-field-display-name-miscased ignores inline eslint-disable).
	displayName = 'Speech Is Cheap Webhook API';

	icon = {
		light: 'file:../nodes/SpeechIsCheap/speechischeap.svg',
		dark: 'file:../nodes/SpeechIsCheap/speechischeap.dark.svg',
	} as const;

	documentationUrl = 'https://docs.speechischeap.com/n8n/webhooks-and-capture/#configure-authentication';

	properties: INodeProperties[] = [
		{
			displayName: 'Secret Token',
			name: 'secretToken',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			required: true,
			description:
				'Shared secret validated against the Authorization: Bearer header (Capture callback_secret) or query parameter (Jobs API webhook)',
		},
	];
}
