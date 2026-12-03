#!/bin/sh
# Psycho: optional HTTP basic auth for a private deployment.
set -e
CONF=/etc/nginx/psycho-auth.conf
if [ -n "$PSYCHO_USER" ] && [ -n "$PSYCHO_PASSWORD" ]; then
    # nginx's {PLAIN} scheme: no extra tools needed; the file never leaves the container.
    printf '%s:{PLAIN}%s\n' "$PSYCHO_USER" "$PSYCHO_PASSWORD" > /etc/nginx/psycho.htpasswd
    chown root:nginx /etc/nginx/psycho.htpasswd && chmod 640 /etc/nginx/psycho.htpasswd
    printf 'auth_basic "Psycho";\nauth_basic_user_file /etc/nginx/psycho.htpasswd;\n' > "$CONF"
    echo "psycho: basic auth enabled for user $PSYCHO_USER"
else
    : > "$CONF"
    echo "psycho: basic auth disabled (PSYCHO_USER/PSYCHO_PASSWORD not set)"
fi
