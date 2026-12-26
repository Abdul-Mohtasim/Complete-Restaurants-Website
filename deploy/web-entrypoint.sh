#!/bin/sh
set -eu
: "${API_UPSTREAM:=http://api:4000}"
export API_UPSTREAM
sed "s|__API_UPSTREAM__|${API_UPSTREAM}|g" /etc/nginx/templates/default.conf.template > /etc/nginx/conf.d/default.conf
exec nginx -g 'daemon off;'
