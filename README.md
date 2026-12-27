# ZHITONG Content Distributor for n8n

Use this community node to upload media, draft social posts, check whether targets are ready, publish or schedule an approved draft, and read delivery results.

## Installation

Open **Settings → Community Nodes → Install** on a self-hosted n8n instance that allows community packages. Enter `@xingyuzhitong/n8n-nodes-content-distributor`. Availability through the n8n node picker depends on n8n verification.

## Credentials

The REST API requires a **paid Content Distributor plan**. Paid plans support up to **10 connected accounts per platform** under the standard limit.

1. In [Developer access](https://app.xingyuzhitong.com/developers), create a workspace API key with the scopes for your operations.
2. In n8n, add a **ZHITONG Content Distributor API** credential and paste the key into **API Key**. n8n tests it against the accounts endpoint, so include `cd.accounts.read`.
3. Use a test key (prefix `cdk_test_`) while building a workflow. It can read workspace data, upload media, and create real workspace drafts. Publish calls with a test key only run checks. Use a live key for publishing or cancelling a schedule.

Use a separate credential per workspace. Create Draft's account pickers also use `cd.accounts.read`.

## Operations

| Resource and operation | Scope | Behavior |
| --- | --- | --- |
| **Account → Get Many** | `cd.accounts.read` | Returns one item per usable account. Turn off **Only Usable Accounts** to include disabled accounts and accounts that need attention. |
| **Media → Upload** | `cd.media.write` | Uploads an MP4, MOV, JPEG or PNG from the specified input binary field. Files up to 100 MB (104,857,600 bytes) use a single PUT. Use the output `mediaId` in a draft. |
| **Media → Import From URL** | `cd.media.write` | Imports an authorized, public HTTPS direct file URL. If `status` is `processing`, wait and run the operation with the same URL to check progress. Use `mediaId` once `status` is `ready`. Inspect the response if the import fails. |
| **Post → Create Draft** | `cd.posts.draft` | Saves text, selected accounts, optional media IDs, title, description and hashtags. Add TikTok or YouTube settings separately for each account. Returns `postId`, `reviewUrl` and the available checklist. |
| **Post → Check** | `cd.posts.publish` | Runs a dry run and keeps the API's `preflight` array. `allReady` is true when there is at least one result and every target is ready. |
| **Post → Publish** | `cd.posts.publish` | After the user approves the draft, publish immediately, specify a future time or select the accounts' posting queue. |
| **Post → Get** | `cd.posts.read` | Reads a post and its delivery statuses. **Wait (Seconds)** can wait up to 25 seconds for progress. Enable **Summary** for a shorter response. |
| **Post → Get Many** | `cd.posts.read` | Returns one item per post, newest first. Optionally filter by account ID, platform or status. Set a limit of up to 50 or enable **Return All** to paginate. |
| **Post → Cancel Schedule** | `cd.posts.publish` | Cancels a scheduled post before publishing starts. |

Use an array of account IDs in an expression for **Target Accounts**. For **Media IDs**, enter comma-separated IDs or use an expression returning an array. Check the values the user chose for each TikTok or YouTube target. Unset account settings are omitted from the draft request. The API may use previously saved account settings and reports missing required choices. TikTok requires media. Set **Music Usage Confirmed** only after the user has agreed to TikTok's applicable terms.

The draft idempotency key is stable for a given n8n execution, node and input item. A new execution produces a new key. To reuse a key across executions, explicitly supply the same **Idempotency Key** for the same draft request.

Keep **Retry On Fail** disabled on Publish. If you receive a timeout or server error, use **Post → Get** with the original post ID and inspect delivery status before sending another publish request. A single response can contain different outcomes for different accounts.

**Scheduled At** uses the workflow time zone when the input has no offset. If the clocks move back and repeat a local time, the earlier occurrence is used. A local time skipped when the clocks move forward must be changed.

Deleting published content, managing comments or direct messages, webhook triggers and retrying failed publication are currently unsupported.

## Use with an AI Agent

1. Add an **AI Agent** and connect a chat model. From the agent’s **Tools** connector, add **ZHITONG Content Distributor** and select your Content Distributor credential.
2. Set **Resource** and **Operation** for each connected tool and name it for that action, such as **Get Post Status**. For **Post → Get**, allow the agent to fill **Post ID** with `{{ $fromAI('postId', 'Content Distributor post ID', 'string') }}` or provide a fixed ID. Ask the agent for the status of that post, then inspect the tool result for per-account delivery statuses.
3. Connect **Publish** through [n8n human review](https://docs.n8n.io/build/integrate-ai/ai-examples/human-in-the-loop-for-tools). The user must approve publishing the specific content before the tool runs, including the target accounts and timing. Use a test key to rehearse and review the draft at its `reviewUrl`.

On self-hosted n8n, keep `N8N_COMMUNITY_PACKAGES_ENABLED=true`. If your installation requires enabling unverified community packages for this package, set `N8N_UNVERIFIED_PACKAGES_ENABLED=true`. On n8n versions that gate community tools separately, set `N8N_COMMUNITY_PACKAGES_ALLOW_TOOL_USAGE=true` and restart n8n. See [n8n node environment settings](https://docs.n8n.io/deploy/host-n8n/configure-n8n/basic-configuration/use-environment-variables/nodes) and [n8n’s community tool setting](https://github.com/n8n-io/n8n/issues/12593).

## Example workflow

Import [Review and publish a draft](examples/review-and-publish.json) and leave the workflow inactive while configuring it. The example is designed for one draft per manual execution.

1. Assign your Content Distributor **test credential** to all four Content Distributor nodes. In **Create Draft**, replace the sample content and target ID. Choose a target that supports text-only posts, or attach media and configure the required account settings.
2. Set a **Basic Auth** credential on **Human Approval** and share the form URL and credentials only with the reviewer through your chosen secure channel. In a manual test, open the form URL shown in **Review Links** in the waiting execution.
3. Run the workflow. **Check** runs a dry run. A blocked or incomplete preflight ends the workflow at **All Targets Ready?**. On success, **Review Links** gives the reviewer the draft review URL and the approval form URL.
4. Review the draft in Content Distributor, including text, media, accounts, and publishing settings. Inspect the **Check** output before choosing **Approve** or **Reject**. Only **Approve** reaches **Publish**. Review again if the draft changes before publication.
5. **Get Result** reads the original post and target statuses. With a test key, the post remains a draft. A live credential on Publish can publish publicly after approval.

## Development

Use Node.js 24 and run:

```sh
npm ci --ignore-scripts
npm run build
npm run lint
npm test
npm pack --dry-run
```

The tests use simulated HTTP responses. See the [Content Distributor REST API](https://app.xingyuzhitong.com/api/agent/v1/openapi.json?lang=en) and [n8n community node verification guidelines](https://docs.n8n.io/connect/create-nodes/build-your-node/reference/verification-guidelines).

## License

[MIT](LICENSE)
