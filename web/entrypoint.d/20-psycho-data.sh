#!/bin/sh
# Psycho: set up the Postal edition at /postal/. It plays the original game's
# own data, which the site owner has a copy of but may not share, so it is
# fetched from private S3-compatible storage (e.g. DigitalOcean Spaces) at
# container start, kept outside the public web root, and served only behind
# a password (see web/nginx.conf). The data is never part of the repository
# or the image. Psycho itself (/) always plays its own original data.
#
#   PSYCHO_USER / PSYCHO_PASSWORD   sign-in for /postal/ (user defaults to "postal")
#   PSYCHO_DATA_URL     https://<bucket>.<region>.digitaloceanspaces.com/<key>.tar.gz
#   PSYCHO_DATA_REGION  e.g. nyc3
#   PSYCHO_DATA_KEY_ID / PSYCHO_DATA_SECRET   access keys for that bucket
OUT=/usr/share/nginx/postal-data
HTPASSWD=/etc/nginx/postal.htpasswd
EDITIONS=/usr/share/nginx/html/editions.json

# No password, no Postal edition: nginx then refuses every /postal/ request.
: > "$HTPASSWD"
printf '{"postal":false}\n' > "$EDITIONS"
if [ -z "$PSYCHO_PASSWORD" ]; then
    echo "psycho: PSYCHO_PASSWORD is not set, the Postal edition is off"
    exit 0
fi
printf '%s:{PLAIN}%s\n' "${PSYCHO_USER:-postal}" "$PSYCHO_PASSWORD" > "$HTPASSWD"
chmod 640 "$HTPASSWD"; chgrp nginx "$HTPASSWD" 2>/dev/null || chmod 644 "$HTPASSWD"
[ -n "$PSYCHO_DATA_URL" ] || { echo "psycho: no PSYCHO_DATA_URL, Postal players pick their own game folder"; printf '{"postal":true}\n' > "$EDITIONS"; exit 0; }
mkdir -p "$OUT"
NAME=$(basename "$PSYCHO_DATA_URL")
echo "psycho: downloading the Postal data pack $NAME"
# A failed download must not stop nginx: the page falls back to the folder picker.
if [ -n "$PSYCHO_DATA_KEY_ID" ]; then
    curl -fsS --retry 3 --aws-sigv4 "aws:amz:${PSYCHO_DATA_REGION:-us-east-1}:s3" \
         --user "$PSYCHO_DATA_KEY_ID:$PSYCHO_DATA_SECRET" -o "$OUT/$NAME" "$PSYCHO_DATA_URL" || FAILED=1
else
    curl -fsS --retry 3 -o "$OUT/$NAME" "$PSYCHO_DATA_URL" || FAILED=1
fi
printf '{"postal":true}\n' > "$EDITIONS"
if [ -n "$FAILED" ]; then
    echo "psycho: could not download the Postal data pack (check PSYCHO_DATA_* settings)"
    rm -f "$OUT/$NAME" "$OUT/manifest.json"
    exit 0
fi
SIZE=$(wc -c < "$OUT/$NAME" | tr -d ' ')
SUM=$(sha256sum "$OUT/$NAME" | cut -c1-16)
printf '{"file":"%s","size":%s,"version":"%s"}\n' "$NAME" "$SIZE" "$SUM" > "$OUT/manifest.json"
echo "psycho: Postal data pack ready ($SIZE bytes, version $SUM)"
