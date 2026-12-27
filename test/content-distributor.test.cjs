const assert = require('node:assert/strict');
const { test } = require('node:test');
const { DateTime } = require('luxon');
const { NodeApiError, NodeOperationError } = require('n8n-workflow');
const {
	ContentDistributor,
} = require('../dist/nodes/ContentDistributor/ContentDistributor.node.js');
const {
	ContentDistributorApi,
} = require('../dist/credentials/ContentDistributorApi.credentials.js');

const base = 'https://app.xingyuzhitong.com/api/agent/v1';
const fakeKey = 'mock-credential-value';
const node = new ContentDistributor();

test('the node advertises AI tool use and documents output IDs and approval before write actions', () => {
	assert.equal(node.description.usableAsTool, true);
	assert.match(
		node.description.description,
		/explicitly approves publishing this specific content/,
	);
	const operation = (resource, value) =>
		node.description.properties
			.find(
				(property) =>
					property.name === 'operation' && property.displayOptions.show.resource.includes(resource),
			)
			.options.find((option) => option.value === value);
	assert.match(
		operation('post', 'publish').description,
		/explicitly approves publishing this specific content/,
	);
	assert.match(operation('post', 'publish').description, /Get with the same post ID/);
	assert.match(
		operation('post', 'cancelSchedule').description,
		/approves cancelling this specific schedule/,
	);
	assert.match(operation('post', 'createDraft').description, /postId.*reviewUrl/);
	assert.match(operation('post', 'check').description, /allReady and preflight/);
	assert.match(operation('post', 'get').description, /per-account delivery statuses/);
	assert.match(operation('account', 'getMany').description, /returned id/);
});

function harness(parameters, responses = [], settings = {}) {
	const requests = [];
	const nodeData = {
		id: '38f0e27d-b663-4fc1-a4a1-b49e02eb694e',
		name: 'Test Node',
		...settings.node,
	};
	const params = Array.isArray(parameters) ? parameters : [parameters];
	const context = {
		getInputData: () => params.map(() => ({ json: {} })),
		getNodeParameter: (name, item, fallback) => params[item][name] ?? fallback,
		getNode: () => nodeData,
		getExecutionId: () => settings.executionId ?? 'execution-101',
		getTimezone: () => settings.timeZone ?? 'UTC',
		getCredentials: async () => ({ apiKey: fakeKey }),
		continueOnFail: () => settings.continueOnFail ?? false,
		helpers: {
			async httpRequestWithAuthentication(credential, options) {
				assert.equal(credential, 'contentDistributorApi');
				assert.equal(options.returnFullResponse, true);
				assert.equal(options.ignoreHttpStatusErrors, true);
				const result = respond(options, 'authenticated');
				return result?.statusCode ? result : { statusCode: 200, body: result };
			},
			async httpRequest(options) {
				return respond(options, 'plain');
			},
			assertBinaryData: () =>
				settings.binary ?? { fileName: 'video.mp4', mimeType: 'video/mp4', fileSize: '1 MB' },
			getBinaryMetadata: async () => ({ fileSize: settings.binarySize }),
			getBinaryDataBuffer: async () => {
				assert.ok(!settings.skipBuffer, 'The oversized file should not be buffered');
				return Buffer.from([1, 2, 3, 4, 5]);
			},
		},
	};
	function respond(options, channel) {
		const index = requests.push({ ...options, channel }) - 1;
		assert.ok(index < responses.length, 'Unexpected request');
		const value = responses[index];
		if (value instanceof Error) throw value;
		return value;
	}
	return { context, requests, run: () => node.execute.call(context) };
}

function expectRequest(request, method, path, { qs = {}, body, headers } = {}) {
	assert.equal(request.channel, 'authenticated');
	assert.equal(request.method, method);
	assert.equal(request.url, base + path);
	assert.deepEqual(request.qs, { ...qs, lang: 'en' });
	assert.deepEqual(request.body, body);
	assert.deepEqual(request.headers, headers);
	assert.equal(request.disableFollowRedirect, true);
}

const tiktok = {
	id: 'tt',
	platform: 'tiktok',
	platformUsername: 'Example TT',
	isEnabled: true,
	isTokenValid: true,
	needsReauthorization: false,
};
const youtube = { ...tiktok, id: 'yt', platform: 'youtube', platformUsername: 'Example YT' };
const unavailable = [
	{ ...tiktok, id: 'disabled', isEnabled: false },
	{ ...tiktok, id: 'invalid', isTokenValid: false },
	{ ...tiktok, id: 'reauth', needsReauthorization: true },
	{ id: 'missing-flags' },
];

test('credential tests the accounts endpoint with a masked Bearer key and English language', () => {
	const credential = new ContentDistributorApi();
	assert.equal(credential.properties.length, 1);
	assert.equal(credential.properties[0].typeOptions.password, true);
	assert.equal(
		credential.authenticate.properties.headers.Authorization,
		'=Bearer {{$credentials.apiKey}}',
	);
	assert.deepEqual(credential.test.request, {
		baseURL: base,
		url: '/accounts',
		method: 'GET',
		qs: { lang: 'en' },
	});
});

test('account listing filters by all three flags by default and can return every account', async () => {
	const accounts = [tiktok, youtube, ...unavailable];
	for (const onlyUsable of [undefined, false]) {
		const { run, requests } = harness({ resource: 'account', operation: 'getMany', onlyUsable }, [
			{ accounts },
		]);
		const [output] = await run();
		assert.deepEqual(
			output.map(({ json }) => json),
			onlyUsable === false ? accounts : [tiktok, youtube],
		);
		assert.ok(output.every(({ pairedItem }) => pairedItem.item === 0));
		expectRequest(requests[0], 'GET', '/accounts');
	}
});

test('dynamic account options show usable accounts and separate platform choices', async () => {
	for (const [method, expected] of [
		['targetAccounts', ['tt', 'yt']],
		['tiktokAccounts', ['tt']],
		['youtubeAccounts', ['yt']],
	]) {
		const { context, requests } = harness({}, [{ accounts: [youtube, tiktok, ...unavailable] }]);
		const options = await node.methods.loadOptions[method].call(context);
		assert.deepEqual(
			options.map(({ value }) => value),
			expected,
		);
		assert.ok(options.every(({ name }) => name.includes('Example')));
		expectRequest(requests[0], 'GET', '/accounts');
	}
});

test('uploads exact binary bytes to the ticket URL without Authorization', async () => {
	const ticketUrl = base + '/upload/mock-signed-ticket';
	const { run, requests } = harness(
		{ resource: 'media', operation: 'upload', binaryPropertyName: 'data' },
		[{ uploadUrl: ticketUrl }, '{"media":{"id":"media-1"},"next":["Use the media ID."]}'],
	);
	const [[output]] = await run();
	expectRequest(requests[0], 'POST', '/media/upload-ticket', {
		body: { filename: 'video.mp4', mime: 'video/mp4', size: 5 },
	});
	assert.equal(requests[1].channel, 'plain');
	assert.equal(requests[1].method, 'PUT');
	assert.equal(requests[1].url, ticketUrl + '?lang=en');
	assert.deepEqual(requests[1].headers, { 'Content-Type': 'video/mp4', 'Content-Length': '5' });
	assert.deepEqual(requests[1].body, Buffer.from([1, 2, 3, 4, 5]));
	assert.equal(requests[1].disableFollowRedirect, true);
	assert.equal(output.json.mediaId, 'media-1');
	assert.deepEqual(output.pairedItem, { item: 0 });
});

test('rejects a binary over the upload limit before reading it or requesting a ticket', async () => {
	const { run, requests } = harness(
		{ resource: 'media', operation: 'upload', binaryPropertyName: 'data' },
		[],
		{
			binary: { id: 'filesystem-v2:mock', mimeType: 'video/mp4' },
			binarySize: 100 * 1024 * 1024 + 1,
			skipBuffer: true,
		},
	);
	await assert.rejects(
		run,
		(error) => error instanceof NodeOperationError && /Import From URL/.test(error.message),
	);
	assert.equal(requests.length, 0);
});

test('rejects a ticket for another origin without sending the file', async () => {
	const { run, requests } = harness(
		{ resource: 'media', operation: 'upload', binaryPropertyName: 'data' },
		[{ uploadUrl: 'https://elsewhere.example/api/agent/v1/upload/mock' }],
	);
	await assert.rejects(run, /unexpected upload URL/);
	assert.equal(requests.length, 1);
});

test('URL import preserves both processing and ready responses and can check the same URL again', async () => {
	const url = 'https://media.example/video.mp4?signature=placeholder';
	const processing = { status: 'processing', next: ['Use the same URL to check status.'] };
	const ready = { status: 'ready', mediaId: 'media-1' };
	const params = { resource: 'media', operation: 'importFromUrl', url };
	for (const response of [processing, ready]) {
		const { run, requests } = harness(params, [response]);
		const [[result]] = await run();
		expectRequest(requests[0], 'POST', '/media/import', { body: { url } });
		assert.deepEqual(result.json, response);
	}
});

const draft = {
	resource: 'post',
	operation: 'createDraft',
	contentText: 'Example text',
	platformTargets: [tiktok.id, youtube.id],
};

test('draft key is deterministic by execution, node and item and optional settings stay absent', async () => {
	const params = {
		...draft,
		tiktokSettings: { accounts: [{ accountId: 'tt', allowComment: '', privacyLevel: '' }] },
		youtubeSettings: { accounts: [{ accountId: 'yt', madeForKids: '' }] },
	};
	const first = harness([params, params], [{ postId: 'd1' }, { postId: 'd2' }]);
	const [outputs] = await first.run();
	const keys = first.requests.map(({ headers }) => headers['Idempotency-Key']);
	assert.match(keys[0], /^[A-Za-z0-9_-]{16,128}$/);
	assert.notEqual(keys[0], keys[1]);
	expectRequest(first.requests[0], 'POST', '/drafts', {
		body: { contentText: draft.contentText, platformTargets: draft.platformTargets },
		headers: { 'Idempotency-Key': keys[0] },
	});
	assert.deepEqual(
		outputs.map(({ pairedItem }) => pairedItem.item),
		[0, 1],
	);
	for (const [settings, same] of [
		[{}, true],
		[{ executionId: 'other-run' }, false],
		[{ node: { id: 'other-node' } }, false],
	]) {
		const retry = harness(params, [{ postId: 'd1' }], settings);
		await retry.run();
		assert.equal(retry.requests[0].headers['Idempotency-Key'] === keys[0], same);
	}
});

test('draft sends explicit TikTok and YouTube booleans with per-account settings and a custom key', async () => {
	const key = 'custom_key_123456';
	const { run, requests } = harness(
		{
			...draft,
			additionalFields: {
				idempotencyKey: key,
				title: 'Launch',
				description: 'About the launch',
				mediaIds: ['m1', 'm2'],
				hashtags: 'news, launch',
			},
			tiktokSettings: {
				accounts: [
					{
						accountId: 'tt',
						privacyLevel: 'SELF_ONLY',
						allowComment: 'no',
						allowDuet: false,
						musicUsageConfirmed: 'yes',
						autoAddMusic: '',
						tiktokDelivery: 'direct',
						photoCoverIndex: '0',
					},
				],
			},
			youtubeSettings: {
				accounts: [{ accountId: 'yt', madeForKids: 'no', privacyLevel: 'unlisted' }],
			},
		},
		[{ postId: 'p' }],
	);
	await run();
	expectRequest(requests[0], 'POST', '/drafts', {
		headers: { 'Idempotency-Key': key },
		body: {
			contentText: draft.contentText,
			platformTargets: draft.platformTargets,
			title: 'Launch',
			description: 'About the launch',
			mediaIds: ['m1', 'm2'],
			hashtags: ['news', 'launch'],
			accountOverrides: {
				tt: {
					privacyLevel: 'SELF_ONLY',
					allowComment: false,
					allowDuet: false,
					musicUsageConfirmed: true,
					tiktokDelivery: 'direct',
					photoCoverIndex: 0,
				},
				yt: { madeForKids: false, privacyLevel: 'unlisted' },
			},
		},
	});
});

test('draft rejects quoted boolean settings and malformed custom keys before making requests', async () => {
	for (const [extra, message] of [
		[{ tiktokSettings: { accounts: [{ accountId: 'tt', allowComment: 'true' }] } }, /allowComment/],
		[{ additionalFields: { idempotencyKey: 'short' } }, /Idempotency Key/],
	]) {
		const { run, requests } = harness({ ...draft, ...extra });
		await assert.rejects(run, message);
		assert.equal(requests.length, 0);
	}
});

test('check always runs a dry run and preserves the preflight result', async () => {
	for (const [preflight, allReady] of [
		[[{ status: 'ready', accountId: 'yt' }], true],
		[[{ status: 'ready' }, { status: 'blocked', reason: 'Missing media' }], false],
		[[], false],
		[undefined, false],
	]) {
		const response = preflight === undefined ? {} : { preflight };
		const { run, requests } = harness({ resource: 'post', operation: 'check', postId: 'a/b' }, [
			response,
		]);
		const [[result]] = await run();
		expectRequest(requests[0], 'POST', '/posts/a%2Fb/publish', { body: { dryRun: true } });
		assert.deepEqual(result.json, { ...response, allReady });
	}
});

const publish = { resource: 'post', operation: 'publish', postId: 'ready' };

test('scheduled publish interprets local dates in the workflow time zone and preserves explicit zones', async (t) => {
	t.mock.method(Date, 'now', () => Date.parse('2026-01-01T00:00:00Z'));
	for (const [label, timeZone, scheduledAt, expected] of [
		[
			'Los Angeles winter',
			'America/Los_Angeles',
			'2026-12-28T10:00:00',
			'2026-12-28T18:00:00.000Z',
		],
		[
			'Los Angeles summer',
			'America/Los_Angeles',
			'2026-07-28T10:00:00',
			'2026-07-28T17:00:00.000Z',
		],
		[
			'Los Angeles repeated hour',
			'America/Los_Angeles',
			'2026-11-01T01:30:00',
			'2026-11-01T08:30:00.000Z',
		],
		['Shanghai', 'Asia/Shanghai', '2026-12-28T10:00:00', '2026-12-28T02:00:00.000Z'],
		['explicit UTC', 'Asia/Shanghai', '2026-12-28T10:00:00Z', '2026-12-28T10:00:00Z'],
		[
			'explicit offset selects later occurrence',
			'America/Los_Angeles',
			'2026-11-01T01:30:00-08:00',
			'2026-11-01T01:30:00-08:00',
		],
		[
			'Luxon DateTime',
			'Asia/Shanghai',
			DateTime.fromISO('2026-12-28T10:00:00-08:00', { setZone: true }),
			'2026-12-28T10:00:00.000-08:00',
		],
		[
			'JavaScript Date',
			'America/Los_Angeles',
			new Date('2026-12-28T10:00:00Z'),
			'2026-12-28T10:00:00.000Z',
		],
	]) {
		await t.test(label, async () => {
			const { run, requests } = harness(
				{ ...publish, publishMode: 'scheduled', scheduledAt },
				[{ status: 'scheduled' }],
				{ timeZone },
			);
			await run();
			expectRequest(requests[0], 'POST', '/posts/ready/publish', {
				body: { scheduledAt: expected, queue: false },
			});
		});
	}
});

test('scheduled publish rejects skipped local times and checks whether the converted time is in the past', async (t) => {
	t.mock.method(Date, 'now', () => Date.parse('2026-01-01T04:00:00Z'));
	const skipped = harness(
		{ ...publish, publishMode: 'scheduled', scheduledAt: '2026-03-08T02:30:00' },
		[],
		{ timeZone: 'America/Los_Angeles' },
	);
	await assert.rejects(
		skipped.run,
		/does not exist in the workflow time zone \(America\/Los_Angeles\)/,
	);
	assert.equal(skipped.requests.length, 0);
	const past = harness(
		{ ...publish, publishMode: 'scheduled', scheduledAt: '2026-01-01T10:00:00' },
		[],
		{ timeZone: 'Asia/Shanghai' },
	);
	await assert.rejects(past.run, /must be in the future/);
	assert.equal(past.requests.length, 0);
});

test('draft includes first comment and explicit YouTube options, leaving unset choices out', async () => {
	const targets = ['x1', 'yt'];
	for (const [settings, overrides] of [
		[
			{ title: 'YouTube title', paidPromotion: 'yes', notifySubscribers: 'no' },
			{ yt: { title: 'YouTube title', paidPromotion: true, notifySubscribers: false } },
		],
		[{ title: '', paidPromotion: '', notifySubscribers: '' }, undefined],
	]) {
		const { run, requests } = harness(
			{
				...draft,
				platformTargets: targets,
				additionalFields: { firstComment: 'First reply' },
				youtubeSettings: { accounts: [{ accountId: 'yt', ...settings }] },
			},
			[{ postId: 'p' }],
		);
		await run();
		assert.deepEqual(requests[0].body, {
			contentText: draft.contentText,
			platformTargets: targets,
			firstComment: 'First reply',
			...(overrides && { accountOverrides: overrides }),
		});
	}
});

test('publish has mutually exclusive immediate, scheduled and queue modes', async () => {
	const future = new Date(Date.now() + 86_400_000).toISOString();
	for (const [mode, body] of [
		['now', { queue: false }],
		['scheduled', { scheduledAt: future, queue: false }],
		['queue', { queue: true }],
	]) {
		const { run, requests } = harness({ ...publish, publishMode: mode, scheduledAt: future }, [
			{ status: 'accepted' },
		]);
		await run();
		expectRequest(requests[0], 'POST', '/posts/ready/publish', { body });
	}
});

test('publish blocks n8n Retry On Fail before any publish request', async () => {
	const { run, requests } = harness(publish, [], { node: { retryOnFail: true } });
	await assert.rejects(run, /Disable Retry On Fail/);
	assert.equal(requests.length, 0);
});

function serviceError(status, error) {
	return { statusCode: status, body: { error } };
}

test('publish timeout and 5xx make a single request and direct the user to Get', async () => {
	const timeout = Object.assign(new Error('Raw timeout'), { code: 'ETIMEDOUT' });
	for (const transportError of [
		timeout,
		serviceError(503, { code: 'BACKEND_DOWN', message: 'Unavailable' }),
	]) {
		const { run, requests } = harness(publish, [transportError]);
		await assert.rejects(
			run,
			(error) => error instanceof NodeApiError && /Post → Get/.test(error.message),
		);
		assert.equal(requests.length, 1);
	}
});

test('publish handles a 401 response without invoking the helper again', async () => {
	const { run, requests } = harness(publish, [
		serviceError(401, { code: 'API_KEY_INVALID', message: 'The API key is invalid.' }),
	]);
	await assert.rejects(run, { message: 'The API key is invalid.' });
	assert.equal(requests.length, 1);
});

test('wrapped n8n request errors preserve structured API details', async () => {
	const raw = Object.assign(new Error('Raw HTTP client error'), {
		response: {
			status: 400,
			data: {
				error: {
					code: 'POST_VALIDATION_FAILED',
					message: 'Check your input.',
					details: { issues: [{ path: ['platformTargets'], message: 'Select a target' }] },
				},
			},
		},
		config: { headers: { Authorization: 'Bearer ' + fakeKey } },
	});
	const { context } = harness(draft);
	const wrapped = new NodeApiError(context.getNode(), raw, { httpCode: '400' });
	const { run } = harness(draft, [wrapped]);
	await assert.rejects(run, (error) => {
		assert.equal(error.message, 'Check your input.');
		assert.match(error.description, /platformTargets: Select a target/);
		assert.ok(!JSON.stringify(error).includes(fakeKey));
		return true;
	});
});

test('post get includes summary and wait up to 25 seconds and rejects values above 25', async () => {
	const params = { resource: 'post', operation: 'get', postId: 'ready', wait: 25, summary: true };
	const { run, requests } = harness(params, [{ id: 'ready', status: 'published' }]);
	const [[result]] = await run();
	expectRequest(requests[0], 'GET', '/posts/ready', { qs: { wait: 25, summary: true } });
	assert.equal(result.json.status, 'published');
	const tooLong = harness({ ...params, wait: 26 });
	await assert.rejects(tooLong.run, /0 to 25 seconds/);
	assert.equal(tooLong.requests.length, 0);
});

test('post list sends limit, page and filters and stops after one page with Return All off', async () => {
	const filters = { accountId: 'yt', platform: 'youtube', status: 'scheduled,queued' };
	const { run, requests } = harness({ resource: 'post', operation: 'getMany', limit: 1, filters }, [
		{ total: 2, posts: [{ id: 'p1' }] },
	]);
	const [output] = await run();
	expectRequest(requests[0], 'GET', '/posts', { qs: { ...filters, page: 1, limit: 1 } });
	assert.deepEqual(output, [{ json: { id: 'p1' }, pairedItem: { item: 0 } }]);
});

test('post list paginates when Return All is enabled', async () => {
	const page = Array.from({ length: 50 }, (_, i) => ({ id: `p${i}` }));
	const { run, requests } = harness({ resource: 'post', operation: 'getMany', returnAll: true }, [
		{ total: 51, posts: page },
		{ total: 51, posts: [{ id: 'p50' }] },
	]);
	const [output] = await run();
	expectRequest(requests[0], 'GET', '/posts', { qs: { page: 1, limit: 50 } });
	expectRequest(requests[1], 'GET', '/posts', { qs: { page: 2, limit: 50 } });
	assert.equal(output.length, 51);
});

test('cancelling a schedule sends a POST with the original post ID', async () => {
	const { run, requests } = harness(
		{ resource: 'post', operation: 'cancelSchedule', postId: 'ready' },
		[{ status: 'cancelled' }],
	);
	const [[result]] = await run();
	expectRequest(requests[0], 'POST', '/posts/ready/cancel');
	assert.equal(result.json.status, 'cancelled');
});

test('errors preserve English details and validation paths without leaking credentials and support Continue On Fail', async () => {
	const error = serviceError(400, {
		code: 'POST_VALIDATION_FAILED',
		message: 'Invalid payload',
		userMessage: { en: 'Check the publishing settings.' },
		hint: `Review the target. ${fakeKey}`,
		details: {
			issues: [{ path: ['accountOverrides', 'tt', 'allowComment'], message: 'Expected a boolean' }],
		},
		fixUrl: `https://app.xingyuzhitong.com/posts/example?redact=${fakeKey}`,
	});
	const stopped = harness(draft, [error]);
	await assert.rejects(stopped.run, (failure) => {
		assert.ok(failure instanceof NodeApiError);
		assert.equal(failure.message, 'Check the publishing settings.');
		assert.match(failure.description, /accountOverrides\.tt\.allowComment: Expected a boolean/);
		assert.match(failure.description, /POST_VALIDATION_FAILED/);
		assert.match(failure.description, /Review the target/);
		assert.match(failure.description, /https:\/\/app\.xingyuzhitong\.com/);
		assert.ok(!JSON.stringify(failure).includes(fakeKey));
		return true;
	});
	const continued = harness([draft, draft], [error, { postId: 'valid' }], { continueOnFail: true });
	const [results] = await continued.run();
	assert.match(results[0].json.error, /allowComment/);
	assert.ok(!results[0].json.error.includes(fakeKey));
	assert.deepEqual(
		results.map(({ pairedItem }) => pairedItem.item),
		[0, 1],
	);
	assert.equal(results[1].json.postId, 'valid');
});

test('Check and Publish surface one line per account with missing fields and privacy options', async () => {
	const response = serviceError(400, {
		code: 'AGENT_PUBLISH_SETTINGS_REQUIRED',
		message: 'AGENT_PUBLISH_SETTINGS_REQUIRED',
		hint: 'Choose the missing settings.',
		details: {
			targets: [
				{
					accountId: 'tt',
					accountName: '@example',
					platform: 'tiktok',
					missing: ['privacyLevel', { field: 'allowComment', allowed: [true, false] }],
					creator: { privacyLevels: ['PUBLIC_TO_EVERYONE', 'SELF_ONLY'] },
				},
				{
					accountId: 'yt',
					platform: 'youtube',
					missing: { madeForKids: [true, false], paidPromotion: [true, false] },
				},
			],
		},
	});
	for (const operation of ['check', 'publish']) {
		const { run, requests } = harness({ ...publish, operation }, [response]);
		await assert.rejects(run, (error) => {
			assert.ok(error instanceof NodeApiError);
			assert.equal(error.message, 'Choose the missing settings.');
			assert.deepEqual(error.description.split('\n'), [
				'AGENT_PUBLISH_SETTINGS_REQUIRED',
				'TikTok @example: missing privacyLevel, allowComment. Allowed privacy levels: PUBLIC_TO_EVERYONE, SELF_ONLY.',
				'YouTube yt: missing madeForKids, paidPromotion.',
			]);
			return true;
		});
		expectRequest(requests[0], 'POST', '/posts/ready/publish', {
			body: operation === 'check' ? { dryRun: true } : { queue: false },
		});
	}
});

test('validation errors use the hint or a generic title when the API message repeats its code', async () => {
	const code = 'POST_VALIDATION_FAILED';
	for (const [hint, expected] of [
		['Review your draft fields.', 'Review your draft fields.'],
		[undefined, 'The Content Distributor request failed.'],
	]) {
		const response = serviceError(400, {
			code,
			message: code,
			hint,
			details: { issues: [{ path: ['title'], message: 'Too long' }] },
		});
		const { run } = harness(draft, [response]);
		await assert.rejects(run, (error) => {
			assert.equal(error.message, expected);
			assert.equal(error.description, 'POST_VALIDATION_FAILED\ntitle: Too long');
			return true;
		});
	}
});

test('workflow example requires preflight and explicit form approval before Publish', () => {
	const workflow = require('../examples/review-and-publish.json');
	const pkg = require('../package.json');
	const byName = Object.fromEntries(workflow.nodes.map((entry) => [entry.name, entry]));
	assert.equal(workflow.active, false);
	assert.deepEqual(workflow.connections['All Targets Ready?'].main[1], []);
	assert.deepEqual(workflow.connections['Approved?'].main, [
		[{ node: 'Publish', type: 'main', index: 0 }],
		[],
	]);
	const incomingToPublish = Object.entries(workflow.connections).filter(([, routes]) =>
		routes.main.flat().some(({ node: destination }) => destination === 'Publish'),
	);
	assert.deepEqual(
		incomingToPublish.map(([name]) => name),
		['Approved?'],
	);
	assert.equal(workflow.connections['Human Approval'].main[0][0].node, 'Approved?');
	assert.equal(byName['Human Approval'].parameters.resume, 'form');
	assert.equal(byName['Human Approval'].parameters.incomingAuthentication, 'basicAuth');
	assert.equal(byName['Approved?'].parameters.conditions.conditions[0].rightValue, 'Approve');
	for (const name of ['Create Draft', 'Check', 'Publish', 'Get Result']) {
		assert.equal(byName[name].type, pkg.name + '.contentDistributor');
		assert.equal(byName[name].credentials, undefined);
	}
	assert.equal(byName.Publish.retryOnFail, false);
});
