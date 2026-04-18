# LinkedIn Posting MCP Server

This project is a local MCP server that helps you publish daily LinkedIn updates about your startup while also signaling clearly to recruiters and investors. It stays inside LinkedIn's official posting flow:

- Member posting uses `w_member_social`.
- Company page posting uses `w_organization_social`.
- The server publishes through `POST https://api.linkedin.com/rest/posts`.
- For member author URNs, it can resolve your LinkedIn person id from `GET https://api.linkedin.com/v2/me` when `r_liteprofile` is available.

Those details are based on current official LinkedIn docs as of April 18, 2026:

- [Posts API](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/posts-api?view=li-lms-2025-11)
- [Getting Access to LinkedIn APIs](https://learn.microsoft.com/sr-latn-rs/linkedin/shared/authentication/getting-access)
- [Profile API](https://learn.microsoft.com/en-us/linkedin/shared/integrations/people/profile-api)
- [LMS API Versioning](https://learn.microsoft.com/en-us/linkedin/marketing/versioning?view=li-lms-2026-01)

## What It Does

- Plans daily content angles around startup progress, founder lessons, investor signals, and recruiter-friendly career proof.
- Drafts posts from your startup profile.
- Uses MCP sampling when available, so the connected client model can polish the post.
- Builds preview payloads before posting.
- Publishes text posts or article shares to LinkedIn.
- Stores tokens locally and keeps a small local post history to reduce repetitive content.

## Project Layout

- `src/index.ts`: MCP server entry point.
- `src/linkedin-api.ts`: LinkedIn OAuth and post publishing client.
- `src/content-strategy.ts`: daily angle selection and post drafting logic.
- `config/profile.example.json`: starter content profile you should personalize.
- `data/post-log.json`: local history of published posts.

## Setup

1. Install dependencies:

```bash
npm install
```

2. Copy the example env file and fill in your LinkedIn app credentials:

```bash
Copy-Item .env.example .env
```

3. Copy the example profile and replace it with your real startup details:

```bash
Copy-Item config/profile.example.json config/profile.json
```

4. Build the server:

```bash
npm run build
```

5. Run it locally:

```bash
npm run dev
```

## Recommended LinkedIn App Settings

Start with these scopes:

- `openid`
- `profile`
- `email`
- `w_member_social`
- `r_liteprofile`

Add this if you want to post to a company page:

- `w_organization_social`

The default version header in `.env.example` is `202604`, which matches the latest version listed in LinkedIn's official marketing versioning page crawled on April 17, 2026.

## Useful MCP Tools

- `linkedin_setup_status`
- `get_linkedin_auth_url`
- `exchange_linkedin_code`
- `plan_daily_post`
- `draft_daily_post`
- `preview_linkedin_post`
- `publish_linkedin_post`
- `refresh_linkedin_token`

## Example MCP Client Config

Use the built server over stdio. A typical local MCP entry looks like this:

```json
{
  "linkedin-posting-mcp": {
    "command": "node",
    "args": [
      "C:/Users/anazs/Documents/Codex/2026-04-18-build-me-the-mcp-server-for/linkedin-mcp-server/dist/index.js"
    ],
    "cwd": "C:/Users/anazs/Documents/Codex/2026-04-18-build-me-the-mcp-server-for/linkedin-mcp-server"
  }
}
```

## Notes

- This server does not scrape LinkedIn and does not automate anything outside the official API.
- Refresh tokens are supported if LinkedIn returns one for your app. If your app does not receive refresh tokens, rerun the authorization flow when the access token expires.
- The post history is local only and is used to rotate topics more intelligently.
