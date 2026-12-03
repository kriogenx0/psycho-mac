#!/bin/sh
# Psycho: fetch the player's own game data pack from private S3-compatible
# storage (e.g. DigitalOcean Spaces) at container start. The data is never part
# of the repository or the image.
#
#   PSYCHO_DATA_SOURCE  must be "private" for this script to do anything
#   PSYCHO_DATA_URL     https://<bucket>.<region>.digitaloceanspaces.com/<key>.tar.gz
#   PSYCHO_DATA_REGION  e.g. nyc3
#   PSYCHO_DATA_KEY_ID / PSYCHO_DATA_SECRET   access keys for that bucket
set -e
# The image ships Psycho's own original data (built by tools/forge in the
# Dockerfile). Only PSYCHO_DATA_SOURCE=private swaps in a private pack.
[ "$PSYCHO_DATA_SOURCE" = "private" ] || { echo "psycho: serving the original Psycho data"; exit 0; }
OUT=/usr/share/nginx/html/data
[ -n "$PSYCHO_DATA_URL" ] || { echo "psycho: no PSYCHO_DATA_URL, players pick their own game folder"; exit 0; }
mkdir -p "$OUT"
NAME=$(basename "$PSYCHO_DATA_URL")
echo "psycho: downloading game data pack $NAME"
# A failed download must not stop nginx: the page falls back to the folder picker.
if [ -n "$PSYCHO_DATA_KEY_ID" ]; then
    curl -fsS --retry 3 --aws-sigv4 "aws:amz:${PSYCHO_DATA_REGION:-us-east-1}:s3" \
         --user "$PSYCHO_DATA_KEY_ID:$PSYCHO_DATA_SECRET" -o "$OUT/$NAME" "$PSYCHO_DATA_URL" || FAILED=1
else
    curl -fsS --retry 3 -o "$OUT/$NAME" "$PSYCHO_DATA_URL" || FAILED=1
fi
if [ -n "$FAILED" ]; then
    echo "psycho: could not download the data pack (check PSYCHO_DATA_* settings); serving without it"
    rm -f "$OUT/$NAME" "$OUT/manifest.json"
    exit 0
fi
SIZE=$(wc -c < "$OUT/$NAME" | tr -d ' ')
SUM=$(sha256sum "$OUT/$NAME" | cut -c1-16)
printf '{"file":"%s","size":%s,"version":"%s"}\n' "$NAME" "$SIZE" "$SUM" > "$OUT/manifest.json"
echo "psycho: data pack ready ($SIZE bytes, version $SUM)"
