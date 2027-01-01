/** Overview's total and the card work from the same prices, so both ask again together. Only Yahoo is asked. */

export const freshFor = 5 * 60_000;

export const untilStale = (arrived: number, now: number) => Math.max(0, arrived + freshFor - now);

type Client = { refetchQueries(filters: { queryKey: string[]; type: 'active' }, options?: { cancelRefetch: boolean }): Promise<unknown> };

export const refreshFigures = (client: Client) =>
  Promise.all(['moves', 'portfolio'].map((what) => client.refetchQueries({ queryKey: ['real', what], type: 'active' }, { cancelRefetch: false })));
