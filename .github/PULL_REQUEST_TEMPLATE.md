## What this changes, and why

<!-- One change per pull request. -->

## Checklist

- [ ] I have agreed to the [Contributor License Agreement](../CLA.md) (first pull request only: paste the line from CLA.md here).
- [ ] Tests cover the new behaviour, and `npm test` passes.
- [ ] If DLWAY now contacts a new host, or I added a server route: it is in `lib/privacy/networkInventory.json` and `npm run check:network-hosts` passes.
- [ ] No file name, dataset value, code, prompt or key is added to analytics.
- [ ] No script is loaded from another site at run time (new runtime libraries go in `lib/net/ownCopies.json`).
