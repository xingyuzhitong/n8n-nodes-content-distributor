import type {
	IAuthenticateGeneric,
	ICredentialTestRequest,
	ICredentialType,
	INodeProperties,
	Icon,
} from 'n8n-workflow';

import { apiBase } from '../nodes/ContentDistributor/constants';

export class ContentDistributorApi implements ICredentialType {
	name = 'contentDistributorApi';

	displayName = 'ZHITONG Content Distributor API';

	icon: Icon = {
		light: 'file:../nodes/ContentDistributor/icon.svg',
		dark: 'file:../nodes/ContentDistributor/icon.dark.svg',
	};

	documentationUrl = 'https://app.xingyuzhitong.com/developers';

	properties: INodeProperties[] = [
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			required: true,
			default: '',
			description:
				'The REST API requires a paid plan. Publish requests using a test key (cdk_test_) only run checks.',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: { headers: { Authorization: '=Bearer {{$credentials.apiKey}}' } },
	};

	test: ICredentialTestRequest = {
		request: {
			baseURL: apiBase,
			url: '/accounts',
			method: 'GET',
			qs: { lang: 'en' },
		},
	};
}
