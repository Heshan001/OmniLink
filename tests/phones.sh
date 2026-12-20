#!/bin/bash
set -euo pipefail
stage="$(mktemp -d)"
javac -encoding UTF-8 -d "$stage" android/app/src/main/java/app/omnilink/local/PhonePipe.java tests/PhoneTest.java
xcrun swiftc -swift-version 5 ios/PhonePipe.swift tests/PhoneTest.swift -o "$stage/apple"
cd "$stage"
ip="$(ipconfig getifaddr "$(route -n get default | awk '/interface:/ {print $2}')")"
android(){ java app.omnilink.local.PhoneTest "$@"; }
apple(){ ./apple "$@"; }
check(){
  echo "$1 to $2, $3 bytes"
  mkdir "$1-$2-$3"
  cd "$1-$2-$3"
  ln -s ../apple apple
  export CLASSPATH=..
  if [ "$3" -eq 0 ]; then : > input; else head -c "$3" /dev/urandom > input; fi
  "$1" send "$ip" &
  pid=$!
  for i in {1..100}; do
    [ -s offer ] && break
    sleep 0.1
  done
  "$2" receive
  wait "$pid"
  cmp input output
  cd ..
}
check apple android 1048583
check android apple 1048583
check android android 0
check apple apple 262144
