#!/usr/bin/env sh
# Compiles the Java SDK (Java 17 or later, no dependencies), runs its tests against the cases every XO SDK agrees on, and builds
# xo-app.jar. Used by XO's test suite and before a release.
set -eu
cd "$(dirname "$0")"
rm -rf build && mkdir -p build/classes build/test
javac --release 17 -Xlint:all -Werror -d build/classes $(find src/main/java -name '*.java')
cp -r src/main/resources/. build/classes/
javac --release 17 -cp build/classes -d build/test $(find src/test/java -name '*.java')
java -cp build/classes:build/test dev.xo.app.SdkTest ../conformance/cases.json
jar --create --file build/xo-app.jar -C build/classes .
