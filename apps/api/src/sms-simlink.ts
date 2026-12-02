/**
 * SIM Link SMS transport behind OTP_PROVIDER=simlink (Md's own SIM Link gateway,
 * sms.harrington.com.co/sms — a paired Android phone sends from his SIM).
 * Shared by the OTP module (otp.ts) and the status-SMS module (sms.ts), the
 * same way sms-http.ts is shared for OTP_PROVIDER=http.
 *
 * SIM Link's Developer API (its api.php "send" action): POST JSON
 * {action:"send", phone, message, consent:1} with header X-Api-Key. The
 * gateway answers HTTP 200 with {ok:true, campaign_id, message_id,
 * status:"queued"} when the message is accepted into its queue, and a 4xx
 * with {ok:false, error:"..."} otherwise (401 invalid key, 429 the
 * 100-sends-per-tenant-per-hour limit, 403 consent/opted-out, 400 bad input).
 *
 * Honest failure is the point of this module: a send counts as accepted ONLY
 * on an HTTP 2xx answer whose JSON body says ok:true. A rejection, a
 * rate-limit, a timeout, a network error or a malformed body all throw — the
 * caller must never tell a citizen "code sent" for a message SIM Link did
 * not accept. Note "queued" means SIM Link accepted the message; the paired
 * phone sends it when it next polls, so handset delivery also depends on
 * that phone staying on and paired (an OTP code expires in 10 minutes).
 *
 * Configuration is env only (SIMLINK_API_URL, SIMLINK_API_KEY, optional
 * SIMLINK_TIMEOUT_MS). The API key is read from the environment at call
 * time, sent only in the X-Api-Key header, and never written to any log,
 * error message or response.
 */
export function simlinkConfigured(): boolean {
  return Boolean(process.env.SIMLINK_API_URL && process.env.SIMLINK_API_KEY);
}

function timeoutMs(): number {
  const parsed = Number(process.env.SIMLINK_TIMEOUT_MS);
  return Number.isFinite(parsed) && parsed >= 100 && parsed <= 120_000
    ? Math.floor(parsed)
    : 15_000;
}

function codedError(code: string, message: string): Error {
  return Object.assign(new Error(message), { code });
}

export async function sendSmsViaSimlink(
  mobile: string,
  message: string,
): Promise<void> {
  const url = process.env.SIMLINK_API_URL;
  const apiKey = process.env.SIMLINK_API_KEY;
  if (!url || !apiKey)
    throw codedError(
      "SIMLINK_NOT_CONFIGURED",
      "SIM Link provider is not configured.",
    );
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "X-Api-Key": apiKey,
      },
      body: JSON.stringify({
        action: "send",
        phone: mobile,
        message,
        consent: 1,
      }),
      signal: AbortSignal.timeout(timeoutMs()),
      redirect: "error",
    });
  } catch {
    // Timeout, DNS, connection refused, redirect — the gateway did not
    // accept anything. The underlying error is deliberately not chained:
    // fetch errors can carry the request URL, and nothing about the key or
    // the message body may leak into logs through an error object.
    throw codedError(
      "SIMLINK_UNAVAILABLE",
      "SIM Link gateway could not be reached.",
    );
  }
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  const accepted =
    response.ok &&
    typeof body === "object" &&
    body !== null &&
    (body as { ok?: unknown }).ok === true;
  if (!accepted)
    throw codedError(
      "SIMLINK_REJECTED",
      `SIM Link gateway did not accept the message (HTTP ${response.status}).`,
    );
}
