# Reputation

The forum can display reputation next to usernames and use it to limit which topics appear in the discussion composer. Reputation is off by default. Enable it in your forum config when your project publishes a ledger. [Configuration schema](../src/lib/config/schema.ts)

```ts
rep: {
	enabled: true,
	dataBranch: 'reputation-data',
	gains: { post: 5, comment: 2, answerAccepted: 15 },
	dailyCaps: { post: 25, comment: 10 },
	topics: { showcase: 50 }
}
```

## Publish a ledger

Run your own ledger producer in the Discussions repository. The archive template publishes discussion and comment snapshots. Reputation data has its own `rep.dataBranch` setting and requires a separate producer. [Public archive setup](archive.md)

| Path on `rep.dataBranch` | Contents |
| --- | --- |
| `profiles/index.json` | `version`, `updatedAt`, and a `users` map of lowercase GitHub logins to reputation totals. |
| `profiles/<login>/rep.json` | Optional profile details with `rep`, `updatedAt`, and a `breakdown` of post, comment, and accepted-answer counts. Use a lowercase login for the path. |

The reputation engine can calculate the ledger from dated activity records. It applies daily caps in chronological order, using UTC dates. The default award is 5 points for a discussion, 2 for a comment or reply, and 15 for an accepted answer. Accepted answers have no daily cap. [Reputation engine](../src/lib/rep/engine.ts)

## Topic rules

`rep.topics` maps a category slug to the minimum required reputation. The forum applies this rule in its composer once the ledger is available. Configured administrators and, by default, repository maintainers are exempt. Posting directly on GitHub remains subject to GitHub's permissions. Enforcing a reputation rule on GitHub itself requires a separate moderation integration.
