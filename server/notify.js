// Single outlet for customer notifications. Swap the body for the WhatsApp API later.
export function notify(phone, message) {
  if (phone) console.log(`[notify] ${phone}: ${message}`);
}
