#!/bin/bash
set -euo pipefail
repo="$PWD"
stage="$(mktemp -d)"
xcrun swiftc -swift-version 5 -target "$(uname -m)-apple-macosx14.0" ios/ReceivedMedia.swift tests/ReceivedMediaTest.swift -o "$stage/media"
"$stage/media"
xcrun swiftc -swift-version 5 ios/Recipients.swift tests/RecipientsTest.swift -o "$stage/recipients"
"$stage/recipients"
javac -encoding UTF-8 -d "$stage" android/app/src/main/java/app/omnilink/local/PhonePipe.java tests/PhoneTest.java
xcrun swiftc -swift-version 5 ios/PhonePipe.swift ios/FileBatch.swift ios/Recipients.swift ios/PickedDocuments.swift tests/PhoneTest.swift -o "$stage/apple"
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
windows(){ node "$repo/tests/nearby.mjs" "$@"; }
for sender in windows android apple; do
  for receiver in windows android apple; do
    echo "Nearby $sender to $receiver"
    mkdir "near-$sender-$receiver"
    cd "near-$sender-$receiver"
    ln -s ../apple apple
    export CLASSPATH=..
    head -c 1048583 /dev/urandom > input
    "$receiver" listen "$ip" &
    pid=$!
    for i in {1..150}; do
      [ -s ready ] && break
      sleep 0.1
    done
    "$sender" push "$ip" $(cat ready)
    wait "$pid"
    cmp input output
    cd ..
  done
done
for phone in apple android; do
  echo "Nearby laptop to desktop lookup from $phone"
  mkdir "directory-$phone"
  cd "directory-$phone"
  ln -s ../apple apple
  export CLASSPATH=..
  windows directory "$ip" &
  pid=$!
  for i in {1..150}; do
    [ -s ready ] && break
    sleep 0.1
  done
  "$phone" lookup "$ip" $(cat ready)
  wait "$pid"
  cd ..
done
echo "Check picker staging and Windows-initiated connection for iPhone sends"
mkdir return-test
cd return-test
ln -s ../apple apple
apple files
head -c 1048583 /dev/urandom > input
apple return "$ip" &
pid=$!
for i in {1..150}; do
  [ -s ready ] && break
  sleep 0.1
done
windows return "$ip" $(cat ready)
wait "$pid"
cmp input output
cd ..
echo "Testing iPhone batch sharing to two Windows clients"
mkdir batch-test
cd batch-test
ln -s ../apple apple
head -c 204800 /dev/urandom > one.jpg
head -c 1048583 /dev/urandom > two.mp4
: > three.pdf
windows batch "$ip" &
pid=$!
for i in {1..150}; do
  [ -s ready ] && break
  sleep 0.1
done
apple batch "$ip" $(cat ready)
wait "$pid"
