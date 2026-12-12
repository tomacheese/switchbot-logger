#!/bin/sh

while :
do
  node dist/main.js || true

  echo "Waiting..."

  # wait 1 minute
  sleep 60
done