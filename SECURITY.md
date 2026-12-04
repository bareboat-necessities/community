# Security policy

## Reporting a vulnerability

Report vulnerabilities privately to the maintainers of the repository that deploys the affected forum. Use **Report a vulnerability** on the repository's **Advisories** page if available, or use the maintainers' published private contact. Include the deployment URL, affected version or commit, the behavior you observed, and its impact. Keep tokens, client secrets, and user data out of the report. [GitHub private vulnerability reporting](https://docs.github.com/en/code-security/how-tos/report-and-fix-vulnerabilities/report-privately)

## Security model

- GitHub enforces repository permissions for creating, changing, and moderating discussions. Signing in grants the forum the permissions of the authenticated GitHub account and token.
- The browser keeps the signed-in token in tab session storage. It uses the token for authenticated GitHub API requests and, if uploads are configured, sends it to the configured attachment endpoint for verification.
- The OAuth proxy holds the GitHub App client secret. The client ID and endpoint URLs are included in the public site build. [OAuth configuration](oauth-proxy/README.md)
- The optional archive publishes discussion snapshots from a public source repository. Uploaded attachments served by the optional proxy are public. [Archive configuration](docs/archive.md)

Report vulnerabilities in GitHub's own services through [GitHub's Bug Bounty](https://bounty.github.com/).
