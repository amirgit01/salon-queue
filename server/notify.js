// Single outlet for customer notifications: always logged, and sent on WhatsApp
// (Meta Cloud API) once the settings in .env.example are filled in.
const API = 'https://graph.facebook.com/v26.0';

// Customers often type a local number; WhatsApp needs the country code in front.
export function toWhatsApp(phone, countryCode = '', nationalDigits = 10) {
  const digits = phone.replace(/^0+/, '');
  return countryCode && digits.length <= nationalDigits ? countryCode + digits : digits;
}

// Never rejects: a failed message must not break the queue.
export async function notify(phone, message) {
  if (!phone) return;
  console.log(`[notify] ${phone}: ${message}`);
  const {
    WHATSAPP_TOKEN: token, WHATSAPP_PHONE_NUMBER_ID: sender, WHATSAPP_TEMPLATE: template,
    WHATSAPP_LANGUAGE: language, WHATSAPP_COUNTRY_CODE: countryCode, WHATSAPP_NATIONAL_DIGITS: nationalDigits,
  } = process.env;
  if (!token || !sender || !template) return;

  try {
    const res = await fetch(`${API}/${sender}/messages`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      signal: AbortSignal.timeout(10_000),
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: toWhatsApp(phone, countryCode, Number(nationalDigits) || 10),
        type: 'template',
        template: {
          name: template,
          language: { code: language || 'en' },
          components: [{ type: 'body', parameters: [{ type: 'text', text: message }] }],
        },
      }),
    });
    if (!res.ok) console.error(`[notify] WhatsApp failed (${res.status}): ${await res.text()}`);
  } catch (error) {
    console.error(`[notify] WhatsApp failed: ${error.message}`);
  }
}
