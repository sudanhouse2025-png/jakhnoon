set -e
cd /downloads/jakhnoon/apk
API="${1:-https://jakhnoon.ethiodeploy.app}"
export JAVA_HOME=/home/sandbox/jdk-17.0.21.1+2
export PATH="$JAVA_HOME/bin:$PATH"
BT=/home/sandbox/android-sdk/build-tools/34.0.0
A=android/app/src/main

rm -rf "$A/assets"; mkdir -p "$A/assets/shared"
cp ../web/customer/app.js ../web/customer/style.css "$A/assets/"
cp ../web/shared/api.js ../web/shared/base.css "$A/assets/shared/"
cp ../web/shared/call.js "$A/assets/shared/"
cp ../web/shared/logo-192.png ../web/shared/logo-32.png "$A/assets/shared/"
sed 's|/shared/|shared/|g' ../web/shared/call.html > "$A/assets/call.html"
cat > "$A/assets/index.html" <<HTML
<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#0A1A33">
<title>جخنون</title>
<script>window.__JK_API = "$API";</script>
<script>
/* a broadcaster who already signed in goes straight back to the room, so a tap on
   the notification lands where the work is instead of on a login screen */
try {
  var t = localStorage.getItem('jk_token_broadcaster');
  if (t) location.replace(window.__JK_API + '/room/?token=' + encodeURIComponent(t));
} catch (e) {}
</script>
<link rel="icon" type="image/png" href="shared/logo-32.png">
<link rel="stylesheet" href="shared/base.css">
<link rel="stylesheet" href="style.css">
</head>
<body>
<div class="app" id="root"></div>
<script src="shared/api.js"></script>
<script src="app.js"></script>
</body>
</html>
HTML

cd android
/home/sandbox/gradle-8.7/bin/gradle --no-daemon assembleRelease

UNSIGNED=app/build/outputs/apk/release/app-release-unsigned.apk
mkdir -p ../build
"$BT/zipalign" -f 4 "$UNSIGNED" ../build/aligned.apk
VERSION="$("$BT/aapt2" dump badging ../build/aligned.apk | sed -n "s/.*versionName='\([^']*\)'.*/\1/p" | head -1)"
"$BT/apksigner" sign --ks ../keystore.jks --ks-pass pass:jakhnoon --key-pass pass:jakhnoon --out "/downloads/jakhnoon/jakhnoon-${VERSION}.apk" ../build/aligned.apk
"$BT/apksigner" verify "/downloads/jakhnoon/jakhnoon-${VERSION}.apk" | head -3
cp "/downloads/jakhnoon/jakhnoon-${VERSION}.apk" /downloads/jakhnoon/web/download/jakhnoon.apk
ls -la "/downloads/jakhnoon/jakhnoon-${VERSION}.apk"
