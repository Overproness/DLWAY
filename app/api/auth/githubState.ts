// Shared between the GitHub OAuth initiator (oauth/github/route.ts) and
// callback (callback/github/route.ts) so the state cookie name can't drift
// between the two.
export const GITHUB_OAUTH_STATE_COOKIE = "dlway_gh_oauth_state";
