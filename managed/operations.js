import { queryGitHub } from './github.js';

export class ForumOperationError extends Error {
	/** @param {string} message @param {number} [status] */
	constructor(message, status = 400) {
		super(message);
		this.status = status;
	}
}

/** @typedef {{ owner: string, repo: string, nodeId: string }} Forum */
/** @typedef {Record<string, unknown>} Fields */
/** @typedef {(value: unknown) => boolean} Validator */

const denial = 'The requested item is outside this forum.';
const standardHeaders = {
	Accept: 'application/vnd.github+json',
	'Content-Type': 'application/json',
	'User-Agent': 'Discussion-Kit',
	'X-GitHub-Api-Version': '2026-03-10'
};

/** @param {unknown} value @returns {Fields|null} */
function fields(value) {
	return value !== null && typeof value === 'object' && !Array.isArray(value) ? /** @type {Fields} */ (value) : null;
}

/** @param {unknown} value @param {number} max */
const text = (value, max) => typeof value === 'string' && value.length > 0 && value.length <= max;
/** @type {Validator} */
const identifier = (value) => typeof value === 'string' && /^[a-zA-Z0-9_+:=/-]{1,256}$/.test(value);
/** @type {Validator} */
const login = (value) => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}$/.test(value);
/** @type {Validator} */
const integer = (value) => typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= 2147483647;
/** @type {Validator} */
const content = (value) => typeof value === 'string' && /^(THUMBS_UP|THUMBS_DOWN|LAUGH|HOORAY|CONFUSED|HEART|ROCKET|EYES)$/.test(value);
/** @type {Validator} */
const bodyText = (value) => text(value, 65_536);
/** @type {Validator} */
const title = (value) => text(value, 256);

const mutationInputs = {
	createDiscussion: { required: { repositoryId: identifier, categoryId: identifier, title, body: bodyText } },
	updateDiscussion: { required: { discussionId: identifier }, optional: { categoryId: identifier, title, body: bodyText } },
	deleteDiscussion: { required: { id: identifier } },
	deleteDiscussionComment: { required: { id: identifier } },
	addDiscussionComment: { required: { discussionId: identifier, body: bodyText }, optional: { replyToId: identifier } },
	addReaction: { required: { subjectId: identifier, content } },
	removeReaction: { required: { subjectId: identifier, content } },
	addUpvote: { required: { subjectId: identifier } },
	removeUpvote: { required: { subjectId: identifier } }
};

/** @type {Record<string, Validator>} */
const validators = {
	after: (value) => text(value, 1024),
	categoryId: identifier,
	content,
	first: (value) => integer(value) && Number(value) <= 100,
	id: identifier,
	login,
	number: integer,
	owner: login,
	q: (value) => text(value, 512),
	repo: (value) => typeof value === 'string' && /^[a-zA-Z0-9_.-]{1,100}$/.test(value),
	repositoryId: identifier
};

/** @param {Fields} input @param {Record<string, Validator>} required @param {Record<string, Validator>} [optional] */
function validateFields(input, required, optional = {}) {
	for (const [key, check] of Object.entries(required)) {
		if (!Object.hasOwn(input, key) || !check(input[key])) throw new ForumOperationError(`Invalid ${key}.`);
	}
	for (const [key, value] of Object.entries(input)) {
		if (Object.hasOwn(required, key)) continue;
		if (!Object.hasOwn(optional, key) || !optional[key](value)) throw new ForumOperationError(`Invalid ${key}.`);
	}
}

/** @param {string} query @param {Fields} variables */
function validateVariables(query, variables) {
	const signature = /^(query|mutation)\s*\(([^)]+)\)\s*\{\s*(\w+)/s.exec(query);
	if (!signature) throw new ForumOperationError('This forum operation is unavailable.', 500);
	const [, kind, argumentsText, operation] = signature;
	if (kind === 'mutation') {
		const input = fields(variables.input);
		if (!input || Object.keys(variables).length !== 1) throw new ForumOperationError('Invalid input.');
		if (!Object.hasOwn(mutationInputs, operation)) throw new ForumOperationError('This forum operation is unavailable.', 500);
		const schema = /** @type {{ required: Record<string, Validator>, optional?: Record<string, Validator> }} */ (
			mutationInputs[/** @type {keyof typeof mutationInputs} */ (operation)]
		);
		validateFields(input, schema.required, schema.optional);
		return { mutation: operation, input };
	}
	/** @type {Record<string, Validator>} */
	const required = {};
	/** @type {Record<string, Validator>} */
	const optional = {};
	for (const argument of argumentsText.split(',')) {
		const variable = /^\s*\$(\w+):\s*\w+(!?)\s*$/.exec(argument);
		if (!variable || !Object.hasOwn(validators, variable[1])) {
			throw new ForumOperationError('This forum operation is unavailable.', 500);
		}
		const [, key, nonNull] = variable;
		const check = validators[key];
		if (nonNull) required[key] = check;
		else optional[key] = (value) => value === null || check(value);
	}
	validateFields(variables, required, optional);
	return { mutation: null, input: variables };
}

/** @param {unknown} actual @param {string} expected */
const sameName = (actual, expected) => typeof actual === 'string' && actual.toLowerCase() === expected.toLowerCase();

const nodeProof = `query ($ids: [ID!]!) {
	viewer { login }
	nodes(ids: $ids) {
		id __typename
		... on Discussion {
			author { login }
			repository { id nameWithOwner isPrivate viewerPermission }
		}
		... on DiscussionComment {
			discussion { id repository { id nameWithOwner isPrivate } }
		}
	}
}`;

/** @typedef {{ id: string, type?: 'Discussion'|'DiscussionComment' }} NodeCheck */

/** @param {string} token @param {Forum} forum @param {NodeCheck[]} checks @param {boolean} whoReacted */
async function verifyNodes(token, forum, checks, whoReacted) {
	const proof = await queryGitHub(token, nodeProof, { ids: checks.map(({ id }) => id) });
	const nodes = proof.data?.nodes;
	if (proof.errors?.length || !Array.isArray(nodes) || nodes.length !== checks.length) throw new ForumOperationError(denial, 403);
	const viewer = fields(proof.data?.viewer);
	const discussions = nodes.map((raw, index) => {
		const node = fields(raw);
		const expected = checks[index];
		if (!node || node.id !== expected.id || (expected.type && node.__typename !== expected.type)) {
			throw new ForumOperationError(denial, 403);
		}
		const discussion = node.__typename === 'Discussion' ? node
			: node.__typename === 'DiscussionComment' ? fields(node.discussion) : null;
		const repository = fields(discussion?.repository);
		if (!repository || repository.id !== forum.nodeId || repository.isPrivate !== false ||
			!sameName(repository.nameWithOwner, `${forum.owner}/${forum.repo}`)) {
			throw new ForumOperationError(denial, 403);
		}
		if (whoReacted && repository.viewerPermission !== 'ADMIN' &&
			!(typeof viewer?.login === 'string' && sameName(fields(discussion?.author)?.login, viewer.login))) {
			throw new ForumOperationError('Only the post author or a repository administrator can view these reactions.', 403);
		}
		return discussion?.id;
	});
	if (discussions.some((discussion) => discussion !== discussions[0])) throw new ForumOperationError(denial, 403);
}

/** @param {string} token @param {Forum} forum @param {unknown} categoryId */
async function verifyCategory(token, forum, categoryId) {
	const { data, errors } = await queryGitHub(token, `query ($owner: String!, $repo: String!) {
		repository(owner: $owner, name: $repo) { id isPrivate discussionCategories(first: 25) { nodes { id } } }
	}`, { owner: forum.owner, repo: forum.repo });
	const repository = fields(data?.repository);
	const categories = fields(repository?.discussionCategories)?.nodes;
	if (errors?.length || repository?.id !== forum.nodeId || repository.isPrivate !== false ||
		!Array.isArray(categories) || !categories.some((category) => fields(category)?.id === categoryId)) {
		throw new ForumOperationError(denial, 403);
	}
}

/** @param {string} query @param {string|null} mutation @param {Fields} input @returns {NodeCheck[]} */
function nodeChecks(query, mutation, input) {
	if (typeof input.discussionId === 'string') {
		const target = { id: input.discussionId, type: /** @type {const} */ ('Discussion') };
		if (typeof input.replyToId !== 'string') return [target];
		return [target, { id: input.replyToId, type: 'DiscussionComment' }];
	}
	if (typeof input.subjectId === 'string') return [{ id: input.subjectId }];
	if (typeof input.id !== 'string') return [];
	if (mutation === 'deleteDiscussionComment' || /\.\.\. on DiscussionComment\b/.test(query)) {
		return [{ id: input.id, type: 'DiscussionComment' }];
	}
	return [{ id: input.id, type: 'Discussion' }];
}

const profileReadme = /\brepository\(name:\s*\$login\)\s*\{\s*object\(expression:\s*"HEAD:README\.md"\)\s*\{\s*\.\.\.\s*on\s+Blob\s*\{\s*text\s*\}\s*\}\s*\}/;

/** @param {unknown} page @param {string} repository @param {string} [profileLogin] */
function filterDiscussions(page, repository, profileLogin) {
	const connection = fields(page);
	if (!connection || !Array.isArray(connection.nodes)) return;
	const original = connection.nodes;
	const nodes = original.filter((item) => {
		const node = fields(item);
		const discussion = fields(node?.discussion) ?? node;
		return sameName(fields(discussion?.repository)?.nameWithOwner, repository) &&
			(!profileLogin || sameName(fields(node?.author)?.login, profileLogin));
	});
	connection.nodes = nodes;
	if (nodes.length === original.length) return;
	if (Object.hasOwn(connection, 'totalCount')) connection.totalCount = nodes.length;
	if (Object.hasOwn(connection, 'discussionCount')) connection.discussionCount = nodes.length;
}

/**
 * The browser supplies an exact known document and its input values. The worker
 * only forwards approved queries, using the signed-in visitor's user token.
 * The caller has checked the forum's immutable repository ID and visibility.
 * @param {{ token: string, forum: Forum, body: unknown, operations: ReadonlySet<string>|readonly string[] }} options
 */
export async function executeForumOperation({ token, forum, body, operations }) {
	const request = fields(body);
	const query = typeof request?.query === 'string' ? request.query.trim() : '';
	const approved = 'has' in operations ? operations.has(query) : operations.includes(query);
	if (!approved) throw new ForumOperationError('This forum operation is not allowed.', 403);
	const variables = fields(request?.variables);
	if (!variables) throw new ForumOperationError('Invalid forum request.');
	const { mutation, input } = validateVariables(query, variables);
	if (Object.hasOwn(input, 'repositoryId') && input.repositoryId !== forum.nodeId) throw new ForumOperationError(denial, 403);
	if (Object.hasOwn(input, 'owner') && (!sameName(input.owner, forum.owner) || !sameName(input.repo, forum.repo))) {
		throw new ForumOperationError(denial, 403);
	}
	const canonical = `${forum.owner}/${forum.repo}`;
	const discussionSearch = typeof input.q === 'string' && /\btype:\s*DISCUSSION\b/.test(query);
	if (typeof input.q === 'string') {
		if (discussionSearch) {
			const prefix = `repo:${canonical} `;
			const term = input.q.slice(prefix.length).trim();
			if (!sameName(input.q.slice(0, prefix.length), prefix) || !term ||
				/(?<![a-z0-9])(?:repo|org|user)\s*:/i.test(term) || /\bOR\b/.test(term)) {
				throw new ForumOperationError('Search inside this forum only.', 403);
			}
		} else if (!/^[a-z0-9][a-z0-9-]{1,38} in:login type:user$/i.test(input.q)) {
			throw new ForumOperationError('Invalid user search.');
		}
	}
	const checks = nodeChecks(query, mutation, input);
	if (checks.length) await verifyNodes(token, forum, checks, !mutation && Object.hasOwn(input, 'content'));
	if (input.categoryId) await verifyCategory(token, forum, input.categoryId);
	const response = await queryGitHub(token, query.replace(profileReadme, ''), variables);
	if (discussionSearch) filterDiscussions(response.data?.search, canonical);
	const user = fields(response.data?.user);
	if (user && typeof input.login === 'string') {
		filterDiscussions(user.repositoryDiscussions, canonical, input.login);
		filterDiscussions(user.repositoryDiscussionComments, canonical, input.login);
	}
	return response;
}

/** @param {{ token: string, forum: Forum, body: unknown }} options */
export async function executeForumMarkdown({ token, forum, body }) {
	const request = fields(body);
	if (!bodyText(request?.text) || (request?.mode !== 'gfm' && request?.mode !== 'markdown')) {
		throw new ForumOperationError('Invalid Markdown preview.');
	}
	let response;
	try {
		response = await fetch('https://api.github.com/markdown', {
			method: 'POST',
			redirect: 'error',
			headers: { ...standardHeaders, Authorization: `Bearer ${token}` },
			body: JSON.stringify({ text: request.text, mode: request.mode, context: `${forum.owner}/${forum.repo}` })
		});
	} catch {
		throw new ForumOperationError('GitHub could not render this preview.', 502);
	}
	if (!response.ok) throw new ForumOperationError('GitHub could not render this preview.', response.status);
	return response.text();
}
