// Dr.119 (dr119.org) — Supabase Edge Function: Solapi v3 SMS / LMS / 알림톡 자동 발송
// Secrets required in Supabase:
//   SOLAPI_API_KEY, SOLAPI_API_SECRET, SOLAPI_SENDER_PHONE
// Optional (for Kakao Alimtalk):
//   SOLAPI_KAKAO_PFID

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Content-Type': 'application/json; charset=utf-8'
};

function toHex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function buildSolapiAuthHeader(apiKey: string, apiSecret: string): Promise<string> {
  const date = new Date().toISOString();
  const salt = crypto.randomUUID().replace(/-/g, '');
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(apiSecret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sigBuf = await crypto.subtle.sign('HMAC', key, enc.encode(date + salt));
  const signature = toHex(sigBuf);
  return `HMAC-SHA256 apiKey=${apiKey}, date=${date}, salt=${salt}, signature=${signature}`;
}

function normalizeKoreaPhone(raw: string): string {
  return String(raw || '').replace(/[^0-9]/g, '');
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS_HEADERS });
  }
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ ok: false, error: 'Method not allowed' }), { status: 405, headers: CORS_HEADERS });
  }

  try {
    const apiKey = Deno.env.get('SOLAPI_API_KEY') || '';
    const apiSecret = Deno.env.get('SOLAPI_API_SECRET') || '';
    const defaultFrom = normalizeKoreaPhone(Deno.env.get('SOLAPI_SENDER_PHONE') || '');
    if (!apiKey || !apiSecret || !defaultFrom) {
      return new Response(JSON.stringify({ ok: false, error: 'Solapi server secrets not configured' }), {
        status: 500,
        headers: CORS_HEADERS
      });
    }

    const body = await req.json();
    const to = normalizeKoreaPhone(body.to || '');
    const text = String(body.text || '').trim();
    const subject = body.subject ? String(body.subject).slice(0, 40) : undefined;
    const eventType = String(body.event_type || 'GENERAL');

    if (!to || to.length < 10 || !text) {
      return new Response(JSON.stringify({ ok: false, error: 'Valid recipient phone (to) and text are required' }), {
        status: 400,
        headers: CORS_HEADERS
      });
    }

    // 90 bytes 이상이면 자동으로 LMS, 이하면 SMS
    const byteLen = new TextEncoder().encode(text).length;
    const msgType = body.type || (byteLen > 88 ? 'LMS' : 'SMS');

    const message: Record<string, unknown> = {
      to,
      from: defaultFrom,
      text,
      type: msgType
    };
    if (msgType === 'LMS' && subject) {
      message.subject = subject;
    }
    if (body.kakaoOptions) {
      message.kakaoOptions = body.kakaoOptions;
    }

    const authHeader = await buildSolapiAuthHeader(apiKey, apiSecret);
    const res = await fetch('https://api.solapi.com/messages/v4/send', {
      method: 'POST',
      headers: {
        Authorization: authHeader,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ message })
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return new Response(JSON.stringify({ ok: false, event_type: eventType, status: res.status, solapi: data }), {
        status: 502,
        headers: CORS_HEADERS
      });
    }

    return new Response(JSON.stringify({ ok: true, event_type: eventType, msg_type: msgType, solapi: data }), {
      status: 200,
      headers: CORS_HEADERS
    });
  } catch (err) {
    return new Response(JSON.stringify({ ok: false, error: String(err instanceof Error ? err.message : err) }), {
      status: 500,
      headers: CORS_HEADERS
    });
  }
});
