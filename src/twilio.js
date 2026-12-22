// Calls through Twilio's REST API, and checking that a webhook really came from Twilio.
// Rapidfire uses three things: starting a call (with answering machine detection running in
// the background), changing a call that's going on (to hang it up or play a message), and the
// TwiML that tells Twilio what to do when a call is answered.
import { request } from './http.js';

const API = 'https://api.twilio.com/2010-04-01/Accounts';
export const xml = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]);

/** Twilio for one account: { sid, token, from }. f is fetch. */
export function twilio({ sid, token, from }, f = globalThis.fetch) {
  const auth = `Basic ${btoa(`${sid}:${token}`)}`;
  const post = (path, form) => request(f, `${API}/${encodeURIComponent(sid)}${path}`, {
    method: 'POST', headers: { Authorization: auth, 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form).toString(), label: 'Twilio', tries: 1,
    explain: (status, data) => (data?.code === 21215 ? 'Twilio says your account isn\'t allowed to call that country. Turn it on under Voice geographic permissions in Twilio.' : data?.code === 21211 || data?.code === 13223 ? 'Twilio says that phone number isn\'t valid.' : data?.code === 21210 ? 'Twilio says the caller ID number isn\'t one of your Twilio numbers or verified caller IDs.' : data?.message ? `Twilio said: ${data.message}` : ''),
  });
  return {
    /** Starts a call. amd runs answering machine detection in the background and reports to amdCallback. */
    async call({ to, url, statusCallback, timeout = 25, amd = false, amdCallback, record = false, recordingCallback }) {
      const form = { To: to, From: from, Url: url, Method: 'POST', Timeout: String(timeout) };
      if (statusCallback) Object.assign(form, { StatusCallback: statusCallback, StatusCallbackMethod: 'POST' });
      if (amd) Object.assign(form, { MachineDetection: 'DetectMessageEnd', AsyncAmd: 'true', AsyncAmdStatusCallback: amdCallback, AsyncAmdStatusCallbackMethod: 'POST' });
      if (record) Object.assign(form, { Record: 'true', RecordingStatusCallback: recordingCallback, RecordingStatusCallbackMethod: 'POST' });
      const r = await post('/Calls.json', form);
      return { sid: r.sid };
    },
    /** Hangs up a call: cancels it if it's still ringing, ends it if it was answered. */
    async end(callSid, answered) { await post(`/Calls/${encodeURIComponent(callSid)}.json`, { Status: answered ? 'completed' : 'canceled' }); },
    /** Replaces what a call that's going on is doing, with new TwiML. */
    async play(callSid, twiml) { await post(`/Calls/${encodeURIComponent(callSid)}.json`, { Twiml: twiml }); },
  };
}

/**
 * Twilio signs each webhook: HMAC-SHA1 with your auth token, over the full URL (with its query)
 * and then each form field's name and value, sorted by name. See Twilio's "Webhooks security".
 */
export async function validTwilio(token, url, params, signature) {
  if (!token || !signature) return false;
  const crypto = await import('node:crypto');
  const data = url + Object.keys(params).sort().map((k) => k + params[k]).join('');
  const want = crypto.createHmac('sha1', token).update(Buffer.from(data, 'utf8')).digest('base64');
  const a = Buffer.from(want), b = Buffer.from(String(signature));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
