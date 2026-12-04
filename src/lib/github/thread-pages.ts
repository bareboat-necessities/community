import type { PageInfo, Reply } from './types';

export interface ThreadPage<Node extends Reply> {
	nodes: Node[];
	totalCount: number;
	pageInfo: PageInfo;
}

/** Preserve already displayed rows and put new pages before later local posts. */
export function mergeThreadRows<Node extends Reply>(current: readonly Node[], incoming: readonly Node[]): Node[] {
	const nodes = new Map(current.map((node) => [node.id, node]));
	for (const node of incoming) {
		if (!nodes.has(node.id)) nodes.set(node.id, node);
	}
	return [...nodes.values()].sort((left, right) => left.createdAt.localeCompare(right.createdAt));
}

export function appendThreadPage<Node extends Reply>(
	current: Pick<ThreadPage<Node>, 'nodes' | 'totalCount'>,
	page: ThreadPage<Node>
): ThreadPage<Node> {
	const nodes = mergeThreadRows(current.nodes, page.nodes);
	// The current count already reflects local posting and moderation changes.
	return { nodes, totalCount: Math.max(current.totalCount, nodes.length), pageInfo: page.pageInfo };
}
