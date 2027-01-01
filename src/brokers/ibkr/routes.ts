/**
 * Every address the app may call at Interactive Brokers: the Flex Web Service, which only makes
 * reports and has no orders. The token is part of the address, so an address is never logged,
 * shown or saved.
 */
export const ibkrBase = 'https://ndcdyn.interactivebrokers.com/AccountManagement/FlexWebService/';
export const ibkrPaths = ['SendRequest', 'GetStatement'] as const;

export const ibkrAddress = (path: (typeof ibkrPaths)[number], token: string, q: string) =>
  `${ibkrBase}${path}?t=${encodeURIComponent(token)}&q=${encodeURIComponent(q)}&v=3`;
