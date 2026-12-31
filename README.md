# koichao-line-bot
Line bot for managing operations for koichao digicam rentals

**Design stage only**: no application implementation, live integrations, or deployment yet.

## First-time setup

```sh
git clone https://github.com/Pera208/koichao-line-bot.git
cd koichao-line-bot
cp .env.example .env
```

On Windows PowerShell use `Copy-Item .env.example .env`. Open `.env` locally in VS Code and enter the credentials. `.env` is ignored by Git; never force-add it, include it in commits, paste it into AI chats, or send it to teammates over messaging. This public repository contains placeholders only. Verify `git status --short` does not show `.env` before committing.

### Credentials

- LINE: channel ID, channel secret (webhook verification), channel access token (outgoing requests).
- Notion: internal integration token and the Inventory / Bookings data source IDs. Grant the integration only the databases required by the bot.
- LLM: provider API key, base URL, and model; choose these after design approval.
- Group and staff IDs: populate later from authorized signed webhook events. Never enable arbitrary groups or direct messages by default.

On the deployment server, use a separate protected environment file or secret store. Do not transfer secrets through Git.

## Intended architecture

LINE staff group → signed HTTPS webhook → backend → structured extraction → deterministic validation → staff review/approval → Notion. Outgoing replies are rendered as Flex Messages and quick actions.

## Next steps

1. Agree on interactions and scope.
2. Define the Notion schema and validation rules; use synthetic test fixtures.
3. Implement and test a minimal backend.
4. Deploy over HTTPS and verify the webhook in a private test group.

Do not automatically confirm payments, create confirmed rentals, or send customer communications before the appropriate staff review. No customer details, account IDs, secrets, or private business material belong in this public repository.
