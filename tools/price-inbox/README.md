# Price inbox (Cloudflare Worker)

"Send my prices" in the app posts a friend's prices here. The Worker files each send as a GitHub issue labelled
`price-submission`. The GitHub token stays in the Worker, never in the app. The "Merge shared prices" workflow then
checks each send and adds it to `data/community-prices.json` (see `docs/community-prices.md`).

The app's feedback form posts here too. Those notes become issues labelled `feedback`, with emails and phone numbers
taken out, and no workflow touches them. After changing `worker.js`, paste it into the Worker and deploy (step 3).

Send to `https://<worker>/submit`, not the bare address: Cloudflare's Git integration once deployed the whole site
as static files on this Worker, and those still answer at `/`.

## One-time setup (about 10 minutes, all in the browser)

1. **Label:** on GitHub open the repo's **Issues → Labels → New label** and create `price-submission` and
   `feedback`.
2. **Token:** go to GitHub **Settings → Developer settings → Fine-grained tokens → Generate new token**.
   - Repository access: **Only select repositories → Grocial**
   - Permissions: **Issues: Read and write** (nothing else)
   - Copy the token.
3. **Worker:** sign in at dash.cloudflare.com (free plan), then **Workers & Pages → Create → Create Worker**.
   Name it `grocial-inbox`, press **Deploy**, then **Edit code**. Replace everything with `worker.js` from this
   folder and press **Deploy**.
4. **Settings → Variables and Secrets** on the Worker:
   - `GITHUB_TOKEN`, type **Secret**: the token from step 2
   - `REPO`, type Text: `elDaud/Grocial`
   - `ORIGINS`, type Text: `https://eldaud.github.io` (add more sites, comma-separated, to test from elsewhere)
5. Copy the Worker's address (like `https://grocial-inbox.<you>.workers.dev`) and set it as `INBOX.url` in
   `js/app.js`. The **Send my prices to MD** button appears once it's set.

## Limits

- Only the sites in `ORIGINS` can send (browsers enforce it; a script can still post, so review every issue).
- At most 200 KB per send, and the issue body must fit GitHub's 65,536 characters (about 500 products).
- Cloudflare's free plan allows 100,000 requests a day.
