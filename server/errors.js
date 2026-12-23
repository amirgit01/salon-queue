export class QueueError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

export function fail(message, status) { throw new QueueError(message, status); }
