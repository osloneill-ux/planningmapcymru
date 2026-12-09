// Google sign-in for the letter writer, with no libraries and no user database beyond KV.
//
// Flow: /auth/google/start -> Google -> /auth/google/callback -> signed session cookie.
// The session cookie holds Google's account ID ("sub") and email, signed with SESSION_SECRET,
// so the Worker can trust it without looking anything up.
//
// Kept in KV per person (key "user:<sub>"): email, first and last use, letters drafted.
// Each record expires 12 months after the person last signed in or drafted a letter.
//
// Needs three Cloudflare secrets: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, SESSION_SECRET.

const SESSION_COOKIE = "__Host-pmc_session";
const STATE_COOKIE = "__Host-pmc_state";
const SESSION_DAYS = 30;
const USER_TTL = 60 * 60 * 24 * 365; // 12 months, refreshed on use

const enc = new TextEncoder();
const b64url = (buf) =>
  btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromB64url = (s) => {
  s = s.replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(s + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
};

async function hmac(secret, data) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(await crypto.subtle.sign("HMAC", key, enc.encode(data)));
}

// Constant-time comparison of two strings.
function same(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

export async function sign(payload, secret) {
  const body = b64url(enc.encode(JSON.stringify(payload)));
  return body + "." + (await hmac(secret, body));
}

export async function verify(token, secret) {
  if (!token || !secret) return null;
  const [body, sig] = token.split(".");
  if (!body || !sig || !same(sig, await hmac(secret, body))) return null;
  try {
    const p = JSON.parse(new TextDecoder().decode(fromB64url(body)));
    return p.exp && p.exp > Date.now() / 1000 ? p : null;
  } catch {
    return null;
  }
}

function cookie(request, name) {
  const m = (request.headers.get("cookie") || "").match(new RegExp("(?:^|;\\s*)" + name + "=([^;]+)"));
  return m ? decodeURIComponent(m[1]) : null;
}

const setCookie = (name, value, maxAge) =>
  `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;

// Only same-site paths, never another website.
const safeNext = (n) => (typeof n === "string" && n.startsWith("/") && !n.startsWith("//") && !n.includes("\\") ? n : "/");

const configured = (env) => !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.SESSION_SECRET);

export async function currentUser(request, env) {
  return verify(cookie(request, SESSION_COOKIE), env.SESSION_SECRET);
}

async function touchUser(env, user, addLetter = 0) {
  if (!env.USAGE) return;
  const key = "user:" + user.sub;
  const now = new Date().toISOString();
  let rec = null;
  try { rec = JSON.parse((await env.USAGE.get(key)) || "null"); } catch {}
  rec = rec || { email: user.email, first_used: now, letters: 0 };
  rec.email = user.email;
  rec.last_used = now;
  rec.letters = (rec.letters || 0) + addLetter;
  await env.USAGE.put(key, JSON.stringify(rec), { expirationTtl: USER_TTL });
}
export { touchUser };

const redirect = (location, cookies = []) => {
  const h = new Headers({ location, "cache-control": "no-store" });
  for (const c of cookies) h.append("set-cookie", c);
  return new Response(null, { status: 302, headers: h });
};

export async function handleAuth(request, env, fetchImpl = fetch) {
  const url = new URL(request.url);
  const json = (o, s = 200) =>
    new Response(JSON.stringify(o), { status: s, headers: { "content-type": "application/json", "cache-control": "no-store" } });

  if (url.pathname === "/auth/me") {
    if (!configured(env)) return json({ configured: false }, 200);
    const u = await currentUser(request, env);
    return u ? json({ configured: true, email: u.email }) : json({ configured: true }, 401);
  }

  if (url.pathname === "/auth/logout") {
    return redirect(safeNext(url.searchParams.get("next")), [setCookie(SESSION_COOKIE, "", 0)]);
  }

  if (url.pathname === "/auth/google/start") {
    if (!configured(env)) return new Response("Sign-in is not set up yet.", { status: 503 });
    const state = b64url(crypto.getRandomValues(new Uint8Array(24)));
    const next = safeNext(url.searchParams.get("next"));
    const g = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    g.search = new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID,
      redirect_uri: url.origin + "/auth/google/callback",
      response_type: "code",
      scope: "openid email",
      state,
      prompt: "select_account",
    });
    return redirect(g.toString(), [setCookie(STATE_COOKIE, state + "|" + next, 600)]);
  }

  if (url.pathname === "/auth/google/callback") {
    if (!configured(env)) return new Response("Sign-in is not set up yet.", { status: 503 });
    const [state, next] = (cookie(request, STATE_COOKIE) || "|/").split("|");
    const clear = setCookie(STATE_COOKIE, "", 0);
    const back = safeNext(next);
    const failed = back + (back.includes("?") ? "&" : "?") + "signin=failed";
    if (!state || !same(state, url.searchParams.get("state") || "") || !url.searchParams.get("code")) {
      return redirect(failed, [clear]);
    }
    // Exchange the one-time code for an ID token, directly with Google over HTTPS.
    const r = await fetchImpl("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code: url.searchParams.get("code"),
        client_id: env.GOOGLE_CLIENT_ID,
        client_secret: env.GOOGLE_CLIENT_SECRET,
        redirect_uri: url.origin + "/auth/google/callback",
        grant_type: "authorization_code",
      }),
    });
    if (!r.ok) return redirect(failed, [clear]);
    const { id_token } = await r.json();
    let claims;
    try {
      // The token came straight from Google's token endpoint over TLS, so (per OpenID Connect)
      // checking its claims is enough; its signature does not need re-verifying here.
      claims = JSON.parse(new TextDecoder().decode(fromB64url(id_token.split(".")[1])));
    } catch {
      return redirect(failed, [clear]);
    }
    const now = Date.now() / 1000;
    if (
      claims.aud !== env.GOOGLE_CLIENT_ID ||
      !["https://accounts.google.com", "accounts.google.com"].includes(claims.iss) ||
      !(claims.exp > now) ||
      !claims.sub || !claims.email || claims.email_verified !== true
    ) {
      return redirect(failed, [clear]);
    }
    const user = { sub: String(claims.sub), email: String(claims.email), exp: Math.floor(now) + SESSION_DAYS * 86400 };
    await touchUser(env, user);
    const session = await sign(user, env.SESSION_SECRET);
    return redirect(safeNext(next), [clear, setCookie(SESSION_COOKIE, session, SESSION_DAYS * 86400)]);
  }

  return new Response("Not found", { status: 404 });
}
