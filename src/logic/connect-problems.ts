import type { Connected, ConnectProblem, Credentials } from '../brokers/types.ts';

export interface ProblemGuidance {
  title: string;
  nextStep: string;
  /** True when replacing or checking the key/token on the setup screen is the main fix. */
  needsSetup: boolean;
}

/**
 * Every ConnectProblem gets its own plain-language explanation and next step,
 * grounded in `docs/broker-apis.md` without inventing menu items.
 */
export function describeConnectProblem(broker: Connected, problem: ConnectProblem): ProblemGuidance {
  const isIbkr = broker === 'ibkr';
  const name = isIbkr ? 'Interactive Brokers' : 'eToro';

  switch (problem) {
    case 'offline':
      return {
        title: `Couldn’t reach ${name}.`,
        nextStep: 'Check your internet connection, then try again.',
        needsSetup: false,
      };
    case 'badKey':
      return isIbkr
        ? {
            title: 'Interactive Brokers didn’t recognise that query number or token.',
            nextStep: 'Check that you copied the full Activity query number and token without extra spaces, then test again.',
            needsSetup: true,
          }
        : {
            title: 'eToro didn’t recognise that key.',
            nextStep: 'Check that you copied the full Real Read key (and the public key, if eToro gave you one), then test again.',
            needsSetup: true,
          };
    case 'expiredKey':
      return isIbkr
        ? {
            title: 'Your Interactive Brokers token has expired.',
            nextStep:
              'In Client Portal under Performance & Reports > Flex Queries > Flex Web Service Configuration, generate a new token with the longest expiry time offered and enter it here.',
            needsSetup: true,
          }
        : {
            title: 'Your eToro key has expired.',
            nextStep: 'In eToro under Settings > Trading > API Key Management, create a new Real key with Read permission and enter it here.',
            needsSetup: true,
          };
    case 'notAllowed':
      return isIbkr
        ? {
            title: 'Interactive Brokers refused access for this request.',
            nextStep:
              'Make sure Flex Web Service is turned on, your query is an Activity Flex Query, and "Valid For IP Address" on the token is left empty.',
            needsSetup: true,
          }
        : {
            title: 'eToro didn’t allow this key to read your account.',
            nextStep:
              'Make sure the key is for your Real account with the Read permission (never Write) and doesn’t block your phone’s IP address.',
            needsSetup: true,
          };
    case 'busy':
      return {
        title: `${name} is limiting requests right now.`,
        nextStep: 'Wait about a minute before trying again.',
        needsSetup: false,
      };
    case 'notReady':
      return isIbkr
        ? {
            title: 'Interactive Brokers is still preparing your report.',
            nextStep: 'Wait about a minute, then try again.',
            needsSetup: false,
          }
        : {
            title: 'eToro’s account summary isn’t ready right now.',
            nextStep: 'Wait a moment, then try again.',
            needsSetup: false,
          };
    case 'incomplete':
      return isIbkr
        ? {
            title: 'The report from Interactive Brokers was incomplete, so nothing was changed.',
            nextStep:
              'Check your Activity Flex Query: tick Open Positions (Level of detail: Lot, with the "Level of detail" field ticked), Cash Report per currency, Trades (Executions) and Cash Transactions with all fields in each, Period "Last 365 Calendar Days", and Date format "yyyyMMdd" (dates with slashes are refused).',
            needsSetup: true,
          }
        : {
            title: 'The answer from eToro was incomplete, so nothing was changed.',
            nextStep: 'Your previous figures were kept. Wait a moment and try again.',
            needsSetup: false,
          };
  }
}

export function normalizeCredentials(credentials: Credentials): Credentials {
  if (credentials.broker === 'ibkr') {
    return {
      broker: 'ibkr',
      queryNumber: credentials.queryNumber.trim(),
      token: credentials.token.trim(),
    };
  }
  const pub = credentials.publicKey?.trim() ?? '';
  return {
    broker: 'etoro',
    userKey: credentials.userKey.trim(),
    publicKey: pub.length > 0 ? pub : null,
  };
}

export function canTestCredentials(credentials: Credentials): boolean {
  const c = normalizeCredentials(credentials);
  if (c.broker === 'ibkr') return c.queryNumber.length > 0 && c.token.length > 0;
  return c.userKey.length > 0;
}

/** In-memory equality check so editing any field requires testing again before connecting. */
export function sameCredentials(a: Credentials | null, b: Credentials): boolean {
  if (!a || a.broker !== b.broker) return false;
  const x = normalizeCredentials(a);
  const y = normalizeCredentials(b);
  if (x.broker === 'ibkr' && y.broker === 'ibkr') {
    return x.queryNumber === y.queryNumber && x.token === y.token;
  }
  if (x.broker === 'etoro' && y.broker === 'etoro') {
    return x.userKey === y.userKey && x.publicKey === y.publicKey;
  }
  return false;
}
