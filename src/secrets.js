// Keys that must never be inside an app, because anyone can unpack it. Only formats that are certain to be secret are listed:
// public identifiers such as Google API keys (AIza...) and Firebase settings are normal in an app and are not reported.
export const SECRETS = [
  ['Private key', /-----BEGIN (?:RSA |EC |DSA |OPENSSH |ENCRYPTED )?PRIVATE KEY-----(?:\\n|\\r|\s)*[A-Za-z0-9+/=]{40}/g],
  ['AWS access key', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g],
  ['Stripe secret key', /\b[sr]k_live_[0-9A-Za-z]{20,}/g],
  ['GitHub token', /\b(?:gh[pousr]_[0-9A-Za-z]{36}|github_pat_[0-9A-Za-z_]{60,})/g],
  ['Slack token', /\bxox[bpars]-[0-9A-Za-z-]{20,}/g],
  ['Anthropic API key', /\bsk-ant-[a-z0-9]+-[0-9A-Za-z_-]{40,}/g],
  ['OpenAI API key', /\bsk-(?:proj|svcacct|admin)-[0-9A-Za-z_-]{40,}/g],
  ['SendGrid API key', /\bSG\.[0-9A-Za-z_-]{22}\.[0-9A-Za-z_-]{43}/g],
  ['Google OAuth client secret', /\bGOCSPX-[0-9A-Za-z_-]{28}/g],
  ['Firebase Cloud Messaging server key', /\bAAAA[0-9A-Za-z_-]{7}:[0-9A-Za-z_-]{140}/g],
];

// The report must not leak the key again, so only its first characters are shown.
export const mask = s => (s.startsWith('-----') ? s.slice(0, 27) + '...' : s.slice(0, 8) + '...');
