export interface ManagedForum {
	owner: string;
	repo: string;
	basePath: string;
	sourceUrl: string;
}

// This data is rendered by the managed Worker before the static app starts.
// A conventional Pages build has no such element and uses its build profile.
const bootstrap = typeof document === 'undefined' ? null : document.getElementById('managed-forum');
export const managedForum = bootstrap ? JSON.parse(bootstrap.textContent ?? 'null') as ManagedForum : null;
