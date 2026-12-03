// Psycho: form login for a private deployment (see 10-psycho-auth.sh).
// POST /session checks the credentials against $psycho_token, a SHA-256 of
// "user:password:psycho-session" written at container start, and on success
// sets that token as an HttpOnly session cookie.
import qs from 'querystring';
import crypto from 'crypto';

function tokenFor(user, pass) {
    return crypto.createHash('sha256').update(user + ':' + pass + ':psycho-session').digest('hex');
}

function session(r) {
    if (r.method !== 'POST') { r.return(303, '/login'); return; }
    const form = qs.parse(r.requestText || '');
    const want = r.variables.psycho_token;
    if (want && tokenFor(form.username || '', form.password || '') === want) {
        r.headersOut['Set-Cookie'] = 'psycho_session=' + want +
            '; Path=/; Max-Age=31536000; HttpOnly; Secure; SameSite=Lax';
        r.headersOut['Cache-Control'] = 'no-store';
        r.return(303, '/');
    } else {
        r.return(303, '/login?error=1');
    }
}

function logout(r) {
    r.headersOut['Set-Cookie'] = 'psycho_session=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax';
    r.return(303, '/login');
}

export default { session, logout };
