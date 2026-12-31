# My Companion setup

## Run locally (needs a computer or cloud dev environment with Node 20+)
1. Copy the files from your pasted code into a private repo, then add the files from this zip.
2. Run once: `node apply-fixes.mjs`
3. Copy `.env.example` to `.env` and fill it in.
4. `npm install`
5. `npx prisma migrate dev --name init` (commit the `prisma/migrations` folder)
6. `npm run dev`, open http://localhost:3000/setup, then choose a model in Settings.

## Environment variables
| Name | Required | Purpose |
|---|---|---|
| DATABASE_URL | yes | Pooled PostgreSQL connection |
| DIRECT_URL | yes | Direct connection, for migrations |
| SYBIL_API_KEY | yes | Server only |
| SYBIL_API_BASE_URL | no | Defaults to https://api.hub.sybil.com/v1 |
| SETUP_TOKEN | yes | One-time account creation |
| MAX_HISTORY_MESSAGES | no | Default 40 |
| MODERATION_MODEL | no | Model for the safety check; defaults to the chat model |

## Deploy (only when you decide to)
1. Create a Neon database and copy both connection strings.
2. Import the private repo into Vercel, add the variables, and deploy.
3. Open `/setup` straight away to claim the account.

## Test before real use
- Log in and out; a wrong password is refused.
- A failed send (bad API key) keeps your text and leaves no empty chat.
- "A minor problem at work" sends; a prohibited request is refused.
- Delete one chat on your phone, then all chats.
- Turn memory on, delete a memory, send again: it should not return.
- Delete the account.

## Know the limits
- Each message makes an extra API call for the safety check, adding delay and cost. A model may also misjudge.
- Next.js 14 no longer gets regular updates; plan a move to a supported version.
- Login rate limits are per server instance, so use a long password.
