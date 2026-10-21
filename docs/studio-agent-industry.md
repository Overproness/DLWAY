# Industry Studio deployments

Industry policy permits approved internal AI only. Set `off: ["all"]` to disable every AI surface completely while retaining ordinary manual Studio tools. Installation restrictions are read from server environment configuration and cannot be changed by an account or agent.

## Company self-hosted Studio

Deploy reviewed Studio builds, company authentication, MongoDB, blob storage, runtimes and model services inside the company boundary. Use HTTPS and outbound firewall rules. The existing Studio backend is also the company gateway implementation: it exposes authenticated AI/settings/grant/database/runtime interfaces without forwarding through a public DLWAY service.

Example installation policy (origins must be exact HTTPS origins):

```json
{
  "mode": "industry-self-hosted",
  "providerOrigins": ["https://models.company.example"],
  "networkOrigins": ["https://compute.company.example", "https://assets.company.example", "https://db.company.example"],
  "models": ["company-model"],
  "off": [],
  "dailyRequests": 200,
  "dailyTokens": 2000000,
  "revision": 1
}
```

Set this JSON as `STUDIO_AI_POLICY`. Set `STUDIO_INTERNAL_AI_CONNECTIONS` to an array of shared connection records: `provider`, `baseUrl`, `model`, `apiKey`, `maxTokens`. Use an existing compatible protocol, such as `openai-compatible` with the company's `/v1` endpoint. Secrets stay in company environment/secret management. The requested provider, endpoint and model must exactly match an internal record; no cloud fallback exists. Private AI service hosts additionally require the existing `AI_PROVIDER_ALLOW_PRIVATE_HOST` control.

Database configuration/secrets remain encrypted on the company server. Database adapters verify internal hosts against `networkOrigins` before opening connections. BigQuery/Snowflake are rejected in strict mode. Runtimes must use approved HTTPS origins; browser WebSockets are restricted to their corresponding WSS origins. Arbitrary generated code remains blocked in industry mode; a browser worker is not an internal network sandbox. Do not relax that restriction without an enforced company sandbox and outbound firewall.

## Public interface with a direct company gateway

The public control plane stores account, membership and feature-policy metadata only. Set the account organization's policy to `industry-gateway`, with `gatewayOrigin` pointing to the internal Studio installation above. Configure matching approved model/service origins. Project API calls are rejected by the public backend and routed directly from the browser to the company gateway. The gateway's policy can further restrict the public policy.

On the company gateway set `STUDIO_GATEWAY_ALLOWED_ORIGINS=https://your-public-studio.example`. The proxy implements exact-origin CORS preflight and private-network permission headers; wildcard origins are not used. Deploy a valid HTTPS certificate. The browser can still refuse local-network access; denied access produces a setup failure and never cloud fallback. See browser requirements for [local network access](https://developer.mozilla.org/en-US/docs/Web/Security/Defenses/Local_network_access) and [CORS](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CORS).

In **Settings → AI → Industry policy**, connect with a short-lived company access token. It stays in memory and replaces the public account token on gateway-bound requests. It is not written to settings, project files or transcripts. Expiry requires reconnection. Private column restrictions are saved directly to the company gateway; public settings receive only feature-policy metadata and an empty column list. The gateway must authenticate against company accounts; a public DLWAY access token is insufficient. An installation operator can issue a ten-minute company token with the command below; normal company login access tokens are also supported. Never paste provider/database secrets into the public interface.

```sh
node scripts/manage-ai-organization.mjs gateway-token --email person@company.example
```

The hosted JavaScript remains a trust boundary. A company requiring control over delivered code must self-host reviewed builds. Browser destination guards and CSP complement the network boundary; firewall/runtime restrictions remain necessary against arbitrary code and changes to delivered JavaScript.

## Organization bootstrap and roles

Personal accounts on a standard installation do not see **Industry policy** in settings, global search or direct settings links. Company accounts are identified by server-managed organization membership. Members can inspect their boundary and connect an approved gateway; only owners and admins see policy editing and membership administration. An industry installation also exposes the company connection section to its users when installation restrictions apply without organization membership. An organization may be provisioned in Standard mode before its administrator configures industry restrictions.

Use the operator CLI on the installation's trusted server. It reads `MONGODB_URI` and server secrets locally and never needs a public bootstrap endpoint:

```sh
node scripts/manage-ai-organization.mjs create --name Company --owner owner@company.example --policy company-policy.json
node scripts/manage-ai-organization.mjs member --organization ORGANIZATION_ID --email admin@company.example --role admin
node scripts/manage-ai-organization.mjs policy --organization ORGANIZATION_ID --file company-policy.json
```

Accounts must already exist on that installation. An account belongs to one organization. Owners can manage administrators and members; administrators can manage members and policy. Owner removal/demotion is unavailable in the web API/CLI, preserving a recovery owner. Owners are added by the installation operator. Policy updates use revision checks and append audit records. Installation policy always restricts organization policy, even when an administrator selects Standard mode or clears organization restrictions.

## Internal runtime assets and dependencies

Set `NEXT_PUBLIC_STUDIO_RUNTIME_ASSET_BASE` at build time to an internal HTTPS mirror or self-hosted `/runtime-assets`. The mirror preserves `hostname/path`, for example:

```text
https://assets.company.example/runtime/cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.22.0/dist/tf.min.js
https://assets.company.example/runtime/cdn.jsdelivr.net/pyodide/v0.26.4/full/pyodide.js
```

`node scripts/mirror-runtime-assets.mjs` copies pinned installed TF.js, WASM/WebGPU backends, Monaco, SQL.js and ONNX files. An optional `--manifest FILE` accepts reviewed `{ "url": "https://...", "sha256": "..." }` downloads, with checksum and redirect checks. Provision the full Pyodide distribution and enabled wheels, chart libraries, formatting libraries and locked JavaScript packages in the same layout. Assets must be reviewed/provisioned before disabling build-time external access. The runtime never falls back when an internal mirror is configured.

Set `NEXT_PUBLIC_STUDIO_MODEL_BASE` to the internal model directory containing each permitted model/revision. Transformers.js disables remote-model fallback and resolves local models there; its WASM engine uses the runtime mirror. Pre-provision model/tokenizer files and package dependencies; a missing internal dependency fails instead of contacting a public host. Exported standalone deployment bundles retain their existing pinned runtime contract; strict installations must host reviewed bundle dependencies internally before publishing them.

For hosted-interface mode, serve runtime/model mirrors from an approved company origin, since company workers cannot contact public APIs. Do not put secrets or company project payloads into mirror URLs. Public analytics, external AI, search/download services, MCP, exports/publishing destinations and code-driven network paths must remain denied by the configured browser CSP, gateway controls and outbound firewall.

## Operator acceptance

1. Verify All AI and each independent feature gate at UI, direct API and queued-job boundaries; keep a permitted manual workflow running.
2. Capture browser and gateway traffic using synthetic company data. Confirm no prompts, schemas, samples, code, files, model data, transcripts or runtime payloads reach public APIs, analytics, external model services, MCP or unapproved destinations.
3. Test expired company tokens, denied local-network permissions, bad certificates/CORS, missing internal models and unavailable compute. Confirm no fallback destination is attempted.
4. Pause/stop a workflow, reload, switch project/tab ownership and reconcile existing jobs. Verify no uncertain database write or remote run is repeated.
5. Run the deterministic test suite and opt-in smoke workflows against the actual company provider, database, mirrors and restricted runtimes. Record deployed build/policy revisions, approved origins and network capture evidence in company operations records.
