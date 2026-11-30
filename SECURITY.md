# Security policy

## Reporting a vulnerability

Write to **support@dlway.org** with "Security" at the start of the subject. Please include what you found, how to reproduce it, and what an attacker could do with it. Do not open a public issue, and give us a reasonable time to fix the problem before you publish anything about it.

What to expect:

- an acknowledgement within 3 working days;
- an assessment, and a plan or a fix date, within 10 working days;
- credit in the release notes if you would like it.

## Scope

- The DLWAY Studio and website at dlway.org, and this repository's code.
- Of particular interest: anything that would let one person reach another person's data or account, code that runs in the Studio escaping its sandbox, a server route that stores or leaks something the privacy policy says it does not, and any way for the served code to differ from the published source.

Out of scope: denial-of-service tests, social engineering, physical attacks, and reports from automated scanners without a demonstrated impact.

## Safe harbour

We will not pursue legal action against anyone who reports a vulnerability in good faith, stays within this policy, does not access more data than needed to show the problem, and does not harm users or the service.

## Our own checks

- Every host the code can contact is declared in `lib/privacy/networkInventory.json`; the build fails on an undeclared one.
- Runtime libraries are served from our own site and pinned by SHA-256 (`lib/net/ownCopies.json`).
- The threat model and the latest self-audit are in [docs/security/](docs/security/).
