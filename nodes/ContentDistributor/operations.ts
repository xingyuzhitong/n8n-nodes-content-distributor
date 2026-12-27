import { createHash } from 'node:crypto';

import { type IDataObject, type IExecuteFunctions, NodeOperationError } from 'n8n-workflow';

import { asObject, isUsable, request, uploadFile } from './api';
import { apiOrigin, maxUploadBytes } from './constants';

export class InvalidInput extends Error {}

export function draftKey(executionId: string, nodeId: string, itemIndex: number): string {
	return `n8n_${createHash('sha256')
		.update(JSON.stringify([executionId, nodeId, itemIndex]))
		.digest('hex')}`;
}

function requiredText(value: unknown, field: string): string {
	if (typeof value !== 'string' || !value.trim()) throw new InvalidInput(`${field} is required.`);
	return value;
}

function strings(value: unknown, field: string): string[] {
	if (value === undefined || value === '') return [];
	const values: unknown[] =
		typeof value === 'string' ? value.split(',') : Array.isArray(value) ? value : [value];
	return values.map((entry) => requiredText(entry, field).trim());
}

function rows(value: unknown): IDataObject[] {
	return Array.isArray(value) ? value.map(asObject) : [];
}

const booleanSettings = [
	'allowComment',
	'allowDuet',
	'allowStitch',
	'autoAddMusic',
	'brandContent',
	'brandOrganic',
	'commercialContent',
	'musicUsageConfirmed',
	'madeForKids',
	'paidPromotion',
	'notifySubscribers',
];

function accountOverrides(platformTargets: string[], groups: unknown[]): IDataObject {
	const overrides: IDataObject = {};
	const seen = new Set<string>();
	for (const group of groups) {
		for (const { accountId, ...settings } of rows(asObject(group).accounts)) {
			const id = requiredText(accountId, 'Account ID');
			if (!platformTargets.includes(id))
				throw new InvalidInput(
					'Each account with publishing settings must be selected in Target Accounts.',
				);
			if (seen.has(id))
				throw new InvalidInput('Add only one publishing settings group per account.');
			seen.add(id);

			const values: IDataObject = {};
			for (const [name, value] of Object.entries(settings)) {
				if (value === '' || value === null || value === undefined) continue;
				if (booleanSettings.includes(name)) {
					if (typeof value === 'boolean') values[name] = value;
					else if (value === 'yes' || value === 'no') values[name] = value === 'yes';
					else throw new InvalidInput(`Provide an explicit Yes, No or boolean value for ${name}.`);
				} else if (name === 'photoCoverIndex') {
					if (
						(typeof value !== 'string' && typeof value !== 'number') ||
						!/^\d+$/.test(String(value)) ||
						!Number.isSafeInteger(Number(value))
					) {
						throw new InvalidInput('Photo Cover Index must be a nonnegative integer.');
					}
					values[name] = Number(value);
				} else if (['privacyLevel', 'tiktokDelivery', 'title'].includes(name)) {
					values[name] = requiredText(value, name);
				}
			}
			if (Object.keys(values).length) {
				// Define the ID as data even when it matches a JavaScript object property name.
				Object.defineProperty(overrides, id, { value: values, enumerable: true });
			}
		}
	}
	return overrides;
}

async function createDraft(context: IExecuteFunctions, itemIndex: number) {
	const parameter = (name: string, fallback?: IDataObject | string[]) =>
		context.getNodeParameter(name, itemIndex, fallback);
	const contentText = requiredText(parameter('contentText'), 'Content');
	const platformTargets = strings(parameter('platformTargets', []), 'Target Accounts');
	if (!platformTargets.length) throw new InvalidInput('Select at least one target account.');

	const fields = asObject(parameter('additionalFields', {}));
	const body: IDataObject = { contentText, platformTargets };
	for (const name of ['description', 'firstComment', 'title']) {
		if (typeof fields[name] === 'string' && fields[name]) body[name] = fields[name];
	}
	for (const name of ['mediaIds', 'hashtags']) {
		const values = strings(fields[name], name);
		if (values.length) body[name] = values;
	}
	const overrides = accountOverrides(platformTargets, [
		parameter('tiktokSettings', {}),
		parameter('youtubeSettings', {}),
	]);
	if (Object.keys(overrides).length) body.accountOverrides = overrides;
	const key =
		fields.idempotencyKey || draftKey(context.getExecutionId(), context.getNode().id, itemIndex);
	if (typeof key !== 'string' || !/^[A-Za-z0-9_-]{16,128}$/.test(key)) {
		throw new InvalidInput(
			'Idempotency Key must contain 16 to 128 letters, digits, underscores or hyphens.',
		);
	}
	return request(context, 'POST', '/drafts', {
		body,
		headers: { 'Idempotency-Key': key },
		itemIndex,
	});
}

function assertUploadSize(size: number) {
	if (size > maxUploadBytes) {
		throw new InvalidInput(
			'Upload supports files up to 100 MB. Use Media → Import From URL for larger files.',
		);
	}
}

async function upload(context: IExecuteFunctions, itemIndex: number) {
	const name = requiredText(
		context.getNodeParameter('binaryPropertyName', itemIndex),
		'Input Binary Field',
	);
	let binary;
	let buffer: Buffer;
	try {
		binary = context.helpers.assertBinaryData(itemIndex, name);
		if (binary.id) {
			const metadata = await context.helpers.getBinaryMetadata(binary.id);
			assertUploadSize(metadata.fileSize);
		}
		buffer = await context.helpers.getBinaryDataBuffer(itemIndex, name);
	} catch (cause) {
		const message =
			cause instanceof InvalidInput
				? cause.message
				: 'The input binary field could not be read. Check that the incoming item contains the selected binary field.';
		throw new NodeOperationError(context.getNode(), message, { itemIndex });
	}
	const size = buffer.length;
	assertUploadSize(size);
	if (size === 0) throw new InvalidInput('The input file is empty.');
	const mime = binary.mimeType;
	const extensions: Record<string, string> = {
		'video/mp4': 'mp4',
		'video/quicktime': 'mov',
		'image/jpeg': 'jpg',
		'image/png': 'png',
	};
	const extension = extensions[mime];
	if (!Object.prototype.hasOwnProperty.call(extensions, mime))
		throw new InvalidInput('Select an MP4, MOV, JPEG or PNG file.');
	const filename = binary.fileName || `upload.${extension}`;
	const ticket = await request(context, 'POST', '/media/upload-ticket', {
		body: { filename, mime, size },
		itemIndex,
	});
	const url = httpsUrl(ticket.uploadUrl, 'Upload URL');
	if (url.origin !== apiOrigin || !url.pathname.startsWith('/api/agent/v1/upload/')) {
		throw new InvalidInput('The service returned an unexpected upload URL.');
	}
	url.searchParams.set('lang', 'en');
	const result = await uploadFile(context, url.toString(), buffer, mime, itemIndex);
	const mediaId = asObject(result.media).id ?? result.mediaId;
	if (typeof mediaId !== 'string' || !mediaId)
		throw new InvalidInput('The upload response did not include a media ID.');
	return { ...result, mediaId };
}

function invalidUrl(field: string): never {
	throw new InvalidInput(`${field} must be a valid HTTPS URL.`);
}

function httpsUrl(value: unknown, field: string): URL {
	const text = requiredText(value, field);
	let url: URL;
	try {
		url = new URL(text);
	} catch {
		return invalidUrl(field);
	}
	if (url.protocol !== 'https:' || url.username || url.password) {
		throw new InvalidInput(`${field} must be an HTTPS URL without embedded credentials.`);
	}
	return url;
}

async function getPosts(context: IExecuteFunctions, itemIndex: number): Promise<IDataObject[]> {
	const returnAll = context.getNodeParameter('returnAll', itemIndex, false) === true;
	const limit = returnAll ? 50 : Number(context.getNodeParameter('limit', itemIndex, 50));
	if (!Number.isInteger(limit) || limit < 1 || limit > 50)
		throw new InvalidInput('Limit must be an integer from 1 to 50.');
	const filters = asObject(context.getNodeParameter('filters', itemIndex, {}));
	const qs: IDataObject = { limit };
	for (const name of ['accountId', 'platform', 'status']) {
		const value = filters[name];
		if (typeof value === 'string' && value.trim()) qs[name] = value.trim();
	}

	const posts: IDataObject[] = [];
	for (let page = 1; ; page++) {
		const response = await request(context, 'GET', '/posts', { itemIndex, qs: { ...qs, page } });
		const batch = rows(response.posts);
		posts.push(...batch);
		if (
			!returnAll ||
			batch.length < limit ||
			(typeof response.total === 'number' && posts.length >= response.total)
		) {
			return posts;
		}
	}
}

function dateObjectToISO(value: unknown): unknown {
	if (Object.prototype.toString.call(value) === '[object Date]') {
		return Number.isFinite(Date.prototype.getTime.call(value))
			? Date.prototype.toISOString.call(value)
			: null;
	}
	if (value && typeof value === 'object' && 'toISO' in value && typeof value.toISO === 'function') {
		return value.toISO();
	}
	return value;
}

function zoneOffset(formatter: Intl.DateTimeFormat, timestamp: number): number {
	const name = formatter
		.formatToParts(timestamp)
		.find(({ type }) => type === 'timeZoneName')?.value;
	if (name === 'GMT') return 0;
	const offset = /^GMT([+-])(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(name ?? '');
	if (!offset) throw new InvalidInput('Could not determine the workflow time zone offset.');
	const [, sign, hours, minutes, seconds = '0'] = offset;
	return (
		(sign === '-' ? -1 : 1) * (Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds)) * 1000
	);
}

function workflowTimeToISO(wallTime: number, timeZone: string): string {
	const formatter = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' });
	// Test the offsets on both sides of a possible transition and keep only round trips.
	const day = 24 * 60 * 60 * 1000;
	const offsets = [wallTime - day, wallTime, wallTime + day].map((time) =>
		zoneOffset(formatter, time),
	);
	const candidates = offsets
		.map((offset) => wallTime - offset)
		.filter((time) => time + zoneOffset(formatter, time) === wallTime);
	if (!candidates.length) {
		throw new InvalidInput(
			`Scheduled At does not exist in the workflow time zone (${timeZone}) because the clocks move forward. Choose a different time.`,
		);
	}
	return new Date(Math.min(...candidates)).toISOString();
}

function scheduledDate(value: unknown, timeZone: string): string {
	const text = dateObjectToISO(value);
	const parts =
		typeof text === 'string'
			? /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})(?::(\d{2})(?:\.(\d+))?)?(Z|[+-]\d{2}:?\d{2})?$/i.exec(
					text,
				)
			: null;
	if (!parts || typeof text !== 'string')
		throw new InvalidInput('Enter a valid date and time for Scheduled At.');
	const [, minute, seconds = '00', fraction = '', offset] = parts;
	const wallISO = `${minute.toUpperCase()}:${seconds}.${fraction.padEnd(3, '0').slice(0, 3)}Z`;
	const wallTime = Date.parse(wallISO);
	if (!Number.isFinite(wallTime) || new Date(wallTime).toISOString() !== wallISO) {
		throw new InvalidInput('Enter a valid date and time for Scheduled At.');
	}
	const scheduledAt = offset ? text : workflowTimeToISO(wallTime, timeZone);
	const timestamp = Date.parse(scheduledAt);
	if (!Number.isFinite(timestamp))
		throw new InvalidInput('Enter a valid time zone offset for Scheduled At.');
	if (timestamp <= Date.now()) throw new InvalidInput('Scheduled At must be in the future.');
	return scheduledAt;
}

function publishBody(context: IExecuteFunctions, itemIndex: number): IDataObject {
	// A later item can fail after earlier items publish. Disable n8n retries for the entire node.
	if (context.getNode().retryOnFail) {
		throw new InvalidInput('Disable Retry On Fail in the node settings before using Publish.');
	}
	const mode = context.getNodeParameter('publishMode', itemIndex, 'now');
	if (mode === 'now') return { queue: false };
	if (mode === 'queue') return { queue: true };
	if (mode === 'scheduled') {
		const scheduledAt = scheduledDate(
			context.getNodeParameter('scheduledAt', itemIndex),
			context.getTimezone(),
		);
		return { scheduledAt, queue: false };
	}
	throw new InvalidInput('Choose Immediately, At a Specified Time or Add to Queue.');
}

export async function runOperation(
	context: IExecuteFunctions,
	itemIndex: number,
): Promise<IDataObject[]> {
	const resource = context.getNodeParameter('resource', itemIndex);
	const operation = context.getNodeParameter('operation', itemIndex);
	if (resource === 'account' && operation === 'getMany') {
		const result = await request(context, 'GET', '/accounts', { itemIndex });
		const accounts = rows(result.accounts);
		return context.getNodeParameter('onlyUsable', itemIndex, true)
			? accounts.filter(isUsable)
			: accounts;
	}
	if (resource === 'media') {
		if (operation === 'upload') return [await upload(context, itemIndex)];
		if (operation === 'importFromUrl') {
			const url = requiredText(context.getNodeParameter('url', itemIndex), 'URL').trim();
			httpsUrl(url, 'URL');
			return [await request(context, 'POST', '/media/import', { itemIndex, body: { url } })];
		}
	}
	if (resource === 'post') {
		if (operation === 'createDraft') return [await createDraft(context, itemIndex)];
		if (operation === 'getMany') return getPosts(context, itemIndex);

		const id = requiredText(context.getNodeParameter('postId', itemIndex), 'Post ID').trim();
		if (id === '.' || id === '..') throw new InvalidInput('Enter a valid Post ID.');
		const path = `/posts/${encodeURIComponent(id)}`;
		switch (operation) {
			case 'check': {
				const result = await request(context, 'POST', `${path}/publish`, {
					itemIndex,
					body: { dryRun: true },
				});
				const preflight = rows(result.preflight);
				return [
					{
						...result,
						allReady: preflight.length > 0 && preflight.every(({ status }) => status === 'ready'),
					},
				];
			}
			case 'publish':
				return [
					await request(context, 'POST', `${path}/publish`, {
						itemIndex,
						body: publishBody(context, itemIndex),
						publishing: true,
					}),
				];
			case 'get': {
				const wait = Number(context.getNodeParameter('wait', itemIndex, 0));
				if (!Number.isInteger(wait) || wait < 0 || wait > 25)
					throw new InvalidInput('Wait must be a whole number from 0 to 25 seconds.');
				const summary = context.getNodeParameter('summary', itemIndex, false) === true;
				return [await request(context, 'GET', path, { itemIndex, qs: { wait, summary } })];
			}
			case 'cancelSchedule':
				return [await request(context, 'POST', `${path}/cancel`, { itemIndex })];
		}
	}
	throw new InvalidInput('Select a supported resource and operation.');
}
