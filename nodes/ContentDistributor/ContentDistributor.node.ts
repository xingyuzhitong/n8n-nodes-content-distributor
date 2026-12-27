import {
	type IExecuteFunctions,
	type ILoadOptionsFunctions,
	type INodeExecutionData,
	type INodePropertyOptions,
	type INodeType,
	type INodeTypeDescription,
	NodeApiError,
	NodeConnectionTypes,
	NodeOperationError,
} from 'n8n-workflow';

import { asObject, isUsable, request } from './api';
import { properties } from './descriptions';
import { InvalidInput, runOperation } from './operations';

async function accountOptions(
	context: ILoadOptionsFunctions,
	platform?: string,
): Promise<INodePropertyOptions[]> {
	const result = await request(context, 'GET', '/accounts');
	if (!Array.isArray(result.accounts)) return [];
	const options: INodePropertyOptions[] = [];
	for (const row of result.accounts) {
		const account = asObject(row);
		if (!isUsable(account) || typeof account.id !== 'string') continue;
		if (platform && account.platform !== platform) continue;
		const label = account.platformUsername || account.displayName || account.id;
		options.push({ name: `${account.platform}: ${label} (${account.id})`, value: account.id });
	}
	return options.sort((a, b) => a.name.localeCompare(b.name));
}

export class ContentDistributor implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'ZHITONG Content Distributor',
		name: 'contentDistributor',
		icon: { light: 'file:icon.svg', dark: 'file:icon.dark.svg' },
		group: ['transform'],
		version: 1,
		subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
		description: 'Manage social posts and media with ZHITONG Content Distributor',
		defaults: { name: 'ZHITONG Content Distributor' },
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'contentDistributorApi', required: true }],
		// Keep publishing in workflows where users can add a review step.
		usableAsTool: undefined,
		properties,
	};

	methods = {
		loadOptions: {
			async targetAccounts(this: ILoadOptionsFunctions) {
				return accountOptions(this);
			},
			async tiktokAccounts(this: ILoadOptionsFunctions) {
				return accountOptions(this, 'tiktok');
			},
			async youtubeAccounts(this: ILoadOptionsFunctions) {
				return accountOptions(this, 'youtube');
			},
		},
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const output: INodeExecutionData[] = [];
		for (let itemIndex = 0; itemIndex < items.length; itemIndex++) {
			const pairedItem = { item: itemIndex };
			try {
				for (const json of await runOperation(this, itemIndex)) {
					output.push({ json, pairedItem });
				}
			} catch (cause) {
				const error =
					cause instanceof NodeApiError || cause instanceof NodeOperationError
						? cause
						: new NodeOperationError(
								this.getNode(),
								cause instanceof InvalidInput
									? cause.message
									: 'Check the input and node configuration.',
								{ itemIndex },
							);
				if (!this.continueOnFail()) throw error;
				const message = error.description
					? `${error.message}\n${error.description}`
					: error.message;
				output.push({ json: { error: message }, pairedItem });
			}
		}
		return [output];
	}
}
