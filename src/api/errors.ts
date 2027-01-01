/** The real side can't answer this yet. Screens say so; they never show sample data instead. */
export class NotAvailableError extends Error {
  constructor() {
    super('This isn’t available with your real data yet.');
    this.name = 'NotAvailableError';
  }
}
