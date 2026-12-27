import type { INodeProperties, INodePropertyOptions } from 'n8n-workflow';

function operation(
	name: string,
	value: string,
	action: string,
	description: string,
): INodePropertyOptions {
	return { name, value, action, description };
}

function operations(
	resource: string,
	options: INodePropertyOptions[],
	defaultValue: string,
): INodeProperties {
	return {
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: [resource] } },
		options,
		default: defaultValue,
	};
}

function fields(resource: string, operationNames: string[], properties: INodeProperties[]) {
	return properties.map((property) => ({
		...property,
		displayOptions: { show: { resource: [resource], operation: operationNames } },
	}));
}

function option(name: string, value: string): INodePropertyOptions {
	return { name, value };
}

function text(
	displayName: string,
	name: string,
	description: string,
	required = false,
): INodeProperties {
	return { displayName, name, type: 'string', default: '', description, required };
}

function toggle(
	displayName: string,
	name: string,
	defaultValue: boolean,
	description: string,
): INodeProperties {
	return defaultValue
		? { displayName, name, type: 'boolean', default: true, description }
		: { displayName, name, type: 'boolean', default: false, description };
}

function choice(
	displayName: string,
	name: string,
	options: INodePropertyOptions[],
): INodeProperties {
	return {
		displayName,
		name,
		type: 'options',
		default: '',
		options: [option('Leave Unset', ''), ...options],
	};
}

function booleanChoice(displayName: string, name: string, description?: string): INodeProperties {
	return {
		...choice(displayName, name, [option('Yes', 'yes'), option('No', 'no')]),
		description,
	};
}

function accounts(
	displayName: string,
	name: string,
	loadOptionsMethod: string,
	multiple = false,
): INodeProperties {
	return {
		displayName,
		name,
		type: multiple ? 'multiOptions' : 'options',
		default: multiple ? [] : '',
		required: true,
		typeOptions: { loadOptionsMethod },
		description: multiple
			? 'Choose from the list, or specify an array of account IDs using an expression'
			: 'Choose from the list, or specify an account ID using an expression',
	};
}

function accountSettings(
	displayName: string,
	name: string,
	loadOptionsMethod: string,
	values: INodeProperties[],
): INodeProperties {
	return {
		displayName,
		name,
		type: 'fixedCollection',
		default: {},
		typeOptions: { multipleValues: true },
		placeholder: 'Add Account Settings',
		options: [
			{
				displayName: 'Account Settings',
				name: 'accounts',
				values: [accounts('Account', 'accountId', loadOptionsMethod), ...values],
			},
		],
	};
}

const draftOptions: INodeProperties = {
	displayName: 'Additional Fields',
	name: 'additionalFields',
	type: 'collection',
	default: {},
	placeholder: 'Add Field',
	options: [
		text('Description', 'description', 'Separate description for platforms that support it'),
		text(
			'First Comment',
			'firstComment',
			'First reply after publication. Applies only to X, Bluesky, and Mastodon.',
		),
		text('Hashtags', 'hashtags', 'Comma-separated hashtags without the # prefix'),
		text(
			'Idempotency Key',
			'idempotencyKey',
			'16 to 128 letters, digits, underscores or hyphens. Leave empty to derive a key from the execution, node and input item.',
		),
		text(
			'Media IDs',
			'mediaIds',
			'Comma-separated media IDs, or an array of IDs supplied by an expression',
		),
		text('Title', 'title', 'Title for platforms that support it'),
	],
};

const tiktokSettings = accountSettings(
	'TikTok Account Settings',
	'tiktokSettings',
	'tiktokAccounts',
	[
		booleanChoice('Allow Comments', 'allowComment'),
		booleanChoice('Allow Duet', 'allowDuet', 'Applies to videos'),
		booleanChoice('Allow Stitch', 'allowStitch', 'Applies to videos'),
		booleanChoice('Auto-Add Music', 'autoAddMusic', 'Applies to photo posts'),
		booleanChoice('Branded Content', 'brandContent'),
		booleanChoice('Commercial Content', 'commercialContent'),
		choice('Delivery', 'tiktokDelivery', [
			option('Direct Publishing', 'direct'),
			option('TikTok Inbox', 'inbox'),
		]),
		booleanChoice(
			'Music Usage Confirmed',
			'musicUsageConfirmed',
			'Choose Yes only after the user agrees to TikTok’s music usage terms and any applicable branded content terms',
		),
		booleanChoice('Own Brand', 'brandOrganic'),
		text(
			'Photo Cover Index',
			'photoCoverIndex',
			'Zero-based index of the photo to use as the cover',
		),
		choice('Privacy Level', 'privacyLevel', [
			option('Followers', 'FOLLOWER_OF_CREATOR'),
			option('Friends', 'MUTUAL_FOLLOW_FRIENDS'),
			option('Only Me', 'SELF_ONLY'),
			option('Public', 'PUBLIC_TO_EVERYONE'),
		]),
		text('Title', 'title', 'Title for a photo post or caption for a video'),
	],
);

const youtubeSettings = accountSettings(
	'YouTube Account Settings',
	'youtubeSettings',
	'youtubeAccounts',
	[
		booleanChoice('Made for Kids', 'madeForKids'),
		booleanChoice('Notify Subscribers', 'notifySubscribers'),
		booleanChoice(
			'Paid Promotion',
			'paidPromotion',
			'Choose Yes if the video contains a sponsorship, paid promotion, or endorsement',
		),
		choice('Privacy Level', 'privacyLevel', [
			option('Private', 'private'),
			option('Public', 'public'),
			option('Unlisted', 'unlisted'),
		]),
		text('Title', 'title', 'Title for this YouTube account'),
	],
);

const publishMode: INodeProperties = {
	displayName: 'Mode',
	name: 'publishMode',
	type: 'options',
	default: 'now',
	options: [
		option('Immediately', 'now'),
		option('At a Specified Time', 'scheduled'),
		option('Add to Queue', 'queue'),
	],
};

const scheduledAt: INodeProperties = {
	displayName: 'Scheduled At',
	name: 'scheduledAt',
	type: 'dateTime',
	default: '',
	required: true,
	description:
		'A future date and time. Times without an offset use the workflow time zone. If the clock repeats an hour, the earlier occurrence is used.',
	displayOptions: {
		show: { resource: ['post'], operation: ['publish'], publishMode: ['scheduled'] },
	},
};

const postFilters: INodeProperties = {
	displayName: 'Filters',
	name: 'filters',
	type: 'collection',
	default: {},
	placeholder: 'Add Filter',
	options: [
		text('Account ID', 'accountId', 'Connected account ID'),
		text('Platform', 'platform', 'Platform identifier, such as youtube'),
		text('Status', 'status', 'Comma-separated statuses such as draft, scheduled, or published'),
	],
};

export const properties: INodeProperties[] = [
	{
		displayName: 'Resource',
		name: 'resource',
		type: 'options',
		noDataExpression: true,
		options: [option('Account', 'account'), option('Media', 'media'), option('Post', 'post')],
		default: 'post',
	},
	operations(
		'account',
		[
			operation(
				'Get Many',
				'getMany',
				'Get many accounts',
				'List connected accounts. Use each returned id as a target account ID when creating a draft.',
			),
		],
		'getMany',
	),
	operations(
		'media',
		[
			operation(
				'Import From URL',
				'importFromUrl',
				'Import media from a URL',
				'Import a file from an authorized HTTPS URL. If the status is processing, check with the same URL. Use the mediaId when the status is ready.',
			),
			operation(
				'Upload',
				'upload',
				'Upload a binary file',
				'Upload a file already present in the incoming binary field and return its mediaId.',
			),
		],
		'upload',
	),
	operations(
		'post',
		[
			operation(
				'Cancel Schedule',
				'cancelSchedule',
				'Cancel a scheduled post',
				'Cancel a scheduled post by its ID before publishing starts. Use only after the user approves cancelling this specific schedule.',
			),
			operation(
				'Check',
				'check',
				'Check a draft without publishing',
				'Run a dry run for this post ID. Read allReady and preflight for readiness and missing settings.',
			),
			operation(
				'Create Draft',
				'createDraft',
				'Create a draft',
				'Save content for the selected account IDs. Return postId for checking and reviewUrl for human review.',
			),
			operation(
				'Get',
				'get',
				'Get a post',
				'Read one post and its per-account delivery statuses. Use the same post ID to check an uncertain publish outcome.',
			),
			operation(
				'Get Many',
				'getMany',
				'Get many posts',
				'List posts newest first. Each returned id can be used with Get.',
			),
			operation(
				'Publish',
				'publish',
				'Publish or schedule a draft',
				'Call only after the user explicitly approves publishing this specific content. Keep Retry On Fail disabled. If the outcome is uncertain, use Get with the same post ID.',
			),
		],
		'createDraft',
	),
	...fields(
		'account',
		['getMany'],
		[
			toggle(
				'Only Usable Accounts',
				'onlyUsable',
				true,
				'Whether to include only enabled accounts with valid tokens that do not require reauthorization',
			),
		],
	),
	...fields(
		'media',
		['upload'],
		[
			{
				...text(
					'Input Binary Field',
					'binaryPropertyName',
					'Name of the input binary field containing the file',
					true,
				),
				default: 'data',
			},
		],
	),
	...fields(
		'media',
		['importFromUrl'],
		[
			text(
				'URL',
				'url',
				'Authorized public HTTPS direct file URL. To check a processing import, use the same URL again.',
				true,
			),
		],
	),
	...fields(
		'post',
		['createDraft'],
		[
			{ ...text('Content', 'contentText', 'Text of the draft', true), typeOptions: { rows: 4 } },
			accounts('Target Accounts', 'platformTargets', 'targetAccounts', true),
			draftOptions,
			tiktokSettings,
			youtubeSettings,
		],
	),
	...fields(
		'post',
		['cancelSchedule', 'check', 'get', 'publish'],
		[
			text(
				'Post ID',
				'postId',
				'Content Distributor post ID. Use postId from Create Draft or id from Get or Get Many.',
				true,
			),
		],
	),
	...fields(
		'post',
		['publish'],
		[
			{
				displayName:
					'Publish or Schedule Only After the User Explicitly Approves Publishing This Specific Content. Keep Retry On Fail Disabled.',
				name: 'publishNotice',
				type: 'notice',
				default: '',
			},
			publishMode,
		],
	),
	scheduledAt,
	...fields(
		'post',
		['get'],
		[
			{
				displayName: 'Wait (Seconds)',
				name: 'wait',
				type: 'number',
				default: 0,
				typeOptions: { minValue: 0, maxValue: 25, numberPrecision: 0 },
				description: 'How long to wait for publishing progress, up to 25 seconds',
			},
			toggle('Summary', 'summary', false, 'Whether to return a shorter post and delivery summary'),
		],
	),
	...fields(
		'post',
		['getMany'],
		[
			toggle(
				'Return All',
				'returnAll',
				false,
				'Whether to return all results or only up to a given limit',
			),
			postFilters,
		],
	),
	{
		displayName: 'Limit',
		name: 'limit',
		type: 'number',
		default: 50,
		typeOptions: { minValue: 1, maxValue: 50, numberPrecision: 0 },
		description: 'Max number of results to return',
		displayOptions: { show: { resource: ['post'], operation: ['getMany'], returnAll: [false] } },
	},
];
