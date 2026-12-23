// Sample only: everything lives in the visitor's own browser, so nothing is hashed.
export const hash = (secret) => String(secret);
export const matches = (secret, stored) => String(secret) === stored;
