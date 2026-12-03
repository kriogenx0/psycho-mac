#!/bin/sh
# Psycho: optional form login for a private deployment. The login page is a
# real HTML form so Safari / iCloud Keychain and other password managers can
# save and autofill it. A successful sign-in sets an HttpOnly cookie holding
# SHA-256("user:password:psycho-session"); changing the password signs
# everyone out.
set -e
CONF=/etc/nginx/psycho-auth.conf
if [ -n "$PSYCHO_USER" ] && [ -n "$PSYCHO_PASSWORD" ]; then
    TOKEN=$(printf '%s:%s:psycho-session' "$PSYCHO_USER" "$PSYCHO_PASSWORD" | sha256sum | cut -c1-64)
    cat > "$CONF" <<CONF
set \$psycho_token "$TOKEN";
set \$psycho_ok 0;
if (\$cookie_psycho_session = "$TOKEN") { set \$psycho_ok 1; }
if (\$uri ~ "^/(login|session|logout|healthz)\$") { set \$psycho_ok 1; }
if (\$psycho_ok = 0) { return 302 /login; }
CONF
    chmod 640 "$CONF" && chown root:nginx "$CONF"
    echo "psycho: form login enabled for user $PSYCHO_USER"
else
    printf 'set $psycho_token "";\n' > "$CONF"
    echo "psycho: login disabled (PSYCHO_USER/PSYCHO_PASSWORD not set)"
fi
