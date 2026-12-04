# Architecture

Discussion Kit is a client-side SvelteKit application. GitHub holds discussion content and permissions. A static host serves the built forum, and the browser reads and writes live discussion data through GitHub's GraphQL API.

```mermaid
flowchart LR
    Site["Static site"] --> Browser["Browser"]
    Browser --> GitHub["GitHub Discussions API"]
    Browser --> Archive["Public archive branch"]
    Browser --> Proxy["Optional OAuth proxy"]
```

The deployment repository holds the site code and Pages workflow. The Discussions repository holds the content and, if enabled, its public archive. The two roles can point to the same repository or different repositories. [Project setup](../README.md)

## Core pieces

- The static build includes a `404.html` fallback for client-side routes on GitHub Pages. Topic, section, discussion, and profile links use the configured base path. [Route components](../src/routes/)
- The API client scopes reads and writes to the configured Discussions repository. GitHub supplies rendered discussion and comment HTML, and enforces posting, editing, and moderation permissions. [API client](../src/lib/github/api.ts)
- Visitors authenticate with their own GitHub account. The browser keeps the resulting token in tab session storage. The optional proxy handles the sign-in exchange and can also accept authenticated uploads. [Sign-in and attachments](../oauth-proxy/README.md)
- Browser caching displays recent data while a request refreshes it. Cached API results are scoped to the Discussions repository and signed-in account. [Cache](../src/lib/cache.ts)
- The optional archive workflow generates a read-only snapshot for visitors who are signed out. Signed-in visitors use the live API and can post according to their GitHub permissions. [Archive setup](archive.md)
