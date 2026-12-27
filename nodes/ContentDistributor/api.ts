import {
	type IDataObject,
	type IExecuteFunctions,
	type IHttpRequestOptions,
	type ILoadOptionsFunctions,
	type JsonObject,
	NodeApiError,
} from 'n8n-workflow';

import { apiBase, credentialName } from './constants';

type RequestContext = IExecuteFunctions | ILoadOptionsFunctions;

export function asObject(value: unknown): IDataObject {
	return value && typeof value === 'object' && !Array.isArray(value) ? (value as IDataObject) : {};
}

function parseBody(value: unknown): IDataObject {
	if (typeof value !== 'string') return asObject(value);
	try {
		return asObject(JSON.parse(value));
	} catch {
		return {};
	}
}

function redact(text: string, key: string): string {
	const safe = key ? text.split(key).join('[redacted]') : text;
	return safe
		.replace(/cdk_(?:live|test)_[-\w]+/gi, '[redacted]')
		.replace(/Bearer\s+[^\s,;"']+/gi, '[redacted]')
		.replace(/(\/api\/agent\/v1\/upload\/)[-\w.]+/gi, '$1[redacted]');
}

function issueText(issue: unknown): string {
	const { path, message } = asObject(issue);
	const field = Array.isArray(path) ? path.join('.') : typeof path === 'string' ? path : '';
	return [field, typeof message === 'string' ? message : ''].filter(Boolean).join(': ');
}

async function apiError(
	context: RequestContext,
	cause: unknown,
	itemIndex: number | undefined,
	publishing: boolean,
) {
	let key = '';
	try {
		const credentials = await context.getCredentials(credentialName, itemIndex);
		if (typeof credentials.apiKey === 'string') key = credentials.apiKey;
	} catch {
		// Credential resolution itself can fail; do not expose the transport error.
	}
	const failure = asObject(cause);
	const response = asObject(failure.response ?? asObject(failure.cause).response);
	const envelope = parseBody(
		response.data ??
			asObject(failure.context).data ??
			failure.body ??
			failure.error ??
			response.body,
	);
	const error = asObject(envelope.error ?? envelope);
	const status = Number(
		response.status ??
			response.statusCode ??
			failure.statusCode ??
			failure.httpCode ??
			error.statusCode,
	);
	const code = typeof error.code === 'string' ? error.code : '';
	const message = asObject(error.userMessage).en ?? error.message;
	const issues = asObject(error.details).issues;
	const uncertain =
		publishing && (!Number.isFinite(status) || status < 400 || status >= 500 || status === 408);
	const title = uncertain
		? 'The publish outcome is unknown. Use Post → Get with the same post ID before sending another publish request.'
		: typeof message === 'string' && message
			? message
			: 'The Content Distributor request failed.';
	const description = [
		code,
		uncertain && typeof message === 'string' ? message : '',
		typeof error.hint === 'string' ? error.hint : '',
		...(Array.isArray(issues) ? issues.map(issueText) : []),
		typeof error.fixUrl === 'string' ? `Review: ${error.fixUrl}` : '',
	]
		.filter(Boolean)
		.join('\n');
	return new NodeApiError(context.getNode(), {} as JsonObject, {
		itemIndex,
		message: redact(title, key),
		description: redact(description, key),
		httpCode: Number.isFinite(status) ? String(status) : undefined,
	});
}

export async function request(
	context: RequestContext,
	method: IHttpRequestOptions['method'],
	path: string,
	{
		body,
		headers,
		qs,
		itemIndex,
		publishing = false,
	}: {
		body?: IDataObject;
		headers?: Record<string, string>;
		qs?: IDataObject;
		itemIndex?: number;
		publishing?: boolean;
	} = {},
): Promise<IDataObject> {
	const options: IHttpRequestOptions = {
		method,
		url: `${apiBase}${path}`,
		qs: { ...qs, lang: 'en' },
		body,
		headers,
		json: true,
		// Read HTTP errors ourselves so credential handling cannot refresh and resend on a 401.
		returnFullResponse: true,
		ignoreHttpStatusErrors: true,
		timeout: 35_000,
		disableFollowRedirect: true,
	};
	let response: IDataObject;
	try {
		response = asObject(
			await context.helpers.httpRequestWithAuthentication.call(context, credentialName, options),
		);
	} catch (cause) {
		throw await apiError(context, cause, itemIndex, publishing);
	}
	const status = Number(response.statusCode);
	if (!Number.isInteger(status) || status < 200 || status >= 300) {
		throw await apiError(context, response, itemIndex, publishing);
	}
	return parseBody(response.body);
}

export async function uploadFile(
	context: IExecuteFunctions,
	url: string,
	buffer: Buffer,
	mime: string,
	itemIndex: number,
): Promise<IDataObject> {
	try {
		return parseBody(
			await context.helpers.httpRequest({
				method: 'PUT',
				url,
				headers: { 'Content-Type': mime, 'Content-Length': String(buffer.length) },
				body: buffer,
				timeout: 120_000,
				disableFollowRedirect: true,
			}),
		);
	} catch (cause) {
		throw await apiError(context, cause, itemIndex, false);
	}
}

export function isUsable(account: IDataObject): boolean {
	return (
		account.isEnabled === true &&
		account.isTokenValid === true &&
		account.needsReauthorization === false
	);
}
